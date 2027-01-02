"""3時間おきに動く本体: オンにした相手の返信案と、返信が止まった相手への追いメッセージ案を LINE に送る。"""
import datetime
import re
import os
import pathlib
import traceback
import uuid

from . import line, persona, state
from .drafts import make_drafts, make_nudge
from .calendar_slots import days as cal_days, free_slots
from .toukare import Toukare, message_times

ROOT = pathlib.Path(__file__).resolve().parent.parent
MAX_STYLE = 200


def _file_profile():
    p = ROOT / "my_profile.txt"
    if not p.exists():
        return ""
    lines = [l for l in p.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")]
    return "\n".join(lines)


def _my_profile():
    """本人のナレッジ(メモ + 自動まとめ + my_profile.txt)"""
    return persona.knowledge_text(_file_profile())


def _add_style(samples, msgs):
    """自分の発言を文体見本に。続けて送った(連投)ものは「｜」でつないで1件にする。"""
    run = []
    def flush():
        if run:
            s = " ｜ ".join(run)
            if s not in samples:
                samples.append(s)
            run.clear()
    for m in msgs:
        if m["from"] == "system":
            continue
        if m["from"] == "me" and m["text"] and m["text"] != "[画像]":
            run.append(m["text"])
        else:
            flush()
    flush()
    return samples[-MAX_STYLE:]


LIST_SIZE = 50      # LINE の「一覧」に出す人数
NUDGE_SCOPE = 100   # 追いメッセージを考える対象(直近の人数)
NUDGE_AFTER_H = 48  # 自分の最後のメッセージからこの時間返信がなければ
NUDGE_UNTIL_D = 10  # これより古いやり取りには送らない
NUDGE_HOURS_JST = {12, 21}  # 追いメッセージ案を出す時間帯(手動の「確認」でも出る)


_NORM = re.compile(r"\s|…|\.\.\.")


def full_learn_run(t, limit=200, want=100):
    """導入直後の学習。進み具合を learn_progress に書き、東カレの画面に「学習中 ◯%」を出す。
    学習中は自動送信・返信案を止める(中途半端なナレッジで送らないため)。"""
    import time as _t
    t0 = int(_t.time() * 1000)
    prog = {"done": 0, "total": 0, "start": t0, "finished": False, "skipped": 0}
    state.put("learn_progress", prog)
    try:
        allc = t.chat_list(limit=limit)
        ok = [c for c in allc if not c.get("unread") and not c.get("official")]
        prog.update(total=len(ok), skipped=len(allc) - len(ok))
        state.put("learn_progress", prog)
        seen = state.get("known_last", {}) or {}

        def step(i):
            prog["done"] = i
            if i % 5 == 0 or i == len(ok):
                state.put("learn_progress", prog)

        # 1通目だけで終わった人は学ぶことが少ないので、やり取りが続いた人を want 人集めたら終わり(最大 limit 人まで開く)
        persona.build(t, ok, limit_chats=limit, seen=seen, progress=step, want=want)
        state.put("known_last", seen)
        state.put("full_learned", True)
    finally:
        prog.update(done=prog["total"], finished=True, end=int(_t.time() * 1000))
        state.put("learn_progress", prog)


def _safe(chats):
    """裏で開いても既読が増えない人だけに絞る。
    トーク画面を開くと相手のメッセージが既読になるので、AIオン(自動返信)の人・まだメッセージのない新しいマッチ・
    一覧の最後のメッセージが本人の見た(送った)ものと同じ人だけを開く。"""
    enabled = state.get("enabled", {}) or {}
    known = state.get("known_last", {}) or {}
    out = []
    for c in chats:
        last = c.get("last", "") or ""
        b = _NORM.sub("", last)[:20]
        a = _NORM.sub("", known.get(c["id"], "") or "")
        if c.get("official"):
            continue  # 公式のお知らせは開かない・学ばない
        if c.get("unread") and not enabled.get(c["id"]):
            continue  # 未読がある人は開かない(開くと既読がつく)
        if enabled.get(c["id"]) or "メッセージ交換を始めましょう" in last or (a and b and b in a):
            out.append(c)
    return out


def _now():
    return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))


_SLOTS = None


def _slots():
    """候補日: カレンダーの空き(明日から10日)に、画面でのチェックの付け外しを反映したもの"""
    global _SLOTS
    if _SLOTS is None:
        try:
            ds = cal_days()
            state.put("cal_days", ds)
            print(f"[calendar] {len(ds)}日分を取得 / 空き {sum(1 for d in ds if d['free'])}日")
        except Exception as e:
            print(f"[calendar] 取得できず: {type(e).__name__}")
            ds = state.get("cal_days", []) or []
        picks = state.get("slot_picks", {}) or {}
        _SLOTS = [f"{d['label']} {d['slot']}" for d in ds if picks.get(d["date"], d["free"])]
        if not ds:
            try:
                _SLOTS = free_slots()
            except Exception:
                _SLOTS = []
    return _SLOTS


def _reply_drafts(t, chats, enabled, samples, cards, force=False):
    for c in chats:
        if not enabled.get(c["id"]) and not force:
            continue
        msgs = t.chat(c["id"])
        samples[:] = _add_style(samples, msgs)
        real = [m for m in msgs if m["from"] != "system"]
        key = real[-1]["id"] if real else "first"
        if not force:
            if real and real[-1]["from"] == "me":
                continue  # 相手の返事待ち
            if state.get(f"handled:{c['id']}") == key:
                continue  # この新着にはもう案を出した
        try:
            profile = t.profile(c["id"])
        except Exception:
            profile = None
        drafts = make_drafts(c, msgs, profile, samples, _my_profile(), _slots())
        if not drafts:
            continue
        their = [m["text"] for m in real if m["from"] == "them"]
        job = uuid.uuid4().hex[:10]
        state.put(f"job:{job}", {"pid": c["id"], "name": c["name"], "drafts": drafts, "based_on": key})
        cards.append(line.draft_card(job, c, their[-1] if their else "", drafts, history=real[-6:]))
        state.put(f"handled:{c['id']}", key)


NUDGE_PIDS = []  # 今まさに追いメッセージ対象の人(Safari の一覧で🔔を出す)


def _nudge_drafts(t, chats, samples, cards, gen=True):
    now = _now()
    NUDGE_PIDS.clear()
    for c in chats:
        if c["when"].startswith("今日"):
            continue  # 今日動きがあった人は対象外(48時間たっていない)
        msgs = message_times(t.chat(c["id"]), now)
        real = [m for m in msgs if m["from"] != "system"]
        if not real or real[-1]["from"] != "me" or not any(m["from"] == "them" for m in real):
            continue  # 相手の番でない / 一度も返信がない人には送らない
        last = real[-1]
        if not last["at"]:
            continue
        hours = (now - last["at"]).total_seconds() / 3600
        if hours < NUDGE_AFTER_H or hours > NUDGE_UNTIL_D * 24:
            continue
        trailing = []
        for m in reversed(real):
            if m["from"] != "me":
                break
            trailing.append(m["text"])
        past = state.get(f"nudge_sent:{c['id']}", []) or []
        if any(x in past for x in trailing):
            continue  # 前回の返信以降すでに1回追いメッセージを送っている → 2回目は送らない
        NUDGE_PIDS.append(c["id"])
        if not gen:
            continue  # Safari 版: 🔔を付ける相手を調べるだけ(案は画面で作る)
        if state.get(f"nudge_handled:{c['id']}") == last["id"]:
            continue  # この状況ではもう案を出した
        drafts = make_nudge(c, real, samples, past[-5:])
        state.put(f"nudge_handled:{c['id']}", last["id"])
        if not drafts:
            continue
        job = uuid.uuid4().hex[:10]
        state.put(f"job:{job}", {"pid": c["id"], "name": c["name"], "drafts": drafts, "kind": "nudge"})
        cards.append(line.draft_card(job, c, f"(自分の最後のメッセージから{int(hours // 24)}日返信なし)\n自分: {last['text'][:80]}",
                                     drafts, title="🔔 ", history=real[-6:]))


def run_one(pid):
    """一覧でオンにした直後: その人だけすぐ案を作る(相手の番でなくても作る)。"""
    samples = state.get("style_samples", []) or []
    known = {c["id"]: c for c in (state.get("chats", []) or [])}
    c = known.get(pid) or {"id": pid, "name": pid, "age": "", "sub": "", "when": "", "icon": ""}
    cards = []
    with Toukare() as t:
        _reply_drafts(t, [c], {}, samples, cards, force=True)
    if cards:
        line.push_cards(cards, "返信案")
    else:
        line.text(f"{c['name']}さんの案を作れませんでした")
    return len(cards)


def run_nudge_only():
    """メニューの「追いメッセージ」: 返信が止まっている相手を今すぐ探して案を出す。"""
    samples = state.get("style_samples", []) or []
    cards = []
    with Toukare() as t:
        chats = t.chat_list(limit=NUDGE_SCOPE)
        _nudge_drafts(t, _safe(chats), samples, cards)
    state.put("nudge_ids", NUDGE_PIDS)
    if cards:
        line.push_cards(cards, "追いメッセージ案")
    line.text(f"🔔 直近{len(chats)}人を見て、追いメッセージ案 {len(cards)}件"
              + ("" if cards else "\n(48時間以上返信が止まっていて、まだ追っていない相手はいませんでした)"))
    return len(cards)



DATE_WORDS = re.compile(r"日程|空いて|あいて|候補日|何日|いつ頃|いつごろ|ご飯行|飲みに行|お茶し|予約|待ち合わせ|行きましょう|行きません")


LINE_WORDS = re.compile(r"line\.me/|LINE\s*の?\s*(ID|ＩＤ|交換|追加|送|教え|QR|やって|で)|ライン\s*の?\s*(ID|交換|追加|教え)|ID\s*[:：]", re.I)


def line_exchanged(real):
    """LINE 交換まで進んだか: LINE の話(リンク・ID・交換の打診)が出て、そのあと相手から返事がある。"""
    for i, m in enumerate(real):
        if LINE_WORDS.search(m.get("text") or ""):
            if m["from"] == "them" or any(x["from"] == "them" for x in real[i + 1:]):
                return True
    return False


def start_date(msgs, today=None):
    """トークの最初の日付(マッチした日の目安)を YYYY-MM-DD で。画面の日付は「01/02」など年がないので、今日より先なら去年。"""
    today = today or _now().date()
    for m in msgs:
        d = re.search(r"(?:(\d{4})[/年-])?(\d{1,2})[/月-](\d{1,2})", m.get("date") or "")
        if d:
            y = int(d.group(1)) if d.group(1) else today.year
            mo, da = int(d.group(2)), int(d.group(3))
            if not d.group(1) and (mo, da) > (today.month, today.day):
                y -= 1
            return f"{y:04d}-{mo:02d}-{da:02d}"
    return today.isoformat()


def _funnel(t, chats):
    """成績ページ用: マッチ → 自分から送った → 返信あり → 日程の話 の人数を数える。
    一覧の更新時刻が変わった人だけトークを読み直す(前回の結果を使い回す)。"""
    cache = state.get("funnel_cache", {}) or {}
    safe = _safe(chats)
    out = {}
    for c in chats:
        old = cache.get(c["id"])
        if old and old.get("when") == c["when"] and "line" in old:  # 古い形式(LINE交換を数える前)は1回だけ読み直す
            out[c["id"]] = old
            continue
        if c not in safe:
            if old:
                out[c["id"]] = old  # 相手から新着がある人は開かない(既読がつくため)。前回の結果のまま
            continue
        try:
            msgs = t.chat(c["id"])
            real = [m for m in msgs if m["from"] != "system"]
        except Exception:
            continue
        mine = [i for i, m in enumerate(real) if m["from"] == "me"]
        replied = bool(mine) and any(m["from"] == "them" for m in real[mine[0] + 1:])
        out[c["id"]] = {"when": c["when"], "sent": bool(mine), "replied": replied,
                        "talked": bool(mine) and any(m["from"] == "them" for m in real),
                        "line": line_exchanged(real),
                        "start": (old or {}).get("start") or start_date(msgs),
                        "date": any(DATE_WORDS.search(m["text"] or "") for m in real)}
    state.put("funnel_cache", out)
    v = list(out.values())
    # 獲得ファネル用: 直近30日にマッチした人だけで数える(返信・LINE交換)
    cut = (_now().date() - datetime.timedelta(days=30)).isoformat()
    r30 = [x for x in v if (x.get("start") or "") >= cut]
    state.put("funnel", {"total": len(v), "sent": sum(x["sent"] for x in v), "replied": sum(x["replied"] for x in v),
                         "date_talk": sum(x["date"] for x in v), "updated": _now().strftime("%m/%d %H:%M"),
                         "d30": {"talks": len(r30), "talked": sum(bool(x.get("talked")) for x in r30),
                                 "line": sum(bool(x.get("line")) for x in r30)}})

def run():
    try:  # アポが決まった相手のお知らせメール(前回の分で送れていないもの)
        from bot import mailer
        mailer.send_pending()
    except Exception:
        traceback.print_exc()
    if os.environ.get("ONLY"):
        return run_one(os.environ["ONLY"])
    if os.environ.get("NUDGE_ONLY") == "1":
        return run_nudge_only()
    enabled = state.get("enabled", {}) or {}
    samples = state.get("style_samples", []) or []
    line_on = (state.get("line_mode", "off") or "off") == "on"
    reply_cards, nudge_cards = [], []
    with Toukare() as t:
        chats = t.chat_list(limit=NUDGE_SCOPE)
        state.put("chats", chats[:LIST_SIZE])
        state.put("chats_updated", _now().strftime("%m/%d %H:%M"))
        # 本人のナレッジを1日1回まとめ直す(手動で「今すぐ更新」も可)
        full_learn = os.environ.get("FULL_LEARN") == "1" and not state.get("full_learned")
        req = state.get("persona_request")
        if os.environ.get("PERSONA") == "1" or req or persona.due() or full_learn:
            if req:
                state.delete("persona_request")
            try:
                if full_learn:
                    # 導入直後の1回だけ: 過去のトークをまとめて読んで学習する。未読がある人は開かない(既読をつけない)
                    full_learn_run(t)
                else:
                    persona.build(t, _safe(chats))
            except Exception:
                traceback.print_exc()
        # iPhone の Safari から返信案を作るときに使う情報(メモは Worker 側で最新を足す)
        from .drafts import MODEL, SYSTEM
        _slots()
        state.put("assist_ctx", {"system": SYSTEM, "model": MODEL,
                                 "my_profile": ("## 本人のプロフィール\n" + _file_profile()) if _file_profile() else "",
                                 "stats": (state.get("persona") or {}).get("stats", ""),
                                 "slots": _slots()})

        # 文体を覚えるため、見本が少ないうちは他のトークからも自分の発言を集める
        if len(samples) < 60:
            for c in _safe(chats)[:15]:
                samples = _add_style(samples, t.chat(c["id"]))

        if line_on:
            _reply_drafts(t, chats, enabled, samples, reply_cards)
            if os.environ.get("NOTIFY") == "1" or _now().hour in NUDGE_HOURS_JST:
                _nudge_drafts(t, _safe(chats[:NUDGE_SCOPE]), samples, nudge_cards)
                state.put("nudge_ids", NUDGE_PIDS)
        else:
            # LINE を使わない(Safari 版だけ)ときは、🔔の対象だけ毎回調べ直す
            _nudge_drafts(t, _safe(chats[:NUDGE_SCOPE]), samples, nudge_cards, gen=False)
            state.put("nudge_ids", NUDGE_PIDS)
        try:
            _funnel(t, chats[:NUDGE_SCOPE])
        except Exception:
            traceback.print_exc()
    state.put("style_samples", samples)
    if reply_cards:
        line.push_cards(reply_cards, "返信案")
    if nudge_cards:
        line.push_cards(nudge_cards, "追いメッセージ案")
    if os.environ.get("NOTIFY") == "1" and line_on:
        on = sum(1 for c in chats if enabled.get(c["id"]))
        line.text(f"✅ 確認しました。一覧 {min(len(chats), LIST_SIZE)}人 / オン {on}人\n"
                  f"返信案 {len(reply_cards)}件 / 追いメッセージ案 {len(nudge_cards)}件")
    return len(reply_cards) + len(nudge_cards)


if __name__ == "__main__":
    try:
        n = run()
        print(f"返信案 {n} 件")
    except Exception as e:
        traceback.print_exc()
        try:
            line.text(f"⚠️ 東カレの確認でエラーが出ました\n{type(e).__name__}: {e}"[:500])
        finally:
            raise
