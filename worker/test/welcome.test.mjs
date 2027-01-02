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

test("この7日間の合計(AIの返信・いいね・マッチ)も返す。8日より前は数えない", async () => {
  const now = Date.now(), D = 86400e3;
  const day = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
  const env = makeEnv({
    auto_log: [
      { at: now - 1000, pid: "1", kind: "reply", parts: ["a", "b"] },
      { at: now - 3 * D, pid: "2", kind: "nudge", parts: ["c"] },
      { at: now - 2 * D, pid: "2", kind: "appo", parts: [] },
      { at: now - 9 * D, pid: "3", kind: "reply", parts: ["古い"] },
    ],
    match_log: { 1: { at: now - D }, 2: { at: now - 10 * D } },
    [`stats:${day(now)}`]: { like_search: 30, like_cloud: 20 },
    [`stats:${day(now - 2 * D)}`]: { like_search: 15 },
    [`stats:${day(now - 20 * D)}`]: { like_search: 999 },
  });
  const r = await sinceSummary(env, now - 60e3);
  assert.equal(r.msgs, 2, "前回からは2通");
  assert.deepEqual(r.week, { msgs: 3, likes: 65, matches: 1, appos: 1, minutes: 9 });
});

test("おかえりカードに「この7日間の合計」を大きな数字で出す", () => {
  assert.ok(src.includes("この7日間の合計"));
  assert.ok(src.includes("人に いいね"));
});
