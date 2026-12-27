// お客さん(と自分)に送るメールの文面。送るのは販売者の GitHub 側(bot/mailer.py が tokare.assist.support@gmail.com から送る)
import { calendarLink, profileUrl, appoName } from "./assist.js";

export function appoMail(a) {
  const lines = [`${a.name || "相手"}さんとのアポが決まりました。`, ""];
  for (const [k, label] of [["date", "日にち"], ["time", "時間"], ["place", "場所"]]) if (a[k]) lines.push(`${label}: ${a[k]}`);
  if (a.summary) lines.push("", a.summary);
  const cal = calendarLink(a);
  if (cal) lines.push("", "Googleカレンダーに3時間の予定を入れる(1タップ):", cal);
  if (a.pid) lines.push("", `相手のプロフィール: ${profileUrl(a.pid)}`);
  lines.push("", "— 東カレアシスタント", "(このメールは、あなたの東カレアシスタントから自動で届いています)");
  return { subject: `📅 ${appoName(a)}アポ決定 ${a.summary || ""}`.trim(), body: lines.join("\n") };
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
