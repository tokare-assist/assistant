"""アポ(デートの日時)が決まったら、自分あてにメールで知らせる。

Worker がトークを見て「日にちと時間が決まった」と判断すると appo_list に積む。
ここでそれを読み、まだ送っていないものを Gmail から自分あてに送る。
Gmail のアプリパスワードを設定していない人は送れないので、東カレの画面のお知らせだけになる。
"""
import os
import smtplib
from email.mime.text import MIMEText
from email.header import Header
from email.utils import formataddr

SENDER_DEFAULT = "tokare.assist.support@gmail.com"


def _creds():
    """送信元。販売者のアドレス(SENDER_APP_PASSWORD があれば)を優先し、なければ自分の Gmail"""
    spw = (os.environ.get("SENDER_APP_PASSWORD") or "").replace(" ", "")
    if spw:
        return os.environ.get("SENDER_ADDRESS") or SENDER_DEFAULT, spw
    pw = (os.environ.get("GMAIL_APP_PASSWORD") or "").replace(" ", "")
    user = os.environ.get("GMAIL_ADDRESS") or ""
    return (user, pw) if pw and user else ("", "")


def _me():
    """自分(このツールの持ち主)のアドレス"""
    return os.environ.get("TOUKARE_EMAIL") or os.environ.get("GMAIL_ADDRESS") or ""


def mosaic(url, fetch=None):
    """相手のプロフィール写真を、遠目に誰か分かるくらいのモザイクにした JPEG。取れなければ None"""
    try:
        import io
        from PIL import Image
        data = fetch(url) if fetch else __import__("requests").get(url, timeout=15).content
        im = Image.open(io.BytesIO(data)).convert("RGB")
        w, h = im.size
        s = min(w, h)
        im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))
        im = im.resize((16, 16), Image.BILINEAR).resize((144, 144), Image.NEAREST)  # 16×16 マスのモザイク
        out = io.BytesIO()
        im.save(out, "JPEG", quality=80)
        return out.getvalue()
    except Exception:
        return None


def _msg(frm, to, subject, body, html="", photo="", fetch=None):
    if html:  # HTML(ボタン・トーク風のやり取り・写真)とテキストの両方を入れる
        import re
        from email.mime.multipart import MIMEMultipart
        from email.mime.image import MIMEImage
        img = mosaic(photo, fetch) if photo and "cid:taphoto" in html else None
        if not img:
            html = re.sub(r'<td[^>]*><img src="cid:taphoto"[^>]*></td>', "", html)
        alt = MIMEMultipart("alternative")
        alt.attach(MIMEText(body, "plain", "utf-8"))
        alt.attach(MIMEText(html, "html", "utf-8"))
        if img:
            m = MIMEMultipart("related")
            m.attach(alt)
            pic = MIMEImage(img, "jpeg")
            pic.add_header("Content-ID", "<taphoto>")
            pic.add_header("Content-Disposition", "inline", filename="photo.jpg")
            m.attach(pic)
        else:
            m = alt
    else:
        m = MIMEText(body, "plain", "utf-8")
    m["Subject"] = Header(subject, "utf-8")
    m["From"] = formataddr((str(Header("東カレアシスタント", "utf-8")), frm))
    m["To"] = to
    return m

from bot import state


def profile_url(pid):
    """押すと相手のプロフィールが開くリンク(トーク画面を開いて、ツールがプロフィールを開く)"""
    return f"https://tokyo-calendar-date.jp/friend/chat/{pid or ''}#ta-profile"


def calendar_link(a):
    """Googleカレンダーに「アポ」の予定(3時間)を入れるリンク。開始日時がわからなければ空"""
    import re
    import datetime as dt
    from urllib.parse import urlencode
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})", a.get("start") or "")
    if not m:
        return ""
    st = dt.datetime(*map(int, m.groups()))
    f = lambda t: t.strftime("%Y%m%dT%H%M%S")
    name = (a.get("realName") or a.get("name") or "").removesuffix("さん").strip() or "相手"
    q = {"action": "TEMPLATE", "text": f"{name}アポ", "dates": f"{f(st)}/{f(st + dt.timedelta(hours=3))}",
         "ctz": "Asia/Tokyo", "details": f"{a.get('summary') or ''}\nプロフィール: {profile_url(a.get('pid'))}",
         "location": a.get("place") or ""}
    return "https://calendar.google.com/calendar/render?" + urlencode(q)


def when_text(a):
    """開始日時から「1月4日(月) 19:00〜22:00」。わからなければ日にち・時間をそのまま"""
    import re
    import datetime as dt
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})", a.get("start") or "")
    if m:
        st = dt.datetime(*map(int, m.groups()))
        en = st + dt.timedelta(hours=3)
        return f"{st.month}/{st.day}({'月火水木金土日'[st.weekday()]}) {st:%H:%M}〜{en:%H:%M}"
    return " ".join(x for x in (a.get("date"), a.get("time") and f"{a['time']}〜") if x)


def disp(a):
    """「リリ(美咲)」: 表示名のあとに、相手が名乗った名前"""
    n = (a.get("name") or "").removesuffix("さん").strip()
    r = (a.get("realName") or "").removesuffix("さん").strip()
    return f"{n}({r})" if n and r and n != r else (n or r or "相手")


def _body(a):
    lines = [f"🎉 おめでとうございます！ {disp(a)}さんとのアポが決まりました。", ""]
    if when_text(a):
        lines.append(f"日時: {when_text(a)}")
    if a.get("place"):
        lines.append(f"場所: {a['place']}")
    if a.get("summary"):
        lines += ["", a["summary"]]
    cal = calendar_link(a)
    if cal:
        lines += ["", "Googleカレンダーに3時間の予定を入れる(1タップ):", cal]
    if a.get("pid"):
        lines += ["", f"プロフィールはこちら: {profile_url(a['pid'])}"]
    lines += ["", "— アシスタント"]
    return "\n".join(lines)


def send_pending(smtp_factory=None):
    """送っていないアポのお知らせを送る。送った件数を返す"""
    user, pw = _creds()
    to = _me()
    if not pw or not user or not to:
        return 0
    items = state.get("appo_list", []) or []
    todo = [a for a in items if not a.get("mailed")]
    if not todo:
        return 0
    make = smtp_factory or (lambda: smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30))
    sent = 0
    with make() as s:
        s.login(user, pw)
        for a in todo:
            msg = _msg(user, to, f"🎉 アポが決まりました: {disp(a)}さん {when_text(a)} {a.get('place') or ''}".strip(), _body(a), a.get("html") or "", a.get("photo") or "")
            s.sendmail(user, [to], msg.as_string())
            a["mailed"] = True
            sent += 1
    state.put("appo_list", items)
    return sent


def send_queue(smtp_factory=None):
    """販売者だけ: お客さん(と自分)あてに積まれたメール(mail_q)を、販売者のアドレスから送る。送った件数を返す"""
    spw = (os.environ.get("SENDER_APP_PASSWORD") or "").replace(" ", "")
    if not spw:
        return 0
    frm = os.environ.get("SENDER_ADDRESS") or SENDER_DEFAULT
    q = state.get("mail_q", []) or []
    if not q:
        return 0
    make = smtp_factory or (lambda: smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30))
    done = set()
    with make() as s:
        s.login(frm, spw)
        for it in q:
            to = _me() if it.get("to") == "self" else it.get("to") or ""
            if "@" not in to:
                done.add(it.get("id"))
                continue
            try:
                s.sendmail(frm, [to], _msg(frm, to, it.get("subject") or "", it.get("body") or "", it.get("html") or "", it.get("photo") or "").as_string())
            except smtplib.SMTPRecipientsRefused:
                pass  # 宛先がおかしいものは捨てる
            done.add(it.get("id"))
    # 送っている間に積まれたものは残す
    now = state.get("mail_q", []) or []
    state.put("mail_q", [x for x in now if x.get("id") not in done])
    return len(done)


def send_test(smtp_factory=None):
    """送信元の設定を確かめるため、自分あてに1通だけ送る"""
    user, pw = _creds()
    to = _me()
    if not pw or not user or not to:
        print("送信元か宛先が設定されていません")
        return 0
    make = smtp_factory or (lambda: smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30))
    with make() as s:
        s.login(user, pw)
        s.sendmail(user, [to], _msg(user, to, "✅ 東カレアシスタント: メール送信のテスト",
                   f"このメールが届いていれば、{user} からのお知らせメールは正しく送れています。\n\n— 東カレアシスタント").as_string())
    return 1


if __name__ == "__main__":
    import sys
    if "--test" in sys.argv:
        print(f"テストメール: {send_test()}件送信")
        sys.exit(0)
    print(f"アポのお知らせ: {send_pending()}件送信")
    print(f"お客さんへのメール: {send_queue()}件送信")
