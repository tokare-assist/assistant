// ライセンス: お試しは東カレのアカウントごとに1回・支払いは note のメンバーシップ・マニュアルはだれでも開ける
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

test("申し込みページは note のメンバーシップの流れ(振込の説明は出ない)", async () => {
  const html = await (await call(makeEnv({}), "/lic/apply")).text();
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

test("特商法の表記に振込や Gmail が残っていない", async () => {
  const html = await (await call(makeEnv({}), "/lic/law")).text();
  assert.doesNotMatch(html, /振込|Gmail/);
  assert.match(html, /note のメンバーシップ/);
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
