// 獲得ファネル(直近30日): いいね → マッチ → 返信 → LINE交換 → アポ
import test from "node:test";
import assert from "node:assert/strict";
import { acquisition } from "../src/extras.js";

test("30日分を数えて通過率を出し、いちばん低い段階に改善のヒントを出す", () => {
  const days = [...Array(30)].map((_, i) => ({ day: `d${i}`, like_search: 10, match: i < 10 ? 1 : 0 }));
  const html = acquisition(days, { d30: { talked: 8, line: 1 } }, [{ at: Date.now() - 86400e3 }, { at: Date.now() - 40 * 86400e3 }]);
  assert.match(html, /獲得ファネル/);
  assert.match(html, /<b>300<\/b>/, "いいね 30日×10");
  assert.match(html, /マッチ率 <b>3.3%<\/b>/);
  assert.match(html, /返信率 <b>80%<\/b>/);
  assert.match(html, /LINE交換率 <b>12.5%<\/b>/);
  assert.match(html, /アポ率 <b>100%<\/b>/, "30日より前のアポは数えない");
  assert.match(html, /LINE交換率が低め/);
});

test("返信・LINE交換の集計がまだなら「—」と案内を出す", () => {
  const html = acquisition([{ day: "d", like_search: 5 }], null, []);
  assert.match(html, /💬 返信<\/span><b>—<\/b>/);
  assert.match(html, /次の定期チェック/);
});

test("マッチより返信が多く数えられても、通過率は100%を超えない(多いほうをマッチにする)", () => {
  const html = acquisition([{ day: "d", like_search: 100, match: 3 }], { d30: { talks: 12, talked: 9, line: 2 } }, []);
  assert.match(html, /💞 マッチ<\/span><b>12<\/b>/);
  assert.match(html, /返信率 <b>75%<\/b>/);
});
