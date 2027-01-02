// 自動で送ったメッセージの記録と、その一覧ページ。
// 一覧で「この送り方はまずい」とコメントすると、AI がルールに直してナレッジに足す(次の返信から反映)。
import { getKnowledge, SECTIONS } from "./knowledge.js";
import { recordCost } from "./extras.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const KIND = { reply: "自動返信", nudge: "追いメッセージ", opener: "マッチ直後の1通目", appo: "📅 アポ決定" };

// entries: [{ pid, name, kind, parts, prev }] をまとめて先頭に足す(1回の書き込み)
export async function logAuto(env, entries) {
  if (!entries.length) return;
  const log = (await getJSON(env, "auto_log", [])) || [];
  const now = Date.now();
  const add = entries.map((e, i) => ({ id: (now + i).toString(36), at: now, ...e }));
  await env.KV.put("auto_log", JSON.stringify([...add, ...log].slice(0, 150))).catch(() => {});
}

// トーク画面の🤖マーク用: その相手に自動で送った文
export async function autoTexts(env, pid) {
  const log = (await getJSON(env, "auto_log", [])) || [];
  return log.filter((e) => e.pid === pid).flatMap((e) => e.parts || []);
}

// コメント → ナレッジのルール(1行)に直して保存
export async function commentToRule(env, id, comment) {
  const log = (await getJSON(env, "auto_log", [])) || [];
  const e = log.find((x) => x.id === id);
  if (!e || !comment.trim()) return null;
  const keys = SECTIONS.map(([k, t]) => `${k}: ${t}`).join("\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(20000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 300,
      system: "マッチングアプリの返信アシスタントが自動で送ったメッセージに、本人がダメ出しのコメントをしました。"
        + "次から同じ失敗をしないよう、本人のナレッジに足す短いルール(1文・40字以内・「〜する」「〜しない」の形)に直し、入れる項目を選びます。"
        + "答えは必ず submit_rule ツールで返す。",
      tools: [{ name: "submit_rule", description: "ルールを提出する", input_schema: { type: "object", properties: {
        section: { type: "string", enum: SECTIONS.map(([k]) => k) }, rule: { type: "string" } }, required: ["section", "rule"] } }],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `# 項目\n${keys}\n\n# 相手の直前のメッセージ\n${e.prev || "(なし)"}\n\n# 自動で送ったメッセージ\n${(e.parts || []).join("\n")}\n\n# 本人のコメント\n${comment}` }],
    }),
  });
  let section = "ng", rule = comment.trim().slice(0, 80);
  if (r.ok) {
    const data = await r.json();
    await recordCost(env, "haiku", data.usage, "draft");
    const use = data.content.find((b) => b.type === "tool_use");
    if (use && use.input && use.input.rule) {
      rule = String(use.input.rule).slice(0, 120);
      if (SECTIONS.some(([k]) => k === use.input.section)) section = use.input.section;
    }
  }
  const k = await getKnowledge(env);
  k.sections[section] = [...(k.sections[section] || []), { text: rule, src: "me" }].slice(-40);
  await env.KV.put("knowledge", JSON.stringify(k));
  e.comment = comment.trim().slice(0, 300);
  e.rule = rule;
  e.section = section;
  await env.KV.put("auto_log", JSON.stringify(log)).catch(() => {});
  return { rule, section: (SECTIONS.find(([k2]) => k2 === section) || [])[1] || section };
}

export async function autoLogPage(env, url) {
  const log = (await getJSON(env, "auto_log", [])) || [];
  const tok = esc(url.searchParams.get("t") || "");
  const fmt = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(5, 16).replace("-", "/").replace("T", " ");
  const rows = log.map((e) => `<div class="card">
    <div class="h"><b>${esc(e.name || "")}</b><span class="k">${KIND[e.kind] || ""}</span><span class="t">${fmt(e.at)}</span></div>
    ${e.prev ? `<div class="prev">相手: ${esc(e.prev)}</div>` : ""}
    <div class="sent">${(e.parts || []).map((p) => `<div class="b">${esc(p)}</div>`).join("")}</div>
    ${e.rule ? `<div class="done">✅ ナレッジに追加: ${esc(e.rule)}</div>`
      : `<form class="c" data-id="${esc(e.id)}"><input name="c" placeholder="まずい点があれば(例: 昼のアポは組まない)" autocomplete="off"><button>送る</button></form>`}
  </div>`).join("") || `<p class="s">まだ自動で送ったメッセージはありません</p>`;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>自動返信の一覧</title><style>
body{margin:0;background:#fffaf1;font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#333}
header{position:sticky;top:0;background:#1d1d1d;color:#e8d8b8;padding:12px 16px;font-weight:bold;display:flex;gap:8px;align-items:center;z-index:2}
header a{color:#e8d8b8;text-decoration:none;font-size:20px}
main{padding:12px 16px 40px;max-width:560px;margin:0 auto}
.card{background:#fff;border:1px solid #efe5d3;border-radius:14px;padding:12px 14px;margin:0 0 10px}
.h{display:flex;gap:8px;align-items:baseline}.k{font-size:11px;color:#B08D57}.t{margin-left:auto;font-size:11px;color:#999}
.prev{font-size:12px;color:#888;margin:6px 0}.b{background:#e8d8b8;border-radius:12px;padding:6px 10px;margin:4px 0 0 30px;font-size:14px}
.c{display:flex;gap:6px;margin-top:8px}.c input{flex:1;font-size:16px;padding:7px 9px;border:1px solid #e0d2b4;border-radius:8px}
.c button{font-size:14px;padding:0 12px;border:0;border-radius:8px;background:#B08D57;color:#fff}
.done{font-size:12px;color:#5b7f4f;margin-top:8px}.s{font-size:13px;color:#999}
</style></head><body><header><a href="https://tokyo-calendar-date.jp/friend/index">‹</a>🤖 自動返信の一覧</header><main>
<p class="s">まずい送り方にはコメントしてください。ルールに直してナレッジに足し、次の返信から気をつけます。</p>${rows}</main>
<script>{
for (const f of document.querySelectorAll("form.c")) f.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const v = f.c.value.trim(); if (!v) return;
  const b = f.querySelector("button"); b.textContent = "…"; b.disabled = true;
  try {
    const r = await fetch("/assist/autolog/comment?t=${tok}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: f.dataset.id, comment: v }) });
    const j = await r.json();
    const d = document.createElement("div"); d.className = "done";
    d.textContent = j.rule ? "✅ ナレッジ(" + j.section + ")に追加: " + j.rule : "うまく追加できませんでした";
    f.replaceWith(d);
  } catch (e) { b.textContent = "もう一度"; b.disabled = false; }
});
}</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// これまでに自動で送った分を、残っている記録からさかのぼって一覧に足す(1回だけ使う)。
// 手がかり: 追いメッセージの記録 / 自動返信に使った返信案(1日残る) / 自動送信のときに文体見本へ足した「｜」区切りの文
export async function backfillAutoLog(env, since) {
  const { fetchChat } = await import("./toukare.js");
  const enabled = (await getJSON(env, "enabled", {})) || {};
  const chats = ((await getJSON(env, "chats", [])) || []).filter((c) => enabled[c.id]);
  const samples = (await getJSON(env, "style_samples", [])) || [];
  const multi = new Set(samples.filter((s) => s.includes(" ｜ ")).flatMap((s) => s.split(" ｜ ").map((x) => x.replace(/\s/g, ""))));
  const log = (await getJSON(env, "auto_log", [])) || [];
  const have = new Set(log.flatMap((e) => (e.parts || []).map((p) => e.pid + ":" + p.replace(/\s/g, ""))));
  const now = new Date(Date.now() + 9 * 3600e3);
  const at = (m) => {
    const d = m.date || "", tm = (m.time || "").match(/(\d{1,2}):(\d{2})/);
    let y = now.getUTCFullYear(), mo = now.getUTCMonth() + 1, da = now.getUTCDate();
    const mm = d.match(/(?:(\d{4})[/年])?(\d{1,2})[/月](\d{1,2})/);
    if (/昨日/.test(d)) { const t = new Date(now.getTime() - 86400e3); y = t.getUTCFullYear(); mo = t.getUTCMonth() + 1; da = t.getUTCDate(); }
    else if (mm && !/今日/.test(d)) { y = mm[1] ? +mm[1] : y; mo = +mm[2]; da = +mm[3]; }
    return Date.UTC(y, mo - 1, da, tm ? +tm[1] : 0, tm ? +tm[2] : 0) - 9 * 3600e3;
  };
  const add = [];
  for (const c of chats.slice(0, 30)) {
    const nudges = new Set(((await getJSON(env, `nudge_sent:${c.id}`, [])) || []).map((x) => x.replace(/\s/g, "")));
    let cache = null;
    try { cache = JSON.parse((await env.KV.get(`draft_cache:${c.id}`)) || "null"); } catch (e) {}
    const cached = new Set(((cache && cache.drafts && cache.drafts[0]) || []).map((x) => x.replace(/\s/g, "")));
    const page = await fetchChat(env, c.id).catch(() => null);
    if (!page) continue;
    const real = page.messages.filter((m) => m.from !== "system");
    let prev = "";
    for (const m of real) {
      if (m.from === "them") { prev = String(m.text || "").slice(0, 200); continue; }
      const n = String(m.text || "").replace(/\s/g, "");
      if (!n || at(m) < since || have.has(c.id + ":" + n)) continue;
      const kind = nudges.has(n) ? "nudge" : (cached.has(n) || multi.has(n)) ? "reply" : null;
      if (!kind) continue;
      have.add(c.id + ":" + n);
      add.push({ id: "b" + at(m).toString(36) + add.length, at: at(m), pid: c.id, name: c.name, kind, parts: [m.text], prev });
    }
  }
  const merged = [...log, ...add].sort((a, b) => b.at - a.at).slice(0, 150);
  await env.KV.put("auto_log", JSON.stringify(merged));
  // 文体見本から、AI が自動で送った文を取り除く(自分の真似を学ばないように)
  const ai = new Set(merged.flatMap((e) => (e.parts || []).map((p) => p.replace(/\s/g, ""))));
  const clean = samples.filter((s) => !s.split(" ｜ ").every((p) => ai.has(p.replace(/\s/g, ""))));
  if (clean.length !== samples.length) await env.KV.put("style_samples", JSON.stringify(clean));
  return add.length;
}

// 付箋 → (全体に効かせたそうなら)ナレッジのルール。その子だけの話なら null
export async function noteToRule(env, text, quote = "") {
  if (!env.ANTHROPIC_API_KEY || !String(text || "").trim()) return null;
  const keys = SECTIONS.map(([k, t]) => `${k}: ${t}`).join("\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 300,
      system: "マッチングアプリの返信アシスタントに、本人がトークのメッセージへ付箋で指示を書きました。"
        + "その指示が、この相手だけの軌道修正(例: 「ここで誘うべし」「この子は代々木上原住み」「この話題は広げて」)か、"
        + "どの相手にも効かせたいダメ出し・方針(例: 「このメッセージはないわ」「(笑)とか絶対いらん」「相手に店を決めさせるな」「こういう言い回しはやめて」)かを判断します。"
        + "ルールは本人の意図より広げない(例: 変な場面の「(笑)」へのダメ出しなら「(笑)を使わない」ではなく「確認や誘いの文に(笑)を付けない」)。全体に効かせたいものなら general=true にし、次から同じ失敗をしないための短いルール(1文・40字以内・「〜する」「〜しない」の形)と入れる項目を返す。迷ったら false。"
        + "答えは必ず submit_rule ツールで返す。",
      tools: [{ name: "submit_rule", description: "判定を提出する", input_schema: { type: "object", properties: {
        general: { type: "boolean" }, section: { type: "string", enum: SECTIONS.map(([k]) => k) }, rule: { type: "string" } }, required: ["general"] } }],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `# 項目\n${keys}\n\n# 付箋を貼ったメッセージ\n${quote || "(なし)"}\n\n# 付箋の指示\n${text}` }],
    }),
  });
  if (!r.ok) return null;
  const data = await r.json();
  await recordCost(env, "haiku", data.usage, "draft").catch(() => {});
  const use = (data.content || []).find((b) => b.type === "tool_use");
  const inp = use && use.input;
  if (!inp || inp.general !== true || !inp.rule) return null;
  const rule = String(inp.rule).slice(0, 120);
  const section = SECTIONS.some(([k]) => k === inp.section) ? inp.section : "ng";
  const k = await getKnowledge(env);
  k.sections[section] = [...(k.sections[section] || []), { text: rule, src: "me" }].slice(-40);
  await env.KV.put("knowledge", JSON.stringify(k));
  return { rule, section };
}

// 「おかえり」カード用: 前に画面を開いてから今までに、AI が代わりにやったこと
export async function sinceSummary(env, since) {
  since = Number(since) || 0;
  const log = ((await getJSON(env, "auto_log", [])) || []).filter((e) => e.at > since);
  const sent = log.filter((e) => e.kind !== "appo");
  const msgs = sent.reduce((n, e) => n + Math.max(1, (e.parts || []).length), 0);
  const people = new Set(sent.map((e) => e.pid)).size;
  const matches = Object.values((await getJSON(env, "match_log", {})) || {}).filter((v) => v.at > since).length;
  const appos = log.filter((e) => e.kind === "appo").map((e) => ({ pid: e.pid, name: e.name }));
  const latest = sent.slice(0, 3).map((e) => ({ pid: e.pid, name: e.name, text: String((e.parts || [])[0] || "").slice(0, 40), at: e.at }));
  // この7日間の合計(前回から数件だけでも、AI がふだんどれだけ動いているかが伝わるように)
  const wk = Date.now() - 7 * 86400e3;
  const all = (await getJSON(env, "auto_log", [])) || [];
  const wMsgs = all.filter((e) => e.at > wk && e.kind !== "appo").reduce((n, e) => n + Math.max(1, (e.parts || []).length), 0);
  const wMatches = Object.values((await getJSON(env, "match_log", {})) || {}).filter((v) => v.at > wk).length;
  let wLikes = 0;
  try { const { lastDays, likesOf } = await import("./extras.js"); wLikes = (await lastDays(env, 7)).reduce((n, d) => n + likesOf(d), 0); } catch (e) {}
  const week = { msgs: wMsgs, likes: wLikes, matches: wMatches, appos: all.filter((e) => e.at > wk && e.kind === "appo").length, minutes: wMsgs * 3 };
  return { since, msgs, people, replies: sent.filter((e) => e.kind === "reply").length, nudges: sent.filter((e) => e.kind === "nudge").length,
    openers: sent.filter((e) => e.kind === "opener").length, matches, appos, latest, minutes: msgs * 3, week };
}
