// 送信ボタン: キーボードが閉じて送られない・二度送り、を起こさない
import test from "node:test";
import assert from "node:assert/strict";
import src from "../src/toukare-assist.user.js";

const body = src.match(/function fixSend\(form, box\) \{[\s\S]*?\n\}\n?/)[0];
function setup(text = "こんにちは") {
  const timers = [];
  const fakeSetInterval = (f) => timers.push(f);
  const mk = () => { const h = {}; return { h, addEventListener: (k, f) => { (h[k] = h[k] || []).push(f); } }; };
  const btn = { ...mk(), dataset: {}, style: {} };
  const box = { value: text };
  let submits = 0;
  const form = { ...mk(), querySelector: () => btn,
    requestSubmit() { const ev = { prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
      (form.h.submit || []).forEach((f) => f(ev)); if (!ev.prevented) submits++; } };
  const fixSend = new Function("setInterval", body + "; return fixSend;")(fakeSetInterval);
  fixSend(form, box);
  const ev = (x = 10, y = 10) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }], p: 0, preventDefault() { this.p++; }, stopPropagation() {} });
  const tap = (x = 10) => { const s = ev(); btn.h.touchstart[0](s); btn.h.touchend[0](ev(x)); return s; };
  return { btn, box, tap, count: () => submits, tick: () => timers.forEach((f) => f()) };
}

test("指が触れた瞬間に入力欄のフォーカスを外させない(キーボードが閉じて画面がずれない)", () => {
  const { tap } = setup();
  assert.equal(tap().p, 1);
});

test("1回押せば1回送る・続けて押しても二度送りしない", () => {
  const { tap, count } = setup();
  tap(); tap(); tap();
  assert.equal(count(), 1);
});

test("送れて入力欄が空になったら、次の1通もすぐ送れる", () => {
  const { tap, count, box, tick } = setup();
  tap(); box.value = ""; tick();
  box.value = "次の文"; tap();
  assert.equal(count(), 2);
});

test("空のときは送らない・指をずらして離したら送らない", () => {
  const s = setup("");
  s.tap(); assert.equal(s.count(), 0);
  const t = setup();
  t.tap(200); assert.equal(t.count(), 0);
});
