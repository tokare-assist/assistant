// おかえりカード: 前に開いてから AI がやったことを数える
import test from "node:test";
import assert from "node:assert/strict";
import { sinceSummary } from "../src/autolog.js";
import { makeEnv } from "./fake.mjs";
import src from "../src/toukare-assist.user.js";

test("前回から今までの返信数・人数・新マッチ・アポを数える(前回より前は数えない)", async () => {
  const T = 1_800_000_000_000;
  const env = makeEnv({
    auto_log: [
      { at: T + 5, pid: "1", name: "A", kind: "reply", parts: ["いいですね！", "表参道で行きましょう"] },
      { at: T + 4, pid: "2", name: "B", kind: "nudge", parts: ["その後どうですか？"] },
      { at: T + 3, pid: "1", name: "A", kind: "appo", parts: [] },
      { at: T + 2, pid: "3", name: "C", kind: "opener", parts: ["はじめまして"] },
      { at: T - 9, pid: "9", name: "Z", kind: "reply", parts: ["前回より前"] },
    ],
    match_log: { 3: { at: T + 1 }, 8: { at: T - 100 } },
  });
  const r = await sinceSummary(env, T);
  assert.equal(r.msgs, 4, "送った吹き出しの数");
  assert.equal(r.people, 3);
  assert.equal(r.matches, 1);
  assert.deepEqual(r.appos, [{ pid: "1", name: "A" }]);
  assert.equal(r.minutes, 12);
  assert.equal(r.latest[0].text, "いいですね！");
});

test("おかえりカードはトークの中では出さず、20分以内の開き直しでは出さない", () => {
  assert.ok(src.includes("function welcomeBack()"));
  assert.ok(/friend\\\/chat\\\/[\s\S]{0,80}ta-welcome/.test(src));
  assert.ok(src.includes("now - seen < 20 * 60e3"));
});
