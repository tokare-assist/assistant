// Gmail なしの人のログインコード: 待っているときだけ受け取る・数字だけ・状態に出る
import test from "node:test";
import assert from "node:assert/strict";
import { assistApi as handleAssist } from "../src/assist.js";
import { makeEnv, kv } from "./fake.mjs";

const TOKEN = "tok";
const call = (env, path, body) => handleAssist(new Request("https://w.example" + path, {
  method: body ? "POST" : "GET", headers: { "X-Assist-Token": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
}), env, new URL("https://w.example" + path));

test("ログイン待ちでないときはコードを受け取らない", async () => {
  const env = makeEnv({ assist_token: TOKEN });
  const r = await call(env, "/assist/login", { code: "1234" });
  assert.equal(r.status, 409);
  assert.equal(kv(env, "login_code"), null);
});

test("待っているとき: ボタン → login_go、コード → 数字だけ保存して「確認中」に", async () => {
  const env = makeEnv({ assist_token: TOKEN, login_wait: { phase: "go", at: Date.now() } });
  assert.equal((await (await call(env, "/assist/state")).json()).login.phase, "go");
  await call(env, "/assist/login", { go: true });
  assert.ok(kv(env, "login_go"));
  env.store.set("login_wait", JSON.stringify({ phase: "code", at: Date.now() }));
  assert.equal((await call(env, "/assist/login", { code: "ab" })).status, 400);
  await call(env, "/assist/login", { code: " 12 34 " });
  assert.equal(kv(env, "login_code"), "1234");
  assert.equal(kv(env, "login_wait").phase, "checking");
});

test("30分より古いログイン待ちは出さない(止まった処理の入力欄を残さない)", async () => {
  const env = makeEnv({ assist_token: TOKEN, login_wait: { phase: "go", at: Date.now() - 31 * 60e3 } });
  assert.equal((await (await call(env, "/assist/state")).json()).login, null);
});
