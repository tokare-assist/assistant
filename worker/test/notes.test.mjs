// 付箋(その子だけへの指示)と「今すぐ送る」のテスト
import test from "node:test";
import assert from "node:assert/strict";
import { precompute, sendNow } from "../src/fast.js";
import { makeEnv, kv, fakeServer } from "./fake.mjs";

const MIN = 60e3, H = 3600e3;
const NOW = Date.UTC(2026, 11, 27, 5, 0); // 日本時間 14:00
Date.now = () => NOW;
Math.random = () => 0.5;
const msg = (from, text, ago) => ({ from, text, at: NOW - ago });

function setup(chats, extra = {}) {
  const env = makeEnv({
    session_storage: { cookies: [] },
    assist_ctx: { system: "あなたは返信アシスタントです", model: "claude-sonnet-5-5" },
    enabled: { 1: true }, profile_ai: { ok: true, at: NOW }, ...extra,
  });
  const srv = fakeServer({ chats, now: () => NOW });
  const prompts = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes("api.anthropic.com")) prompts.push(opts.body || "");
    return srv.fetch(url, opts);
  };
  return { env, srv, prompts };
}

test("付箋の指示は、その相手の返信案を作るときだけ AI に渡る", async () => {
  const chats = {
    1: { name: "A", messages: [msg("me", "週末は何してますか？", 2 * H), msg("them", "カフェ巡りしてます", 5 * MIN)] },
  };
  const { env, prompts } = setup(chats, { "notes:1": [{ id: "n1", mid: "11", quote: "カフェ巡りしてます", text: "ここで誘うべし。場所は代々木上原", at: NOW }] });
  await precompute(env);
  const p = prompts.find((b) => b.includes("submit_drafts"));
  assert.ok(p && p.includes("ここで誘うべし。場所は代々木上原"), "付箋の文が入る");
  assert.ok(p.includes("付箋"), "本人からの指示として渡す");
});

test("付箋がない相手には何も足さない", async () => {
  const { env, prompts } = setup({ 1: { name: "A", messages: [msg("me", "よろしく", 2 * H), msg("them", "よろしくです", 5 * MIN)] } });
  await precompute(env);
  assert.ok(prompts.length && !prompts.some((b) => b.includes("付箋")));
});

test("今すぐ送る: 待ち時間を飛ばしてその場で送る", async () => {
  const chats = { 1: { name: "A", messages: [msg("me", "週末は何してますか？", 2 * H), msg("them", "カフェ巡りしてます", 2 * MIN)] } };
  const { env, srv } = setup(chats);
  await precompute(env);
  assert.equal(srv.log.posted.length, 0, "ふだんは15〜60分待つ");
  assert.ok(kv(env, "auto_reply")["1"].at > NOW + 10 * MIN);
  const r = await sendNow(env, 1);
  assert.equal(r.ok, true);
  assert.deepEqual(srv.log.posted.map((p) => p.text), ["了解です！"]);
  const again = await sendNow(env, 1);
  assert.equal(again.ok, false, "同じメッセージに二重には送らない");
  assert.equal(srv.log.posted.length, 1);
});

test("今すぐ送る: AIオフの相手・相手の番でないときは送らない", async () => {
  const { env, srv } = setup({ 1: { name: "A", messages: [msg("them", "こんにちは", 2 * H), msg("me", "こんにちは！", 1 * H)] } }, { enabled: {} });
  assert.equal((await sendNow(env, 1)).ok, false);
  env.store.set("enabled", JSON.stringify({ 1: true }));
  assert.equal((await sendNow(env, 1)).ok, false);
  assert.equal(srv.log.posted.length, 0);
});

test("返信案の指示に、自然に誘う・店はこちらが決める・アポのエリアが入る", async () => {
  const { env, prompts } = setup({ 1: { name: "A", messages: [msg("me", "休日は何してますか？", 2 * H), msg("them", "カフェ巡りが好きです", 5 * MIN)] } });
  env.APPO_AREA = "表参道・渋谷・青山";
  await precompute(env);
  const p = prompts.find((b) => b.includes("submit_drafts"));
  assert.ok(p.includes("相手にお店を決めさせない"));
  assert.ok(p.includes("唐突に誘ったり"));
  assert.ok(p.includes("表参道・渋谷・青山"));
  env.store.set("appo_area", "恵比寿");
  env.store.delete("draft_cache:1");
  prompts.length = 0;
  const { makeDrafts } = await import("../src/assist.js");
  await makeDrafts(env, { pid: 1, partner: { name: "A" }, messages: chats1(), fresh: true });
  assert.ok(prompts.some((b) => b.includes("恵比寿")), "⚙️ の設定が優先");
});
function chats1() { return [{ from: "me", text: "休日は何してますか？", at: NOW - 2 * H }, { from: "them", text: "カフェ巡りが好きです", at: NOW - 5 * MIN }]; }

test("「(笑)」は使ってよいが、日時・集合場所の確認などには付けないよう指示する(消しはしない)", async () => {
  const { parseDrafts, TONE_RULE } = await import("../src/assist.js");
  assert.deepEqual(parseDrafts({ drafts: [["それはずるい(笑)"]] }), [["それはずるい(笑)"]]);
  assert.ok(TONE_RULE.includes("冗談やおどけでない文") && TONE_RULE.includes("表参道駅集合で大丈夫ですか？(笑)"));
});

test("全体に効かせたそうな付箋はナレッジにも足す・その子だけの付箋は足さない", async () => {
  const { noteToRule } = await import("../src/autolog.js");
  const env = makeEnv({ ANTHROPIC_API_KEY: "x" });
  env.ANTHROPIC_API_KEY = "x";
  let general = true;
  globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ type: "tool_use", input: general ? { general: true, section: "ng", rule: "「(笑)」は使わない" } : { general: false } }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
  const g = await noteToRule(env, "(笑)とか絶対いらん", "表参道駅集合で大丈夫ですか？(笑)");
  assert.deepEqual(g, { rule: "「(笑)」は使わない", section: "ng" });
  assert.equal(kv(env, "knowledge").sections.ng[0].text, "「(笑)」は使わない");
  general = false;
  assert.equal(await noteToRule(env, "ここで誘うべし", "カフェ好きです"), null);
  assert.equal(kv(env, "knowledge").sections.ng.length, 1);
});

test("今すぐ送る: 送れなかったときは、どこで止まったかを伝える", async () => {
  const { env } = setup({ 1: { name: "A", messages: [msg("me", "こんにちは", 2 * H), msg("them", "どうも", 2 * MIN)] } }, { profile_ai: { ok: false, at: NOW } });
  const r = await sendNow(env, 1);
  assert.equal(r.ok, false);
  assert.ok(/AI の手伝い/.test(r.error), r.error);
});
