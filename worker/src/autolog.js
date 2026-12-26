// 自動で送ったメッセージの記録と、その一覧ページ。
// 一覧で「この送り方はまずい」とコメントすると、AI がルールに直してナレッジに足す(次の返信から反映)。
import { getKnowledge, SECTIONS } from "./knowledge.js";
import { recordCost } from "./extras.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const KIND = { reply: "自動返信", nudge: "追いメッセージ", opener: "マッチ直後の1通目" };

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
