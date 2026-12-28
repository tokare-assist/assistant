// お客さんへのメール(アポのお知らせ・週1の成績): 販売者が登録メールに送る
import test from "node:test";
import assert from "node:assert/strict";
import { licApi } from "../src/lic.js";
import { weeklyReport } from "../src/index.js";
import { makeEnv, kv } from "./fake.mjs";

const jst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const post = (env, body) => licApi(new Request("https://s/lic/notify", { method: "POST", body: JSON.stringify(body) }), env, new URL("https://s/lic/notify"));

test("有効なキーなら、登録メールあてにアポのお知らせを積む(宛先はお客さんからは指定できない)", async () => {
  globalThis.fetch = async () => new Response("{}");
  const env = makeEnv({ licenses: { "K-1": { email: "cust@example.com", until: "2099-01-01" } } });
  const r = await (await post(env, { key: "k-1", kind: "appo", data: { pid: "5", name: "Y", summary: "1/5 19:00 表参道", start: "2027-01-05T19:00", to: "evil@example.com" } })).json();
  assert.equal(r.ok, true);
  const q = kv(env, "mail_q");
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "cust@example.com");
  assert.ok(q[0].subject.includes("アポが決まりました: Yさん"));
  assert.ok(q[0].body.includes("calendar.google.com") && q[0].body.includes("/friend/chat/5#ta-profile"));
  assert.ok(!q[0].body.includes("東カレデート"));
});

test("知らないキー・期限切れ・メールなしは送らない。1日20通まで", async () => {
  globalThis.fetch = async () => new Response("{}");
  const env = makeEnv({ licenses: { OLD: { email: "a@b.c", until: "2000-01-01" }, NOM: { email: "", until: "2099-01-01" }, OK: { email: "a@b.c", until: "2099-01-01" } } });
  for (const key of ["NONE", "OLD", "NOM"]) assert.equal((await (await post(env, { key, kind: "appo", data: {} })).json()).ok, false);
  for (let i = 0; i < 20; i++) await post(env, { key: "OK", kind: "weekly", data: { msgs: 1, people: 1, matches: 0 } });
  assert.equal((await (await post(env, { key: "OK", kind: "weekly", data: {} })).json()).reason, "limit");
  assert.equal(kv(env, "mail_q").length, 20);
  assert.ok(jst());
});

test("週1の成績: 月曜10時台に1回だけ。お客さんは販売者に頼む・持ち主は自分あてに積む", async () => {
  const MON10 = Date.UTC(2027, 0, 4, 1, 30); // 2027-01-04(月) 10:30 JST
  const calls = [];
  globalThis.fetch = async (u, o) => { calls.push([String(u), o && o.body]); return new Response(JSON.stringify({ ok: true })); };
  const log = [{ at: MON10 - 3600e3, pid: "1", name: "A", kind: "reply", parts: ["こんにちは"] }];
  const cust = makeEnv({ auto_log: log });
  cust.LICENSE_SERVER = "https://seller"; cust.LICENSE_KEY = "K";
  assert.equal(await weeklyReport(cust, MON10), true);
  assert.ok(calls.some(([u, b]) => u === "https://seller/lic/notify" && JSON.parse(b).kind === "weekly"));
  assert.equal(await weeklyReport(cust, MON10 + 60e3), false, "同じ週は2回送らない");
  const owner = makeEnv({ auto_log: log });
  assert.equal(await weeklyReport(owner, MON10), true);
  assert.equal(kv(owner, "mail_q")[0].to, "self");
  assert.equal(await weeklyReport(makeEnv({ auto_log: log }), MON10 + 86400e3), false, "月曜以外は送らない");
  assert.equal(await weeklyReport(makeEnv({ auto_log: [] }), MON10), false, "何もない週は送らない");
});

test("クラウド自動いいねの試運転: いいねは押さずに、ログイン・一覧・プロフィール・条件を確かめる", async () => {
  const { cloudDryRun } = await import("../src/extras.js");
  const posts = [];
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    if ((o.method || "GET") === "POST") posts.push(u);
    if (u.includes("/search/list")) return new Response('<meta name="csrf-token" content="abc"> profile_open(1) profile_open(2)', { status: 200 });
    if (u.includes("show_user?id=1")) return new Response("初回デート費用 男性が全て支払う post_like(1)", { status: 200 });
    if (u.includes("show_user?id=2")) return new Response("喫煙 post_like(2)", { status: 200 });
    return new Response("", { status: 200 });
  };
  const env = makeEnv({ session_storage: { cookies: [] }, cloud_like: { on: true, hour: 22, count: 50, cfg: { ng: "喫煙", noPay: false } } });
  const r = await cloudDryRun(env);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.steps.some((x) => x.includes("ログイン中") && x.includes("2人")));
  assert.ok(r.steps.some((x) => x.includes("いいねできる 1人") && x.includes("除外ワード 1")));
  assert.equal(posts.filter((u) => u.includes("like")).length, 0, "いいねは押さない");
});

test("クラウド自動いいね: 最初の画面が空なら一覧の1ページ目から取りに行き、条件に合う人だけいいね", async () => {
  const { cloudTick } = await import("../src/extras.js");
  const pages = [], likes = [];
  globalThis.setTimeout = ((orig) => (f, ms) => orig(f, 0))(globalThis.setTimeout);
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    const body = String(o.body || "");
    if (u.includes("/search/listed_users")) { pages.push(body); return new Response(body.includes("page=1") ? "profile_open(11) profile_open(12)" : "", { status: 200 }); }
    if (u.includes("/search/list")) return new Response('<meta name="csrf-token" content="abc">', { status: 200 });
    if (u.includes("show_user?id=11")) return new Response("post_like(11)", { status: 200 });
    if (u.includes("show_user?id=12")) return new Response("喫煙 post_like(12)", { status: 200 });
    if (u.includes("like_from_profile")) { likes.push(body); return new Response("user_buttons", { status: 200 }); }
    return new Response("", { status: 200 });
  };
  const env = makeEnv({ session_storage: { cookies: [] }, cloud_like: { on: true, hour: 0, count: 50, cfg: { ng: "喫煙" } } });
  const n = await cloudTick(env);
  assert.equal(pages[0], "page=1", "1ページ目から");
  assert.equal(n, 1);
  assert.deepEqual(likes, ["id=11"], "条件で飛ばした人にはいいねしない");
  assert.equal(kv(env, "cloud_like").done, 1);
});

test("☁️ クラウドで今すぐ: 時刻を待たずに決めた人数までいいねし、終わったら止まる(毎晩の設定がオフでも動く)", async () => {
  const { cloudTick, startCloudNow } = await import("../src/extras.js");
  const likes = [];
  globalThis.fetch = async (u, o = {}) => {
    u = String(u); const body = String(o.body || "");
    if (u.includes("/search/listed_users")) return new Response(body.includes("page=1") ? "profile_open(21) profile_open(22) profile_open(23)" : "", { status: 200 });
    if (u.includes("/search/list")) return new Response('<meta name="csrf-token" content="abc">', { status: 200 });
    const m = u.match(/show_user\?id=(\d+)/); if (m) return new Response(`post_like(${m[1]})`, { status: 200 });
    if (u.includes("like_from_profile")) { likes.push(body); return new Response("user_buttons", { status: 200 }); }
    return new Response("", { status: 200 });
  };
  const env = makeEnv({ session_storage: { cookies: [] }, cloud_like: { on: false, hour: 23, count: 50 } });
  await startCloudNow(env, { count: 2, cfg: {} });
  assert.equal(await cloudTick(env), 2);
  assert.equal(likes.length, 2);
  const c = kv(env, "cloud_like");
  assert.equal(c.now.done, 2); assert.ok(c.now.end, "終わったら印をつける");
  assert.equal(await cloudTick(env), 0, "終わったあとは動かない(毎晩はオフのまま)");
  await startCloudNow(env, { count: 5, cfg: {} });
  await startCloudNow(env, { stop: true });
  assert.equal(await cloudTick(env), 0, "止めたら動かない");
});

test("アポ: AI が時間を取りこぼしても、トークから日時を拾ってメールに「日時: 1月4日(月) 19:00〜22:00」と入れる", async () => {
  const { fillAppo } = await import("../src/assist.js");
  const { appoMail } = await import("../src/mailtext.js");
  const NOW = Date.UTC(2026, 11, 28, 9, 0);
  const msgs = [{ from: "them", text: "年末年始だと30、1/4あたりいかがですか？？" },
    { from: "me", text: "1/4(月)の19時から、表参道のタイ料理屋さんに行きませんか？" }, { from: "them", text: "最高です〜〜〜" }];
  const a = fillAppo({ booked: true, date: "1/4(月)", time: "", start: "", place: "表参道のタイ料理屋", summary: "1/4(月)" }, msgs, NOW);
  assert.equal(a.start, "2027-01-04T19:00");
  assert.ok(a.summary.includes("19:00"));
  const m = appoMail({ ...a, pid: "9", name: "リリ" });
  assert.ok(m.body.includes("日時: 1/4(月) 19:00〜22:00"), m.body);
  assert.ok(m.body.includes("場所: 表参道のタイ料理屋"));
  assert.ok(m.subject.includes("1/4(月) 19:00〜22:00") && m.subject.includes("表参道") && m.subject.includes("アポが決まりました"));
});

test("アポのお知らせ(HTML): 「プロフィールはこちら」「Googleカレンダーに入れる」のボタンと、決まるまでのやり取りをトーク風に", async () => {
  const { appoHtml } = await import("../src/mailtext.js");
  const h = appoHtml({ pid: "9", name: "リリ", start: "2027-01-04T19:00", place: "表参道のタイ料理屋",
    log: [{ me: false, t: "1/4あたりいかがですか？", at: 1 }, { me: true, t: "1/4(月)の19時から<表参道>で", at: 2 }] });
  assert.ok(h.includes(">👤 プロフィールはこちら</a>") && h.includes("/friend/chat/9#ta-profile"));
  assert.ok(h.includes(">📆 Googleカレンダーに入れる</a>") && h.includes("calendar.google.com"));
  assert.ok(h.includes("決まるまでのやり取り") && h.includes("1/4あたりいかがですか？"));
  assert.ok(h.includes("&lt;表参道&gt;"), "トークの文は HTML として埋め込まない");
  assert.ok(h.includes("1/4(月) 19:00〜22:00"));
});

test("アポのメール: 「リリ(美咲)」の名前・おめでとう・写真の枠・「このお知らせメールを止める」", async () => {
  const { appoHtml, offLink } = await import("../src/mailtext.js");
  const env = makeEnv({ assist_token: "tok" }); env.ORIGIN = "https://seller";
  const off = await offLink(env, "K-1");
  assert.ok(/^https:\/\/seller\/lic\/mailoff\?k=K-1&s=[0-9a-f]{16}$/.test(off));
  const h = appoHtml({ pid: "9", name: "リリ", realName: "美咲", photo: "https://img/x.jpg", start: "2027-01-04T19:00" }, off);
  assert.ok(h.includes("リリ(美咲)さん") && h.includes("おめでとうございます"));
  assert.ok(h.includes('src="cid:taphoto"'));
  assert.ok(h.includes(">このお知らせメールを止める</a>"));
});

test("「このお知らせメールを止める」: 正しい署名のときだけ止まり、止めたお客さんには送らない", async () => {
  const { licApi } = await import("../src/lic.js");
  const { offLink } = await import("../src/mailtext.js");
  globalThis.fetch = async () => new Response("{}");
  const env = makeEnv({ assist_token: "tok", licenses: { "K-1": { email: "c@x.y", until: "2099-01-01" } } }); env.ORIGIN = "https://s";
  const bad = await licApi(new Request("https://s/lic/mailoff?k=K-1&s=0000"), env, new URL("https://s/lic/mailoff?k=K-1&s=0000"));
  assert.ok((await bad.text()).includes("正しくありません"));
  const link = await offLink(env, "K-1");
  await licApi(new Request(link), env, new URL(link));
  assert.equal(kv(env, "licenses")["K-1"].mailOff, true);
  const r = await (await licApi(new Request("https://s/lic/notify", { method: "POST", body: JSON.stringify({ key: "K-1", kind: "appo", data: {} }) }), env, new URL("https://s/lic/notify"))).json();
  assert.equal(r.reason, "off");
});
