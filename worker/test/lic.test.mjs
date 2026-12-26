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
