// 導入マニュアルの中の「💬 わからない所を質問」: AI がマニュアルをもとに答える / 解決しないときは運営に送る
import test from "node:test";
import assert from "node:assert/strict";
import { licApi, manualText } from "../src/lic.js";
import { makeEnv, kv } from "./fake.mjs";

const call = (env, path, body, ip = "1.1.1.1") => licApi(new Request("https://s" + path, { method: "POST", headers: { "CF-Connecting-IP": ip }, body: JSON.stringify(body) }), env, new URL("https://s" + path));
const MANUAL = "<!doctype html><style>.x{}</style><h2>Cloudflare</h2><p>トークン作成画面を開く を押す</p><script>var a=1</script>";

function fakeFetch(seen) {
  return async (url, opt) => {
    url = String(url);
    if (url.includes("raw.githubusercontent.com")) return new Response(MANUAL);
    if (url.includes("api.anthropic.com")) { seen.push(JSON.parse(opt.body)); return new Response(JSON.stringify({ content: [{ type: "text", text: "「トークン作成画面を開く」を押してください。" }], usage: { input_tokens: 10, output_tokens: 5 } })); }
    return new Response("{}");
  };
}

test("マニュアルの文字だけを AI に渡す(スクリプトや見た目の指定は入れない)", () => {
  const t = manualText(MANUAL);
  assert.ok(t.includes("トークン作成画面を開く"));
  assert.ok(!t.includes("var a") && !t.includes(".x{"));
});

test("質問すると、マニュアルを読ませた AI の答えが返り、質問の記録が残る", async () => {
  const seen = [];
  globalThis.fetch = fakeFetch(seen);
  const env = makeEnv({}); env.ANTHROPIC_API_KEY = "k";
  const r = await (await call(env, "/lic/ask", { q: "トークンはどこ？", hist: [{ q: "前の質問", a: "前の答え" }] })).json();
  assert.ok(r.a.includes("トークン作成画面"));
  assert.ok(seen[0].system.includes("トークン作成画面を開く"));
  assert.equal(seen[0].messages.length, 3, "前のやり取りも渡す");
  assert.equal(kv(env, "ask_log")[0].q, "トークンはどこ？");
});

test("1人1日30問まで(使いすぎで料金がかさまない)", async () => {
  globalThis.fetch = fakeFetch([]);
  const env = makeEnv({}); env.ANTHROPIC_API_KEY = "k";
  for (let i = 0; i < 30; i++) await call(env, "/lic/ask", { q: "q" + i });
  const r = await call(env, "/lic/ask", { q: "もう1問" });
  assert.equal(r.status, 429);
  assert.equal((await call(env, "/lic/ask", { q: "別の人" }, "2.2.2.2")).status, 200);
});

test("運営に送る: メールアドレスが必要。届いた質問は販売者あてのメールに積む", async () => {
  globalThis.fetch = fakeFetch([]);
  const env = makeEnv({});
  assert.equal((await call(env, "/lic/ask/send", { q: "動かない", email: "" })).status, 400);
  const r = await (await call(env, "/lic/ask/send", { q: "動かない", email: "c@example.com", hist: [{ q: "a", a: "b" }] })).json();
  assert.equal(r.ok, true);
  const m = kv(env, "mail_q")[0];
  assert.equal(m.to, "self");
  assert.ok(m.body.includes("c@example.com") && m.body.includes("動かない"));
});
