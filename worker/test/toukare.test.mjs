// 一覧の読み取り: 未読の見分け・裏で開いてよい人の判断
import test from "node:test";
import assert from "node:assert/strict";
import { parseChatList, rowUnread, safeToOpen } from "../src/toukare.js";

// 本物の一覧の1行(名前などは伏せ字)。いまの本物にある形そのまま
const ROW = (id, extra = "") => `<li style="margin:0 10px;border-bottom:solid 1px #000;display:block;overflow:hidden;position:relative;" id="li_friend_${id}">
  <div style="overflow:hidden;position:relative;">
    <div style="overflow:hidden;width:70px;float:left;padding:10px 0;">
      <a href="/friend/chat/${id}" class="radius100" style="display:block;width:60px;height:60px;background:url('a_300x300.jpg') center;background-size:cover;position:relative;">${extra}
      </a>
    </div>
    <a href="/friend/chat/${id}" style="display:block;margin-left:70px;">
      <div style="margin:10px 0 5px;position:relative;">
        <span style="font-size:16px;color:#E1E1E1;line-height:16px;">さくら 27歳</span>
        <span style="font-size:11px;color:#B1B1B1;display:block;line-height:11px;margin-top:5px;">東京都 会社員</span>
      </div>
      <div style="position:absolute;top:5px;right:0;">
        <span style="font-size:11px;color:#555;">12/26</span>
      </div>
      <div style="position:relative;margin:0 25px 10px 0;">よろしくお願いします！</div>
    </a>
  </div>
</li>`;

test("ふつうの行は未読ではない", () => {
  const [c] = parseChatList(ROW(11));
  assert.equal(c.id, "11");
  assert.equal(c.name, "さくら");
  assert.equal(c.unread, false);
});

test("赤い数字の札・太字・badge などの印がある行は未読とみなす", () => {
  assert.equal(parseChatList(ROW(12, '<p class="radius100 alert_badge">1</p>'))[0].unread, true);
  assert.equal(parseChatList(ROW(13, '<span style="background:#e33">3</span>'))[0].unread, true);
  assert.equal(rowUnread('<div style="font-weight:bold">x</div>'), true);
  assert.equal(rowUnread('<span class="unread_count"></span>'), true);
});

test("日付(12/26)や年齢の数字を未読と間違えない", () => {
  assert.equal(rowUnread(ROW(14)), false);
});

test("未読がある人は、AIオフなら本人が見た文と同じでも開かない。AIオンなら開く(自動返信のため)", () => {
  const c = { id: "1", last: "よろしくお願いします！", unread: true };
  assert.equal(safeToOpen(c, {}, { 1: "よろしくお願いします！" }), false);
  assert.equal(safeToOpen(c, { 1: true }, {}), true);
  assert.equal(safeToOpen({ ...c, unread: false }, {}, { 1: "よろしくお願いします！" }), true);
});

test("東カレデート公式のお知らせは公式とみなし、開かない・返さない", async () => {
  const { isOfficial } = await import("../src/toukare.js");
  assert.equal(isOfficial({ name: "東カレデート事務局", age: "", sub: "", last: "キャンペーンのお知らせ" }), true);
  assert.equal(isOfficial({ name: "運営", age: "", sub: "", last: "x" }), true);
  assert.equal(isOfficial({ name: "さくら", age: "27", sub: "会社員", last: "よろしく" }), false);
  assert.equal(isOfficial({ name: "あや", age: "", sub: "", last: "メッセージ交換を始めましょう" }), false);
  assert.equal(safeToOpen({ id: "9", official: true, last: "x" }, { 9: true }, { 9: "x" }), false);
});
