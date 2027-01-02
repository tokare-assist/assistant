// ライセンス: お試しは東カレのアカウントごとに1回・支払いは銀行振込(note のメンバーシップにも切り替えられる)・マニュアルはだれでも開ける
import test from "node:test";
import assert from "node:assert/strict";
import { licApi } from "../src/lic.js";
import { makeEnv, kv } from "./fake.mjs";

const call = (env, path, init) => licApi(new Request("https://lic.example" + path, init), env, new URL("https://lic.example" + path));
const apply = (env, email) => {
  const f = new FormData(); f.set("name", "テスト"); f.set("email", email);
  return call(env, "/lic/apply", { method: "POST", body: f });
};
const keyOf = async (res) => ((await res.text()).match(/LICENSE_KEY=([A-Z0-9-]+)/) || [])[1];

test("申し込みページ: 初期値は振込の流れ(note の説明は出ない)", async () => {
  const html = await (await call(makeEnv({ lic_settings: { bank: "テスト銀行 本店 普通 0000000" } }), "/lic/apply")).text();
  assert.match(html, /振り込む/);
  assert.match(html, /テスト銀行/);
  assert.doesNotMatch(html, /note/);
  assert.match(html, /\/lic\/manual/);
});

test("申し込みページ: 支払い方法を note にすると note のメンバーシップの流れ(振込の説明は出ない)", async () => {
  const html = await (await call(makeEnv({ lic_settings: { pay: "note" } }), "/lic/apply")).text();
  assert.match(html, /note のメンバーシップ/);
  assert.doesNotMatch(html, /振込/);
  assert.match(html, /\/lic\/manual/);
});

test("お試しのキーは出る。キーの画面にマニュアルへのリンクがある", async () => {
  const env = makeEnv({});
  const res = await apply(env, "a@example.com");
  const html = await res.clone().text();
  assert.match(html, /お試しのライセンスキー/);
  assert.match(html, /\/lic\/manual/);
  assert.ok(await keyOf(res));
});

test("メールを変えて申し込み直しても、同じ東カレのアカウントでは2回目のお試しは使えない", async () => {
  const env = makeEnv({});
  const k1 = await keyOf(await apply(env, "a@example.com"));
  const k2 = await keyOf(await apply(env, "b@example.com"));
  const chk = async (k, acct, inst) => (await call(env, `/lic/check?key=${k}&inst=${inst}&acct=${acct}`)).json();
  assert.equal((await chk(k1, "ACCT1", "i1")).ok, true);
  const second = await chk(k2, "ACCT1", "i2");
  assert.equal(second.ok, false);
  assert.equal(second.reason, "trialused");
  assert.equal((await chk(k2, "ACCT2", "i2")).ok, true, "別の東カレのアカウントなら使える");
  assert.equal((await chk(k1, "ACCT1", "i1")).ok, true, "1回目のキーは引き続き使える");
});

test("お試しが切れたら、東カレの画面に「お試し終了」とメンバーシップ・紹介記事へのリンクと合言葉の欄が出る", async () => {
  const { expiredScript } = await import("../src/lic.js");
  const js = expiredScript({ ok: false, reason: "expired", trial: true, until: "2026-12-30", mode: "note", join: "https://note.com/x/membership", article: "https://note.com/x/n/abc" });
  assert.match(js, /3日間の無料お試しが終わりました/);
  assert.match(js, /メンバーシップに入る/);
  assert.match(js, /紹介記事を読む/);
  assert.match(js, /今月の合言葉/);
  assert.doesNotMatch(js, /振込/);
});

test("特商法の表記: 振込のときは振込の説明、note のときは note の説明。どちらも Gmail は出ない", async () => {
  const bank = await (await call(makeEnv({}), "/lic/law")).text();
  assert.match(bank, /銀行振込/);
  assert.doesNotMatch(bank, /note|Gmail/);
  const note = await (await call(makeEnv({ lic_settings: { pay: "note" } }), "/lic/law")).text();
  assert.doesNotMatch(note, /振込|Gmail/);
  assert.match(note, /note のメンバーシップ/);
});

test("振込: 期限切れのお知らせに振込先と「振り込みました」ボタンが出る(合言葉の欄は出ない)", async () => {
  const { expiredScript } = await import("../src/lic.js");
  const js = expiredScript({ ok: false, reason: "expired", trial: true, until: "2026-12-30", mode: "bank", bank: "テスト銀行 本店 普通 0000000" });
  assert.match(js, /無料お試しが終わりました/);
  assert.match(js, /テスト銀行/);
  assert.match(js, /振り込みました/);
  assert.doesNotMatch(js, /合言葉|メンバーシップ/);
});

test("振込: 「振り込みました」で販売者にメールが届く(1日3回まで)", async () => {
  globalThis.fetch = async () => new Response("{}");
  const env = makeEnv({ licenses: { "K-1": { name: "山田", kana: "ヤマダ", email: "y@example.com", until: "2099-01-01" } } });
  const post = () => call(env, "/lic/paid", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "k-1" }) });
  assert.equal((await (await post()).json()).ok, true);
  for (let i = 0; i < 4; i++) await post();
  const q = kv(env, "mail_q");
  assert.equal(q.length, 3);
  assert.equal(q[0].to, "self");
  assert.match(q[0].subject, /振込の連絡: 山田さん\(名義 ヤマダ\)/);
  assert.equal((await (await call(env, "/lic/paid", { method: "POST", body: JSON.stringify({ key: "NONE" }) })).json()).ok, false);
});

test("お試しの3日間は、ツールが最初に動いた日から数える", async () => {
  const env = makeEnv({});
  const k = await keyOf(await apply(env, "c@example.com"));
  const all = kv(env, "licenses");
  all[k].until = "2000-01-01"; // キーを出した日から数えると、もう切れている状態にする
  env.store.set("licenses", JSON.stringify(all));
  const r = await (await call(env, `/lic/check?key=${k}&inst=i9&acct=A9`)).json();
  assert.equal(r.ok, true);
  assert.ok(r.days >= 2, `残り日数: ${r.days}`);
  assert.ok(kv(env, "licenses")[k].started);
});

test("1年分の合言葉: その月のものが今月の合言葉になり、合言葉で延長できる", async () => {
  const { monthPass } = await import("../src/lic.js");
  const passes = "2027-01:SAKURA, 2027-02:UME, 2027-3:MOMO";
  assert.equal(monthPass(passes, "2027-01"), "SAKURA");
  assert.equal(monthPass(passes, "2027-03"), "MOMO");
  assert.equal(monthPass(passes, "2027-04"), "");
  const ym = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const env = makeEnv({ lic_settings: { passes: `${ym}:KONGETSU, 2099-01:MIRAI`, trialDays: "3" } });
  const k = await keyOf(await apply(env, "d@example.com"));
  const r = await (await call(env, "/lic/renew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k, pass: "kongetsu" }) })).json();
  assert.equal(r.ok, true, JSON.stringify(r));
  const bad = await (await call(env, "/lic/renew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k, pass: "MIRAI" }) })).json();
  assert.equal(bad.ok, false, "先の月の合言葉はまだ使えない");
});

test("振込: 管理画面で「入金確認 ＋1か月」を押すと期限が延び、お客さんに確認メールが届く", async () => {
  globalThis.fetch = async () => new Response("{}");
  const env = makeEnv({ assist_token: "T", licenses: { "K-1": { name: "山田", email: "y@example.com", until: "2099-01-10", trial: true, pays: [] } } });
  const f = new FormData(); f.set("act", "extend"); f.set("key", "K-1");
  await call(env, "/lic/admin?t=T", { method: "POST", body: f });
  const lic = kv(env, "licenses")["K-1"];
  assert.equal(lic.until, "2099-02-10");
  assert.equal(lic.trial, false);
  const m = kv(env, "mail_q")[0];
  assert.equal(m.to, "y@example.com");
  assert.match(m.body, /2099-02-10 まで延ばしました/);
});

test("リポスト割: 引用リポストのURLを入れて申し込むと初月4,000円。お知らせ・確認にも4,000円が出て、1回払ったら5,000円に戻る", async () => {
  globalThis.fetch = async () => new Response("{}");
  const { repostUrl, priceFor, expiredScript } = await import("../src/lic.js");
  assert.equal(repostUrl("https://x.com/abc_1/status/123456?s=20"), "https://x.com/abc_1/status/123456");
  assert.equal(repostUrl("https://example.com/x"), "");
  const env = makeEnv({ lic_settings: { bank: "テスト銀行" } });
  const f = new FormData(); f.set("name", "テスト"); f.set("email", "r@example.com"); f.set("kana", "テスト"); f.set("repost", "https://x.com/abc/status/999");
  const res = await call(env, "/lic/apply", { method: "POST", body: f });
  const html = await res.clone().text();
  assert.match(html, /4,000円をお振込み\(初月・リポスト割\)/);
  const k = await keyOf(res);
  const lic = kv(env, "licenses")[k];
  assert.equal(lic.promo.url, "https://x.com/abc/status/999");
  assert.equal(priceFor(lic), 4000);
  const chk = await (await call(env, `/lic/check?key=${k}`)).json();
  assert.equal(chk.price, 4000);
  assert.match(expiredScript({ ok: false, reason: "expired", trial: true, mode: "bank", bank: "テスト銀行", price: 4000 }), /4,000円\(初月・リポスト割\)を下の口座/);
  assert.equal(priceFor({ ...lic, pays: ["2027-01-01"] }), 5000);
  const apply = await (await call(env, "/lic/apply")).text();
  assert.match(apply, /引用リポストのURL/);
  assert.match(apply, /#PR/);
});
