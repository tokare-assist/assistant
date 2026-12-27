"""アポ(デートの日時)が決まったら、自分あてにメールで知らせる。

Worker がトークを見て「日にちと時間が決まった」と判断すると appo_list に積む。
ここでそれを読み、まだ送っていないものを Gmail から自分あてに送る。
Gmail のアプリパスワードを設定していない人は送れないので、東カレの画面のお知らせだけになる。
"""
import os
import smtplib
from email.mime.text import MIMEText
from email.header import Header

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


def _body(a):
    lines = [f"{a.get('name') or '相手'}さんとのアポが決まりました。", ""]
    for k, label in (("date", "日にち"), ("time", "時間"), ("place", "場所")):
        if a.get(k):
            lines.append(f"{label}: {a[k]}")
    if a.get("summary"):
        lines += ["", a["summary"]]
    cal = calendar_link(a)
    if cal:
        lines += ["", "Googleカレンダーに3時間の予定を入れる(1タップ):", cal]
    if a.get("pid"):
        lines += ["", f"プロフィール: {profile_url(a['pid'])}"]
    lines += ["", "— アシスタント"]
    return "\n".join(lines)


def send_pending(smtp_factory=None):
    """送っていないアポのお知らせを送る。送った件数を返す"""
    pw = (os.environ.get("GMAIL_APP_PASSWORD") or "").replace(" ", "")
    user = os.environ.get("GMAIL_ADDRESS") or os.environ.get("TOUKARE_EMAIL") or ""
    if not pw or not user:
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
            msg = MIMEText(_body(a), "plain", "utf-8")
            nm = (a.get("realName") or a.get("name") or "").removesuffix("さん").strip() or "相手"
            msg["Subject"] = Header(f"📅 {nm}アポ決定 {a.get('summary') or ''}".strip(), "utf-8")
            msg["From"] = user
            msg["To"] = user
            s.sendmail(user, [user], msg.as_string())
            a["mailed"] = True
            sent += 1
    state.put("appo_list", items)
    return sent


if __name__ == "__main__":
    print(f"アポのお知らせ: {send_pending()}件送信")
