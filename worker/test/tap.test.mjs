// 一覧の「⚙️ アシスタント」ボタンや AI のスイッチ: スクロールの部品に指を取られず、1回押せば1回だけ動く
import test from "node:test";
import assert from "node:assert/strict";
import src from "../src/toukare-assist.user.js";

const body = src.match(/function onTap\(el, fn\) \{[\s\S]*?\n  \}\n/)[0];
const onTap = new Function(body + "; return onTap;")();
function setup() {
  const h = {}; let n = 0;
  const el = { addEventListener: (k, f) => (h[k] = f) };
  onTap(el, () => n++);
  const ev = (x, y, extra = {}) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }], stopped: 0, prevented: 0,
    preventDefault() { this.prevented++; }, stopPropagation() { this.stopped++; }, ...extra });
  return { h, ev, count: () => n };
}

test("指が触れた時点でスクロールの部品に渡さない(これが反応しなかった原因)", () => {
  const { h, ev } = setup();
  const s = ev(5, 5); h.touchstart(s);
  assert.equal(s.stopped, 1);
});

test("1回のタップで1回だけ動く(あとから届く click で二重にならない)", () => {
  const { h, ev, count } = setup();
  h.touchstart(ev(5, 5)); h.touchend(ev(6, 5, { touches: [] })); h.click(ev(6, 5));
  assert.equal(count(), 1);
});

test("スクロールしようとして指を動かしたときは動かない", () => {
  const { h, ev, count } = setup();
  h.touchstart(ev(5, 5)); h.touchend(ev(5, 60, { touches: [] }));
  assert.equal(count(), 0);
});

test("パソコンのクリックでも動く", () => {
  const { h, ev, count } = setup();
  h.click(ev(0, 0));
  assert.equal(count(), 1);
});

test("ツールの部品の上で指が触れたら、スクロールの部品に渡さない(全体の仕組み)", () => {
  const sel = src.match(/const TA_UI = '([^']+)'/)[1];
  assert.match(sel, /\[id\^="ta-"\]/);
  assert.match(src, /for \(const type of \["touchstart", "pointerdown", "mousedown"/);
  const guard = new Function("TA_UI", src.match(/const guardTap = (\(e\) => \{[^\n]+\});/)[1].replace(/^/, "return "))(sel);
  let stopped = 0;
  const mk = (inside) => ({ target: { closest: (q) => (inside && q === sel ? {} : null) }, stopPropagation() { stopped++; } });
  guard(mk(true)); guard(mk(false));
  assert.equal(stopped, 1, "ツールの部品のときだけ止める");
});

test("付箋に気づけるように: 相手の最新メッセージ横の「📝 AIに指示」と最初の案内がある", () => {
  assert.ok(src.includes('b.textContent = "📝 AIに指示"'));
  assert.ok(/ta_note_coach[\s\S]*coachN < 3/.test(src), "案内は最初の3回だけ");
  assert.ok(src.includes("ta-notehint"), "付箋を貼ったメッセージには出さない処理がある");
});

test("探す画面に「💬 メッセージへ」ボタン(自動いいねの下)", () => {
  assert.ok(src.includes('msgFab.href = "/friend/index"'));
  assert.ok(src.includes("fabs.append(fab, msgFab)"), "自動いいねの下に置く");
  assert.ok(/if \(modeKey === "search"\) \{\s*msgFab/.test(src), "探す画面だけ");
});

test("付箋はふだん1行のタブだけ・押すと開く(相手の最新メッセージを押し出さない)", () => {
  assert.ok(/\.ta-sticky \.full\{display:none/.test(src), "中身は閉じている");
  assert.ok(src.includes(".ta-sticky.open .full{display:block}"), "押すと開く");
  assert.ok(src.includes("sc.scrollTo(0, sc.maxScrollY, 0)"), "一番下を見ていたら一番下に戻す");
});

test("⚙️ アシスタント: 押した瞬間に「開いています…」・二度押しは無視", () => {
  assert.ok(src.includes('sb.textContent = "⏳ 開いています…"'));
  assert.ok(/if \(sb\.dataset\.busy\) return;/.test(src));
  assert.ok(src.includes('window.addEventListener("pageshow", sbReset)'));
});

test("探す画面の「自動いいね」と「メッセージへ」は1つの箱に縦並び(別々に位置を決めると重なる)", () => {
  assert.ok(src.includes("#ta-fabs{position:fixed;") && src.includes("flex-direction:column") && src.includes("gap:10px"));
  assert.ok(src.includes("fabs.append(fab, msgFab)"));
  assert.ok(!src.includes("#ta-lk.withmsg"), "古い、別々の位置指定は残さない");
  assert.ok(/#ta-lk,#ta-msgfab\{box-sizing:border-box;min-height:44px/.test(src), "高さは枠込みで44px");
});

test("付箋: どのメッセージ(相手・自分)でもタップで「📝 AIに指示」。右下の「📝 付箋」ボタンはなくした", () => {
  assert.ok(src.includes("paintNoteHint(lpLi)"), "タップしたメッセージに出す");
  assert.ok(!src.includes('class="ta-addnote"'), "用途の分かりにくい右下のボタンはない");
  assert.ok(!/paintNoteHint\(\);/.test(src), "相手の最新メッセージにだけ勝手に出すことはしない");
});

test("状態の取り直しは1分に1回だけ・画面を見ていない間は取りに行かない(KV の読み込みを減らす)", () => {
  assert.ok(src.includes("if (!document.hidden) loadState().then(tickTimers)"));
  assert.ok(!src.includes("setInterval(() => loadState().then(paintNow), 60000)"));
});

test("トーク: 最後のメッセージが入力欄の下に潜ったら余白を足す・東カレの元の余白は消さない・iScroll の位置で一番下か判断", () => {
  assert.ok(src.includes("const ulBase = "));
  assert.ok(src.includes("if (over > 0) apply(over)"));
  assert.ok(src.includes("return sc.y <= (sc.maxScrollY || 0) + 120"));
});

test("この画面でいいねする前に「閉じると止まる・閉じても続けたいならクラウドで」を選ばせる", () => {
  assert.ok(src.includes("この方法は、画面を閉じると止まります"));
  assert.ok(src.includes('w.querySelector(".w-cloud").onclick = () => { w.remove(); $("ta-lkcn").click(); }'));
  assert.ok(/if \(modeKey === "search" && \$\("ta-lkcn"\)\) \{ askWhere\(\); return; \}/.test(src));
});

test("トーク: 入力欄の裏に隠れる高さぶん、いつも下に余白を足す(手でスクロールしても最後まで見える)", () => {
  assert.ok(src.includes("const hidden = Math.max(0, Math.ceil(frameBottom - footTop()))"));
  assert.ok(src.includes('window.addEventListener("resize", () => setTimeout(fitWrapper, 200))'));
});
