// お客さん(と自分)に送るメールの文面。送るのは販売者の GitHub 側(bot/mailer.py が tokare.assist.support@gmail.com から送る)
import { calendarLink, profileUrl, appoName } from "./assist.js";

export function whenText(a) {
  const m = String(a.start || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m) {
    const st = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    const en = new Date(st.getTime() + 3 * 3600e3);
    const hm = (d) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    return `${st.getUTCMonth() + 1}月${st.getUTCDate()}日(${"日月火水木金土"[st.getUTCDay()]}) ${hm(st)}〜${hm(en)}`;
  }
  return [a.date, a.time && `${a.time}〜`].filter(Boolean).join(" ");
}

export function appoMail(a) {
  const lines = [`${a.name || "相手"}さんとのアポが決まりました。`, ""];
  if (whenText(a)) lines.push(`日時: ${whenText(a)}`);
  if (a.place) lines.push(`場所: ${a.place}`);
  if (a.summary) lines.push("", a.summary);
  const cal = calendarLink(a);
  if (cal) lines.push("", "Googleカレンダーに3時間の予定を入れる(1タップ):", cal);
  if (a.pid) lines.push("", `プロフィールはこちら: ${profileUrl(a.pid)}`);
  lines.push("", "— 東カレアシスタント", "(このメールは、あなたの東カレアシスタントから自動で届いています)");
  return { subject: `📅 ${appoName(a)}アポ決定 ${whenText(a)} ${a.place || ""}`.trim(), body: lines.join("\n") };
}

export function weeklyMail(r) {
  const lines = ["この1週間で、AI があなたの代わりにやったことです。", "",
    `🤖 返信: ${r.msgs}通(${r.people}人とやり取り)`, `💞 新しいマッチ: ${r.matches}人`];
  if ((r.appos || []).length) lines.push(`📅 アポ: ${r.appos.length}件(${r.appos.map((x) => `${x.name}さん`).join("、")})`);
  if (r.minutes) lines.push("", `⏱ メッセージを考える時間 約${r.minutes}分ぶんを代わりにやりました`);
  if ((r.latest || []).length) lines.push("", "最近 AI が送ったメッセージ:", ...r.latest.map((l) => `・${l.name}さんへ「${l.text}」`));
  lines.push("", "AI が送ったメッセージは、東カレの画面の「⚙️ アシスタント」→「自動返信の記録」から全部見られます。", "", "— 東カレアシスタント");
  return { subject: `📊 今週のAIの成果: 返信${r.msgs}通・新マッチ${r.matches}人${(r.appos || []).length ? `・アポ${r.appos.length}件` : ""}`, body: lines.join("\n") };
}

const escH = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// アポのお知らせ(HTML): 日時・場所、ボタン、決まるまでのやり取りをトーク風に
export function appoHtml(a) {
  const cal = calendarLink(a);
  const prof = a.pid ? profileUrl(a.pid) : "";
  const btn = (href, label, main) => `<a href="${escH(href)}" style="display:inline-block;margin:4px 6px 4px 0;padding:12px 18px;border-radius:24px;text-decoration:none;font-weight:bold;font-size:14px;${main ? "background:#B08D57;color:#ffffff" : "background:#ffffff;color:#6d5631;border:1px solid #B08D57"}">${label}</a>`;
  const hm = (t) => { if (!t) return ""; const d = new Date(t + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  const bubbles = (a.log || []).map((m) => `<tr><td style="padding:3px 0;text-align:${m.me ? "right" : "left"}">
    <div style="display:inline-block;max-width:80%;text-align:left;padding:9px 13px;border-radius:16px;font-size:14px;line-height:1.5;white-space:pre-wrap;${m.me ? "background:#e0cb9b;color:#2b2416;border-bottom-right-radius:4px" : "background:#ffffff;color:#222;border:1px solid #e6dcc8;border-bottom-left-radius:4px"}">${escH(m.t)}</div>
    <div style="font-size:10px;color:#9a8a6a;margin-top:2px">${m.me ? "あなた" : escH(a.name || "相手")} ${hm(m.at)}</div></td></tr>`).join("");
  return `<div style="background:#f4efe6;padding:20px 10px;font-family:-apple-system,'Hiragino Sans','Hiragino Kaku Gothic ProN',sans-serif">
  <div style="max-width:560px;margin:0 auto">
    <div style="background:#141210;color:#f3e7c9;border-radius:16px;padding:20px;border:1px solid #B08D57">
      <div style="font-size:13px;color:#cbb88f">📅 アポが決まりました</div>
      <div style="font-size:22px;font-weight:bold;margin:6px 0 12px">${escH(appoName(a))}さんと${a.place ? `、${escH(a.place)}` : ""}</div>
      ${whenText(a) ? `<div style="font-size:16px;margin:4px 0">🕖 ${escH(whenText(a))}</div>` : ""}
      ${a.place ? `<div style="font-size:16px;margin:4px 0">📍 ${escH(a.place)}</div>` : ""}
      <div style="margin-top:14px">${cal ? btn(cal, "📆 Googleカレンダーに入れる", true) : ""}${prof ? btn(prof, "👤 プロフィールはこちら", false) : ""}</div>
    </div>
    ${bubbles ? `<div style="margin:18px 0 6px;font-size:14px;font-weight:bold;color:#6d5631">💬 決まるまでのやり取り</div>
    <div style="background:#efe9de;border-radius:16px;padding:12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${bubbles}</table></div>` : ""}
    <div style="font-size:11px;color:#9a8a6a;margin-top:16px">— 東カレアシスタント(このメールは、あなたの東カレアシスタントから自動で届いています)</div>
  </div></div>`;
}

// 販売者の Worker で、送るメールを積んで GitHub 側に送ってもらう
export async function queueMail(env, item) {
  const q = JSON.parse((await env.KV.get("mail_q")) || "[]");
  q.push({ id: crypto.randomUUID().slice(0, 12), at: Date.now(), ...item });
  await env.KV.put("mail_q", JSON.stringify(q.slice(-200)));
  if (env.GH_TOKEN && env.GH_REPO) {
    await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/mail.yml/dispatches`, {
      method: "POST", headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "toukare-bot" },
      body: JSON.stringify({ ref: "main" }),
    }).catch(() => {});
  }
}

// お客さんの Worker → 販売者に「このメールを送って」と頼む(アドレスは販売者がライセンスから引く)
export async function notifySeller(env, kind, data) {
  if (!env.LICENSE_SERVER || !env.LICENSE_KEY) return false;
  try {
    const r = await fetch(`${env.LICENSE_SERVER}/lic/notify`, { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: env.LICENSE_KEY, kind, data }) });
    return !!(await r.json()).ok;
  } catch (e) {
    return false;
  }
}
