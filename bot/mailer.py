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


def _body(a):
    lines = [f"{a.get('name') or '相手'}さんとのアポが決まりました。", ""]
    for k, label in (("date", "日にち"), ("time", "時間"), ("place", "場所")):
        if a.get(k):
            lines.append(f"{label}: {a[k]}")
    if a.get("summary"):
        lines += ["", a["summary"]]
    if a.get("pid"):
        lines += ["", f"トーク: https://tokyo-calendar-date.jp/friend/chat/{a['pid']}"]
    lines += ["", "— 東カレアシスタント"]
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
            msg["Subject"] = Header(f"📅 アポ決定: {a.get('name') or ''}さん {a.get('summary') or ''}".strip(), "utf-8")
            msg["From"] = user
            msg["To"] = user
            s.sendmail(user, [user], msg.as_string())
            a["mailed"] = True
            sent += 1
    state.put("appo_list", items)
    return sent


if __name__ == "__main__":
    print(f"アポのお知らせ: {send_pending()}件送信")
