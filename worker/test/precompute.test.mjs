// 自動返信・追いメッセージ・1通目・既読をつけない、の判断のテスト
import test from "node:test";
import assert from "node:assert/strict";
import { precompute } from "../src/fast.js";
import { makeEnv, kv, fakeServer } from "./fake.mjs";

const MIN = 60e3, H = 3600e3;
// 日本時間 2026/12/27 14:00 を「今」にする(朝4〜9時の回避にかからない時間)
let NOW = Date.UTC(2026, 11, 27, 5, 0);
const realNow = Date.now;
Date.now = () => NOW;
Math.random = () => 0.5;

function setup({ chats, enabled = {}, profileOk = true, extra = {} }) {
  const env = makeEnv({
    session_storage: { cookies: [] },
    assist_ctx: { system: "あなたは返信アシスタントです", model: "claude-sonnet-5-5" },
    enabled, profile_ai: profileOk === null ? undefined : { ok: profileOk, at: NOW },
    ...extra,
  });
  if (profileOk === null) env.store.delete("profile_ai");
  const srv = fakeServer({ chats, now: () => NOW });
  globalThis.fetch = srv.fetch;
  return { env, srv };
}
const msg = (from, text, ago) => ({ from, text, at: NOW - ago });

test("AIオフの相手には送らない・相手から届いていたら開きもしない(既読がつかない)", async () => {
  const { env, srv } = setup({ chats: { 1: { name: "A", messages: [msg("me", "こんにちは", 2 * H), msg("them", "はじめまして", 30 * MIN)] } } });
  await precompute(env);
  assert.equal(srv.log.posted.length, 0);
  assert.deepEqual(srv.log.opened, []);
});

test("AIオン・プロフィールに一文あり: 1回目の確認で予定を入れ、時間が来たら返信案の1つ目を送る", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, chats: { 1: { name: "A", messages: [msg("me", "週末は何してますか？", 2 * H), msg("them", "カフェ巡りしてます", 5 * MIN)] } } });
  await precompute(env);
  assert.equal(srv.log.posted.length, 0, "1回目はまだ送らない");
  const plan = kv(env, "auto_reply")["1"];
  assert.ok(plan.at - NOW >= 15 * MIN && plan.at - NOW <= 70 * MIN, "15〜60分後(10分刻みにそろえる)");
  NOW = plan.at + 1000;
  await precompute(env);
  assert.deepEqual(srv.log.posted.map((p) => p.text), ["了解です！"]);
  assert.equal(kv(env, "auto_log")[0].kind, "reply");
  NOW = Date.UTC(2026, 11, 27, 5, 0);
});

test("プロフィールに一文がなければ、AIオンでも自動では送らない", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, profileOk: false, chats: { 1: { name: "A", messages: [msg("me", "よろしく", 2 * H), msg("them", "よろしくです", 5 * MIN)] } } });
  await precompute(env); NOW += 2 * H; await precompute(env);
  assert.equal(srv.log.posted.length, 0);
  NOW = Date.UTC(2026, 11, 27, 5, 0);
});

test("日程の質問は、相手のメッセージから3〜7分で返す(時間が来ていればその回で送る)", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, chats: { 1: { name: "A", messages: [msg("me", "今度ご飯行きませんか", 2 * H), msg("them", "いいですね！何時からがいいですか？", 9 * MIN)] } } });
  await precompute(env);
  assert.equal(srv.log.posted.length, 1);
});

test("3日返事がない相手に、決まった追いメッセージを順に送る(相手から一度は返事がある人だけ)", async () => {
  const { env, srv } = setup({
    enabled: { 1: true }, extra: { nudge_texts: ["🥺🥺", "まだアプリやってますか🥹🥹"] },
    chats: { 1: { name: "A", messages: [msg("them", "よろしくです", 100 * H), msg("me", "週末何してますか？", 80 * H)] } },
  });
  await precompute(env);
  const plan = kv(env, "auto_reply")["1"];
  NOW = plan.at + 1000;
  await precompute(env);
  assert.deepEqual(srv.log.posted.map((p) => p.text), ["🥺🥺"]);
  // 送った直後は次を送らない
  await precompute(env);
  assert.equal(srv.log.posted.length, 1);
  NOW = Date.UTC(2026, 11, 27, 5, 0);
});

test("一度も返事がない相手には追いメッセージを送らない", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, chats: { 1: { name: "A", messages: [msg("me", "よろしくお願いします", 80 * H)] } } });
  await precompute(env); NOW += 2 * H; await precompute(env);
  assert.equal(srv.log.posted.length, 0);
  NOW = Date.UTC(2026, 11, 27, 5, 0);
});

test("まだどちらも送っていない相手をAIオンにすると、1通目(挨拶+一言)を送る", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, extra: { opener_text: "マッチ嬉しいです。よろしくお願いします！" }, chats: { 1: { name: "A", messages: [] } } });
  await precompute(env);
  assert.deepEqual(srv.log.posted.map((p) => p.text), ["マッチ嬉しいです。よろしくお願いします！", "了解です！"]);
  await precompute(env);
  assert.equal(srv.log.posted.length, 2, "2回は送らない");
});

test("1通目の文が設定されていなければ、何も送らない", async () => {
  const { env, srv } = setup({ enabled: { 1: true }, chats: { 1: { name: "A", messages: [] } } });
  await precompute(env);
  assert.equal(srv.log.posted.length, 0);
});

test("1人1日12回まで(相手もボットだったときの暴走よけ)", async () => {
  const chats = { 1: { name: "A", messages: [msg("me", "a", 2 * H), msg("them", "b", 5 * MIN)] } };
  const { env, srv } = setup({ enabled: { 1: true }, chats });
  const start = NOW;
  for (let i = 0; i < 30; i++) {
    await precompute(env);
    const plan = kv(env, "auto_reply")["1"];
    if (plan && plan.at) { NOW = Math.max(NOW, plan.at) + 1000; await precompute(env); }
    // 相手がまたすぐ返してくる
    NOW += 2 * MIN;
    chats[1].messages.push({ from: "them", text: `何時がいいですか${i}`, at: NOW }); // 日程の質問は数分で返すので、1日に何度も回る
    NOW += 8 * MIN;
  }
  assert.ok(srv.log.posted.length > 0, "何回かは送る");
  assert.ok(NOW - start < 10 * H, "同じ日のうち");
  assert.equal(srv.log.posted.length, 12, `12回で止まる: ${srv.log.posted.length}`);
  NOW = start;
});

test("未読がある相手(AIオフ)は開かない。最後の文を本人が見たことがあっても開かない", async () => {
  const chats = { 1: { name: "A", unread: 1, messages: [msg("me", "こんにちは", 2 * H), msg("them", "はじめまして", 30 * MIN)] } };
  const { env, srv } = setup({ chats, extra: { known_last: { 1: "はじめまして" } } });
  await precompute(env);
  assert.deepEqual(srv.log.opened, []);
});

test("導入直後の学習中は、AIオンでも自動で送らない(終わったら送る)", async () => {
  const chats = { 1: { name: "A", messages: [msg("me", "a", 2 * H), msg("them", "今度ごはん行きましょう", 5 * MIN)] } };
  const { env, srv } = setup({ enabled: { 1: true }, chats, extra: { learn_progress: { done: 3, total: 50, start: NOW - 2 * MIN, finished: false } } });
  const start = NOW;
  await precompute(env); NOW += 2 * H; await precompute(env);
  assert.equal(srv.log.posted.length, 0, "学習中は送らない");
  env.store.set("learn_progress", JSON.stringify({ done: 50, total: 50, start: start, finished: true }));
  await precompute(env);
  const plan = kv(env, "auto_reply")["1"];
  if (plan && plan.at) { NOW = Math.max(NOW, plan.at) + 1000; await precompute(env); }
  assert.equal(srv.log.posted.length, 1, "学習が終われば送る");
  NOW = start;
});

test("学習が1時間たっても終わらないときは、止まったとみなして待つのをやめる", async () => {
  const { learning } = await import("../src/fast.js");
  const env = makeEnv({ learn_progress: { done: 3, total: 50, start: NOW - 2 * H, finished: false } });
  assert.equal(await learning(env), null);
  const env2 = makeEnv({ learn_progress: { done: 3, total: 50, start: NOW - 5 * MIN, finished: false } });
  assert.ok(await learning(env2));
});

test.after(() => { Date.now = realNow; });

test("公式のお知らせは、AIオンになっていても返信しない", async () => {
  const start = NOW;
  const chats = { 7: { name: "東カレデート事務局", messages: [msg("them", "年末キャンペーンのお知らせ", 30 * MIN)] } };
  const { env, srv } = setup({ enabled: { 7: true }, chats });
  await precompute(env); NOW += 2 * H; await precompute(env);
  assert.equal(srv.log.posted.length, 0);
  assert.deepEqual(srv.log.opened, []);
  NOW = start;
});

test("日時が決まったら、アポとして1回だけ記録する(メール用の行列に積む)", async () => {
  const start = NOW;
  const chats = { 1: { name: "A", messages: [msg("me", "こんにちは", 5 * H), msg("them", "よろしくです", 4 * H), msg("me", "29日の19時半とかどうかな？", 3 * H), msg("them", "それで決まりですね！楽しみにしてます", 5 * MIN)] } };
  const { env } = setup({ enabled: { 1: true }, chats });
  await precompute(env);
  const list = kv(env, "appo_list");
  assert.equal(list.length, 1);
  assert.equal(list[0].pid, "1");
  assert.equal(list[0].mailed, false);
  assert.match(list[0].summary, /19:30/);
  NOW += 20 * MIN; chats[1].messages.push({ from: "them", text: "楽しみにしてます！", at: NOW });
  await precompute(env);
  assert.equal(kv(env, "appo_list").length, 1, "同じ人では2回記録しない");
  NOW = start;
});

test("まだ候補を出しただけなら、アポにしない", async () => {
  const start = NOW;
  const chats = { 2: { name: "B", messages: [msg("me", "こんにちは", 5 * H), msg("them", "よろしくです", 4 * H), msg("them", "来週あたり空いてますか？", 3 * H), msg("me", "火曜の19時とかどう？", 10 * MIN)] } };
  const { env } = setup({ enabled: { 2: true }, chats });
  await precompute(env);
  assert.equal((kv(env, "appo_list") || []).length, 0);
  NOW = start;
});

test("アポのカレンダーリンクは、開始から3時間の予定になる", async () => {
  const { calendarLink } = await import("../src/assist.js");
  const u = new URL(calendarLink({ pid: "1", name: "A", start: "2026-12-29T19:30", place: "渋谷", summary: "12/29 19:30 渋谷" }));
  assert.equal(u.searchParams.get("dates"), "20261229T193000/20261229T223000");
  assert.equal(u.searchParams.get("ctz"), "Asia/Tokyo");
  assert.equal(u.searchParams.get("text"), "Aアポ", "名乗っていなければ表示名");
  assert.doesNotMatch(u.toString(), /%E6%9D%B1%E3%82%AB%E3%83%AC|東カレ/, "予定にアプリ名を入れない");
  assert.match(u.searchParams.get("details"), /friend\/chat\/1#ta-profile/);
  const u2 = new URL(calendarLink({ pid: "1", name: "Y", realName: "美咲", start: "2026-12-29T19:30" }));
  assert.equal(u2.searchParams.get("text"), "美咲アポ");
  assert.equal(calendarLink({ name: "A" }), "", "日時がわからなければリンクは出さない");
});

test("アポが決まった相手には追いメッセージを送らない", async () => {
  const { env, srv } = setup({
    enabled: { 1: true }, extra: { nudge_texts: ["🥺🥺"], appo_list: [{ pid: 1, name: "A", start: "2027-01-04T19:00", at: NOW - 100 * H }] },
    chats: { 1: { name: "A", messages: [msg("them", "よろしくです", 100 * H), msg("me", "じゃあ4日の19時に表参道で！", 80 * H)] } },
  });
  await precompute(env); NOW += 2 * H; await precompute(env);
  assert.equal(srv.log.posted.length, 0);
  NOW = Date.UTC(2026, 11, 27, 5, 0);
});

test("アポの日を過ぎたら、また追いメッセージの対象に戻る", async () => {
  const { appoUntil } = await import("../src/fast.js");
  const end = appoUntil({ start: "2027-01-04T19:00" });
  assert.equal(new Date(end).toISOString(), "2027-01-05T10:00:00.000Z");
  assert.equal(appoUntil({ at: 0 }), 14 * 86400e3);
});
