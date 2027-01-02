import os, sys, json
os.environ.setdefault("WORKER_URL", "http://x"); os.environ.setdefault("API_SECRET", "x")
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from bot.toukare import parse_chat_list, parse_chat, parse_profile_script
from bot.gmail_code import extract_code
from bot.drafts import parse_drafts

LIST = '''<a href="/friend/chat/100000001" class="radius100" style="display:block;"> </a>
<a href="/friend/chat/100000001" style="display:block;margin-left:70px;"> <div style="margin:10px 0 5px;position:relative;"> <span style="font-size:16px;">k 30歳</span> <span style="font-size:11px;display:block;">会社員 年収秘密</span> </div> <div style="position:absolute;top:5px;right:0;"> <span style="font-size:11px;color:#555;">今日 20:43</span> </div> <div style="position:relative;margin:0 25px 10px 0;"> マッチ嬉しいです。たろうと言います。よろしくお願いします！ </div> </a>
<a href="/friend/chat/100000002" class="radius100"> </a>'''

CHAT = '''<ul id="messages">
<li style="font-size:13px;display:block;margin:20px 0;text-align:center;">12/15</li>
<li id="message_910680986" style="display:block;overflow:hidden;margin:10px 5px;text-align:right;"> <div style="float:right;"></div> <div style="display:inline-block;font-size:9px;vertical-align:bottom;">16:29</div> <div style="margin-right:0px;"> <div style="word-break: break-all;text-align:left;color:#333;padding:10px;">こんにちは！すごくタイプだったので思わずいいねしちゃいました！</div> </div> </li>
<li id="message_911145321" style="display:block;margin:10px;text-align:center;"> <div style="margin:20px 10px 0;" class="radius5"> はなこさんがメッセージを承認しました </div> <div style="font-size:9px;margin-top:5px;">20:42</div> </li>
<li id="message_911145364" style="display:block;overflow:hidden;margin:10px;text-align:left;position:relative;"> <div style="float:left;width:35px;"> <a href="#" onclick="profile_open(100000002);return(false);"></a> </div> <div style="margin-left:0px;"> <div style="word-break: break-all;color:#333;padding:10px;"> よろしくお願いします </div> </div> <div style="display:inline-block;font-size:9px;">20:45</div> </li>
</ul>'''

def test_list():
    c = parse_chat_list(LIST)
    assert len(c) == 1 and c[0]["id"] == "100000001" and c[0]["name"] == "k" and c[0]["age"] == "30"
    assert c[0]["sub"].startswith("会社員") and "マッチ嬉しい" in c[0]["last"] and c[0]["when"] == "今日 20:43"

def test_chat():
    m = parse_chat(CHAT)
    assert [x["from"] for x in m] == ["me", "system", "them"]
    assert m[2]["text"] == "よろしくお願いします" and m[2]["id"] == "911145364" and m[0]["date"] == "12/15"
    assert m[0]["time"] == "16:29"

def test_code():
    body = "東カレデートの認証コードは以下のとおりです。\n\n認証コード: 627591\n有効期限: 2026-12-09 21:25\n"
    assert extract_code(body) == "627591"

def test_drafts():
    assert parse_drafts('```json\n{"drafts": ["a", "b", " "]}\n```') == [["a"], ["b"]]
    assert parse_drafts('{"drafts": [["x", "y"], ["z"]]}') == [["x", "y"], ["z"]]


def test_style_runs():
    from bot.check import _add_style
    msgs = [{"from": "me", "text": "了解！"}, {"from": "me", "text": "楽しみ"}, {"from": "them", "text": "うん"},
            {"from": "me", "text": "じゃあ明日"}]
    assert _add_style([], msgs) == ["了解！ ｜ 楽しみ", "じゃあ明日"]

def test_profile():
    p = parse_profile_script('<div>自己紹介 <b>カフェ好き</b></div><div style="background:url(\'https://d1.cloudfront.net/uploaded_images/4/78/x_300x300.jpg\')"></div>')
    assert "カフェ好き" in p["text"] and p["photos"]


def test_message_times():
    import datetime
    from bot.toukare import message_times
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now = datetime.datetime(2026, 1, 3, 12, 0, tzinfo=jst)
    out = message_times([{"date": "12/31", "time": "20:15"}, {"date": "1/2", "time": "9:05"}, {"date": "", "time": "10:00"}], now)
    assert out[0]["at"] == datetime.datetime(2025, 12, 31, 20, 15, tzinfo=jst)
    assert out[1]["at"].day == 2 and out[2]["at"].day == 3


def test_nudge_logic(monkeypatch):
    import datetime
    from bot import check
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now = datetime.datetime(2026, 12, 15, 21, 0, tzinfo=jst)
    monkeypatch.setattr(check, "_now", lambda: now)
    store = {}
    monkeypatch.setattr(check.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(check.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setattr(check, "make_nudge", lambda *a, **k: [["そういえば", "週末どうでした？"]])
    chats_msgs = {
        "1": [{"id": "1", "from": "them", "text": "hi", "date": "12/11", "time": "10:00"},
              {"id": "2", "from": "me", "text": "よろしく", "date": "12/12", "time": "10:00"}],   # 3日経過 → 対象
        "2": [{"id": "3", "from": "them", "text": "hi", "date": "12/14", "time": "10:00"},
              {"id": "4", "from": "me", "text": "よろしく", "date": "12/14", "time": "12:00"}],   # 33時間 → 対象外
        "3": [{"id": "5", "from": "me", "text": "はじめまして", "date": "12/10", "time": "10:00"}],  # 一度も返信なし → 対象外
        "4": [{"id": "6", "from": "them", "text": "hi", "date": "12/1", "time": "10:00"},
              {"id": "7", "from": "me", "text": "a", "date": "12/2", "time": "10:00"},
              {"id": "8", "from": "me", "text": "既に送った追い", "date": "12/12", "time": "10:00"}],  # 追い済み → 対象外
    }
    store["nudge_sent:4"] = ["既に送った追い"]
    class T:
        def chat(self, pid): return chats_msgs[pid]
    chats = [{"id": k, "name": f"n{k}", "age": "30", "sub": "", "when": "12/12"} for k in chats_msgs]
    cards = []
    check._nudge_drafts(T(), chats, [], cards)
    assert len(cards) == 1 and "n1" in cards[0]["altText"]
    cards2 = []
    check._nudge_drafts(T(), chats, [], cards2)   # 同じ状況で2回目は出さない
    assert cards2 == []


def test_free_slots():
    import datetime
    from bot.calendar_slots import free_slots, JST
    ics = """BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
DTSTART:20261218T100000Z
DTEND:20261218T130000Z
SUMMARY:busy
END:VEVENT
END:VCALENDAR
"""
    now = datetime.datetime(2026, 12, 15, 12, 0, tzinfo=JST)
    s = free_slots(ics, now)
    assert len(s) == 3 and not any(x.startswith("12/18") for x in s)


def test_rallies():
    from bot.drafts import rallies
    m = [{"from": f} for f in ["me", "them", "me", "them", "them", "me", "system"]]
    assert rallies(m) == 2


def test_persona_pairs_stats():
    from bot.persona import _pairs, _stats
    msgs = [{"from": "them", "text": "休日なにしてる？"}, {"from": "me", "text": "カフェ巡り！"}, {"from": "me", "text": "代官山よく行く😂"},
            {"from": "system", "text": "x"}, {"from": "them", "text": "いいね"}, {"from": "me", "text": "今度行こ！"}]
    pr = _pairs(msgs)
    assert pr == [("休日なにしてる？", ["カフェ巡り！", "代官山よく行く😂"]), ("いいね", ["今度行こ！"])]
    st = _stats(pr)
    assert "連投する割合 50%" in st and "メッセージ数 3" in st


def test_parse_drafts_never_leaks_json():
    from bot.drafts import parse_drafts
    assert parse_drafts({"drafts": [["a", "b"], ["c"]]}) == [["a", "b"], ["c"]]
    # 途中で切れた JSON
    cut = '{"drafts": [["いいね！", "どこ行くの？"], ["案2の'
    out = parse_drafts(cut)
    assert out and all("{" not in t and "[" not in t for d in out for t in d)
    # 案の中に JSON が混ざっていたら捨てる
    assert parse_drafts({"drafts": [['{"drafts": [["x"]]}'], ["ok"]]}) == [["ok"]]
    assert parse_drafts('{"drafts": [[') == []


def test_choice_examples(monkeypatch):
    from bot import persona
    store = {"choices": [{"context": [{"from": "them", "text": "週末なにしてた？"}], "chosen": ["カフェ行ってた！"],
                          "others": [["家でゴロゴロ"]], "sent": ["カフェ行ってた！代官山の"]},
                         {"context": [], "chosen": None, "others": [["はじめまして"]], "sent": ["マッチ嬉しいです！"]}]}
    monkeypatch.setattr(persona.state, "get", lambda k, d=None: store.get(k, d))
    ex = persona._examples()
    assert "直した後" in ex and "選ばなかった案: 家でゴロゴロ" in ex and "自分で書いて送った: マッチ嬉しいです！" in ex
    assert "全部選ばず自分で書いた" in persona._choices_text()


ROW = '''<li style="margin:0 10px;" id="li_friend_{id}"><div style="overflow:hidden;position:relative;"><div style="width:70px;float:left;">
<a href="/friend/chat/{id}" class="radius100" style="display:block;background:url('a_300x300.jpg') center;">{badge}</a></div>
<a href="/friend/chat/{id}" style="display:block;margin-left:70px;"><div style="margin:10px 0 5px;"><span style="font-size:16px;">さくら 27歳</span><span style="font-size:11px;">会社員</span></div>
<div style="position:absolute;top:5px;right:0;"><span style="font-size:11px;">12/26</span></div><div style="position:relative;">よろしくお願いします！</div></a></div></li>'''


def test_unread_rows():
    rows = ROW.format(id=1, badge="") + ROW.format(id=2, badge='<p class="radius100 alert_badge">1</p>')
    c = {x["id"]: x for x in parse_chat_list(rows)}
    assert c["1"]["unread"] is False and c["2"]["unread"] is True
    assert c["1"]["name"] == "さくら" and c["1"]["last"] == "よろしくお願いします！"


def test_safe_skips_unread(monkeypatch):
    from bot import check
    store = {"enabled": {"3": True}, "known_last": {"1": "よろしくお願いします！", "2": "よろしくお願いします！"}}
    monkeypatch.setattr(check.state, "get", lambda k, d=None: store.get(k, d))
    chats = [{"id": "1", "last": "よろしくお願いします！", "unread": False},
             {"id": "2", "last": "よろしくお願いします！", "unread": True},
             {"id": "3", "last": "x", "unread": True}]
    assert [c["id"] for c in check._safe(chats)] == ["1", "3"]  # 未読でも AI オンの人は開く(自動返信のため)


def test_full_learn_progress(monkeypatch):
    """導入直後の学習: 未読の人は読まない・進み具合を書く・最後は必ず「終わった」にする"""
    from bot import check
    store, writes = {}, []

    def put(k, v):
        store[k] = json.loads(json.dumps(v))
        if k == "learn_progress":
            writes.append(dict(store[k]))
    monkeypatch.setattr(check.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(check.state, "put", put)
    read = []

    class T:
        def chat_list(self, limit):
            return [{"id": str(i), "last": "x", "unread": i % 4 == 0} for i in range(1, 13)]
    def fake_build(t, chats, limit_chats, seen, progress, want=None):
        for i, c in enumerate(chats):
            read.append(c["id"]); seen[c["id"]] = "x"; progress(i + 1)
    monkeypatch.setattr(check.persona, "build", fake_build)
    check.full_learn_run(T())
    assert "4" not in read and "8" not in read and len(read) == 9
    assert writes[-1]["finished"] and writes[-1]["done"] == 9 and writes[-1]["skipped"] == 3
    assert any(0 < w["done"] < 9 and not w["finished"] for w in writes)  # 途中経過も出る
    assert store["full_learned"] is True and set(store["known_last"]) == set(read)


def test_odd_row_is_treated_as_unread():
    """見たことのない印が付いた行(ほかの行と形がちがう行)は、念のため開かない"""
    odd = ROW.format(id=9, badge='<em class="x">!</em>')
    rows = "".join(ROW.format(id=i, badge="") for i in range(1, 4)) + odd
    c = {x["id"]: x for x in parse_chat_list(rows)}
    assert [k for k, v in c.items() if v["unread"]] == ["9"]


def test_persona_stops_after_enough_real_talks(monkeypatch):
    """やり取りが続いた人を want 人集めたら、それ以上は開かない"""
    from bot import persona
    opened = []

    class T:
        def chat(self, pid):
            opened.append(pid)
            if int(pid) % 2:  # 奇数: 1通目だけで終わった人
                return [{"from": "me", "text": "マッチ嬉しいです！"}]
            return [{"from": "me", "text": "こんにちは"}, {"from": "them", "text": "よろしく"},
                    {"from": "me", "text": "カフェ好きですか？"}, {"from": "them", "text": "好き"}, {"from": "me", "text": "いいですね！"}]
        def my_profile(self):
            return ""
    monkeypatch.setattr(persona.state, "get", lambda k, d=None: d)
    try:
        persona.build(T(), [{"id": str(i)} for i in range(1, 40)], limit_chats=150, want=3)
    except Exception:
        pass  # Claude を呼ぶところより前の、開く数だけを見る
    assert len(opened) <= 7


def test_login_by_hand(monkeypatch):
    """Gmail なし: 画面のボタン → コードを頼む → 入れてもらったコードでログイン。ちがうコードは新しいコードでやり直す"""
    from bot import toukare
    store, log = {}, []
    monkeypatch.setattr(toukare.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(toukare.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setattr(toukare.state, "delete", lambda k: store.pop(k, None))
    monkeypatch.setattr(toukare.time, "sleep", lambda s: None)
    t = toukare.Toukare.__new__(toukare.Toukare)
    codes = iter(["1111", "2222"])

    def fake_poll(get, seconds, every=3):
        if store.get("login_wait", {}).get("phase") == "go":
            store["login_go"] = 1          # 本人がボタンを押した
        else:
            store["login_code"] = next(codes)  # 本人がコードを入れた
        return get()
    monkeypatch.setattr(toukare, "_poll", fake_poll)
    t._request_code = lambda: log.append("request")
    t._enter_code = lambda c: (log.append(c), c == "2222")[1]
    t._login_by_hand()
    assert log == ["request", "1111", "request", "2222"]
    assert "login_wait" not in store and "login_code" not in store  # 終わったら画面の入力欄も消える


def test_login_by_hand_gives_up(monkeypatch):
    from bot import toukare
    store = {}
    monkeypatch.setattr(toukare.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(toukare.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setattr(toukare.state, "delete", lambda k: store.pop(k, None))
    monkeypatch.setattr(toukare, "_poll", lambda get, s, every=3: None)  # 誰も押さない
    t = toukare.Toukare.__new__(toukare.Toukare)
    import pytest
    with pytest.raises(RuntimeError):
        t._login_by_hand()
    assert "login_wait" not in store


def test_official_notice_skipped(monkeypatch):
    """東カレデート公式のお知らせは公式とみなし、開かない"""
    from bot import check
    from bot.toukare import is_official
    assert is_official({"name": "東カレデート事務局", "age": "", "sub": "", "last": "お知らせ"})
    assert not is_official({"name": "さくら", "age": "27", "sub": "会社員", "last": "よろしく"})
    monkeypatch.setattr(check.state, "get", lambda k, d=None: {"enabled": {"7": True}}.get(k, d))
    assert check._safe([{"id": "7", "last": "x", "official": True}]) == []


def test_mailer_sends_once(monkeypatch):
    """アポのお知らせは、まだ送っていないものだけを自分あてに1回送る"""
    from bot import mailer
    store = {"appo_list": [{"pid": "1", "name": "A", "summary": "12/29 19:30 渋谷", "date": "12/29", "time": "19:30", "place": "渋谷", "mailed": False},
                           {"pid": "2", "name": "B", "summary": "x", "mailed": True}]}
    monkeypatch.setattr(mailer.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(mailer.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "abcd efgh ijkl mnop")
    monkeypatch.setenv("GMAIL_ADDRESS", "me@example.com")
    sent = []

    class S:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def login(self, u, p): assert p == "abcdefghijklmnop"
        def sendmail(self, f, to, body): sent.append((to, body))
    assert mailer.send_pending(lambda: S()) == 1
    assert sent[0][0] == ["me@example.com"]
    assert store["appo_list"][0]["mailed"] is True
    assert mailer.send_pending(lambda: S()) == 0


def test_mailer_without_gmail_does_nothing(monkeypatch):
    from bot import mailer
    monkeypatch.delenv("GMAIL_APP_PASSWORD", raising=False)
    assert mailer.send_pending(lambda: (_ for _ in ()).throw(AssertionError("呼ばれない"))) == 0


def test_mailer_calendar_link_3h():
    from bot.mailer import calendar_link
    from urllib.parse import urlparse, parse_qs
    q = parse_qs(urlparse(calendar_link({"pid": "1", "name": "A", "start": "2026-12-29T23:00"})).query)
    assert q["dates"] == ["20261229T230000/20261230T020000"]  # 日をまたいでも3時間
    assert calendar_link({"name": "A"}) == ""
    q2 = parse_qs(urlparse(calendar_link({"pid": "7", "name": "Y", "realName": "美咲", "start": "2026-12-29T19:00"})).query)
    assert q2["text"] == ["美咲アポ"] and "7#ta-profile" in q2["details"][0]


def test_mailer_queue_from_seller_address(monkeypatch):
    """販売者のアドレス(SENDER_APP_PASSWORD)から、積まれたメールをお客さんと自分あてに送り、送ったものは消す"""
    from bot import mailer
    store = {"mail_q": [{"id": "a", "to": "cust@example.com", "subject": "📅 Yアポ決定", "body": "本文"},
                        {"id": "b", "to": "self", "subject": "📊 今週", "body": "本文"},
                        {"id": "c", "to": "bad", "subject": "x", "body": "x"}]}
    monkeypatch.setattr(mailer.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(mailer.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setenv("SENDER_APP_PASSWORD", "wxyz wxyz wxyz wxyz")
    monkeypatch.setenv("TOUKARE_EMAIL", "owner@example.com")
    sent = []

    class S:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def login(self, u, p): assert u == "tokare.assist.support@gmail.com" and p == "wxyzwxyzwxyzwxyz"
        def sendmail(self, f, to, body): sent.append((f, to, body))
    assert mailer.send_queue(lambda: S()) == 3
    assert [x[1] for x in sent] == [["cust@example.com"], ["owner@example.com"]]
    assert "tokare.assist.support@gmail.com" in sent[0][2]
    assert store["mail_q"] == []


def test_mailer_queue_needs_seller_password(monkeypatch):
    from bot import mailer
    monkeypatch.delenv("SENDER_APP_PASSWORD", raising=False)
    assert mailer.send_queue(lambda: (_ for _ in ()).throw(AssertionError("呼ばれない"))) == 0


def test_mailer_own_appo_uses_seller_address_when_set(monkeypatch):
    """自分あてのアポのお知らせも、販売者のアドレスがあればそこから送る"""
    from bot import mailer
    store = {"appo_list": [{"pid": "1", "name": "A", "summary": "s", "mailed": False}]}
    monkeypatch.setattr(mailer.state, "get", lambda k, d=None: store.get(k, d))
    monkeypatch.setattr(mailer.state, "put", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setenv("SENDER_APP_PASSWORD", "p")
    monkeypatch.delenv("GMAIL_APP_PASSWORD", raising=False)
    monkeypatch.setenv("TOUKARE_EMAIL", "owner@example.com")
    sent = []

    class S:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def login(self, u, p): sent.append(u)
        def sendmail(self, f, to, body): sent.append(to)
    assert mailer.send_pending(lambda: S()) == 1
    assert sent == ["tokare.assist.support@gmail.com", ["owner@example.com"]]


def test_mailer_when_text_and_subject():
    from bot import mailer
    a = {"name": "リリ", "start": "2027-01-04T19:00", "place": "表参道のタイ料理屋", "pid": "9"}
    assert mailer.when_text(a) == "1/4(月) 19:00〜22:00"
    body = mailer._body(a)
    assert "日時: 1/4(月) 19:00〜22:00" in body and "場所: 表参道のタイ料理屋" in body


def test_mailer_sends_html_when_present():
    from bot import mailer
    m = mailer._msg("a@b.c", "d@e.f", "件名", "本文", "<b>HTML</b>")
    raw = m.as_string()
    assert "multipart/alternative" in raw and "text/html" in raw and "text/plain" in raw



def test_mailer_photo_mosaic_inline():
    """相手の写真はモザイクにしてメールに埋め込む。取れなければ写真の欄ごと消す"""
    import io
    from PIL import Image
    from bot import mailer
    buf = io.BytesIO(); Image.new("RGB", (300, 300), (200, 120, 90)).save(buf, "JPEG")
    html = '<td x><img src="cid:taphoto" width="72"></td><b>本文</b>'
    raw = mailer._msg("a@b.c", "d@e.f", "件名", "本文", html, "https://x/p.jpg", fetch=lambda u: buf.getvalue()).as_string()
    assert "multipart/related" in raw and "Content-ID: <taphoto>" in raw
    raw2 = mailer._msg("a@b.c", "d@e.f", "件名", "本文", html, "https://x/p.jpg", fetch=lambda u: b"broken").as_string()
    assert "cid:taphoto" not in raw2 and "related" not in raw2


def test_mailer_display_name_with_real_name():
    from bot import mailer
    assert mailer.disp({"name": "リリ", "realName": "美咲"}) == "リリ(美咲)"
    assert mailer.disp({"name": "リリ"}) == "リリ"


def test_line_exchanged_and_start_date():
    import datetime
    from bot.check import line_exchanged, start_date
    me = lambda t: {"from": "me", "text": t}
    them = lambda t: {"from": "them", "text": t}
    assert line_exchanged([me("よかったらLINE交換しましょう！"), them("いいですよ！")])
    assert line_exchanged([me("こんにちは"), them("LINEのIDです abc123")])
    assert not line_exchanged([me("もうアプリやめるのでよかったらLINE交換しましょう！")]), "返事がなければ交換できていない"
    assert not line_exchanged([me("こんにちは"), them("よろしくです")])
    today = datetime.date(2027, 1, 2)
    assert start_date([{"date": "12/28"}, {"date": "01/02"}], today) == "2026-12-28"
    assert start_date([{"date": "01/01"}], today) == "2027-01-01"
    assert start_date([{"date": ""}], today) == "2027-01-02"
