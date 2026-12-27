// 成績ページは30日分を同時に読む(順番に読むと7秒以上かかって「押しても開かない」になっていた)
import test from "node:test";
import assert from "node:assert/strict";
import { statsPage } from "../src/extras.js";
import { makeEnv } from "./fake.mjs";

test("成績ページの読み込みは、KV の待ち時間が積み重ならない", async () => {
  const env = makeEnv({});
  const get = env.KV.get.bind(env.KV);
  let inflight = 0, peak = 0;
  env.KV.get = async (k, o) => { inflight++; peak = Math.max(peak, inflight); await new Promise((r) => setTimeout(r, 20)); inflight--; return get(k, o); };
  const t0 = Date.now();
  const r = await statsPage(env, new URL("https://w/assist/stats?t=x"));
  assert.equal(r.status || 200, 200);
  assert.ok(peak >= 30, `同時に読む(最大 ${peak} 件)`);
  assert.ok(Date.now() - t0 < 400, `速い(${Date.now() - t0}ms)`);
});
