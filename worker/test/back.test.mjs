// トーク画面の左上「戻る」: 1回のタップで一覧へ1回だけ移る・スクロールでは戻らない
import test from "node:test";
import assert from "node:assert/strict";
import src from "../src/toukare-assist.user.js";

const body = src.match(/function fixBack\(\) \{[\s\S]*?\n  \}\n/)[0];
function setup() {
  const h = {}, win = {}, a = { dataset: {}, style: {}, addEventListener: (k, f) => (h[k] = f) };
  const loc = { n: 0, assign() { this.n++; } };
  const fixBack = new Function("document", "location", "window", body + "; return fixBack;")(
    { querySelector: () => a }, loc, { addEventListener: (k, f) => (win[k] = f) });
  fixBack(); fixBack(); // 2回呼んでも登録は1回
  const ev = (x, y, extra = {}) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }], prevented: 0, preventDefault() { this.prevented++; }, stopPropagation() {}, ...extra });
  return { h, win, loc, ev };
}

test("タップ1回で一覧へ。続けて届くクリックでは二重に移らない", () => {
  const { h, loc, ev } = setup();
  h.touchstart(ev(10, 10));
  const end = ev(11, 10, { touches: [] });
  h.touchend(end);
  h.click(ev(11, 10));
  assert.equal(loc.n, 1);
  assert.equal(end.prevented, 1);
});

test("指を動かした(スクロール・ピンチ)ときは戻らない", () => {
  const { h, loc, ev } = setup();
  h.touchstart(ev(10, 10));
  h.touchend(ev(10, 60, { touches: [] }));
  h.touchstart(ev(10, 10));
  h.touchend(ev(10, 10, { touches: [{}] })); // もう1本の指が残っている
  assert.equal(loc.n, 0);
});

test("パソコンのクリックでも戻れる。前の画面に戻ってきたらまた押せる", () => {
  const { h, win, loc, ev } = setup();
  h.click(ev(0, 0)); h.click(ev(0, 0));
  assert.equal(loc.n, 1);
  win.pageshow();
  h.click(ev(0, 0));
  assert.equal(loc.n, 2);
});
