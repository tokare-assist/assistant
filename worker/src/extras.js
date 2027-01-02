// いいね関連の追加機能: AI相性チェック / 成績の記録と表示 / 毎晩のクラウド自動いいね / 新しいマッチの検出
import { getKnowledge } from "./knowledge.js";
import { fetchChat, fetchProfile, tk, loggedOut, safeToOpen } from "./toukare.js";
import { makeDrafts, cachedDrafts, makeOpenerLine } from "./assist.js";
import { fastSend } from "./fast.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const putJSON = (env, key, v, opt) => env.KV.put(key, JSON.stringify(v), opt).catch(() => {});
// 前と同じなら書き込まない(無料枠は1日1000回まで)
const putIfChanged = async (env, key, v, before) => {
  if (JSON.stringify(v) !== JSON.stringify(before)) await putJSON(env, key, v);
};
const jst = () => new Date(Date.now() + 9 * 3600 * 1000);
const today = () => jst().toISOString().slice(0, 10);
const stamp = () => {
  const d = jst();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- Claude の費用の目安 ----------
// 100万トークンあたりのドル(入力, 出力, キャッシュ書き込み, キャッシュ読み込み)
const PRICE = {
  sonnet: [2, 10, 2.5, 0.1],
  haiku: [0.1, 0.5, 0.125, 0.01],
};
export const COST_KINDS = {
  draft: "返信案(自分で押す)", auto: "自動返信", nudge: "追いメッセージ", opener: "マッチ直後の一言",
  fit: "AI相性チェック", persona: "文体の学習(1日1回)",
};
export async function recordCost(env, model, usage, kind = "draft") {
  if (!usage) return;
  const p = PRICE[/haiku/.test(model) ? "haiku" : "sonnet"];
  const usd = ((usage.input_tokens || 0) * p[0] + (usage.output_tokens || 0) * p[1]
    + (usage.cache_creation_input_tokens || 0) * p[2] + (usage.cache_read_input_tokens || 0) * p[3]) / 1e6;
  const micro = Math.round(usd * 1e6);
  if (micro > 0) await bump(env, { cost_u: micro, [`cost_${kind}`]: micro, [`n_${kind}`]: 1 }).catch(() => {});
}

// 返信案に使うモデル。mode: balance(自分で押す案は Sonnet・自動は Haiku) / quality(全部 Sonnet) / save(全部 Haiku)
export const MODES = {
  balance: { label: "おすすめ(バランス)", note: "自分で押す返信案は高品質、自動で送る分は節約モデル" },
  quality: { label: "品質重視", note: "全部いちばん賢いモデル。費用は約10倍" },
  save: { label: "節約", note: "全部節約モデル。費用は最小" },
};
export async function pickModel(env, auto) {
  const mode = (await env.KV.get("model_mode")) || "balance";
  if (mode === "quality") return "claude-sonnet-5-5";
  if (mode === "save") return "claude-haiku-5-5";
  return auto ? "claude-haiku-5-5" : "claude-sonnet-5-5";
}

// ---------- 成績: 日ごとの数を数える ----------
export async function bump(env, fields, day = today()) {
  const key = `stats:${day}`;
  const s = (await getJSON(env, key, {})) || {};
  for (const [k, n] of Object.entries(fields)) s[k] = (s[k] || 0) + n;
  await putJSON(env, key, s, { expirationTtl: 86400 * 120 });
}

// 画面からは10件ずつまとめて届く(1件ごとに書き込むと無料枠を使い切るため)
export async function recordEvent(env, { kind, src, msg, n, likes, skips, msgs }) {
  const src2 = ["search", "thanks", "foot", "cloud"].includes(src) ? src : "search";
  const c = (x) => Math.max(0, Math.min(1000, parseInt(x, 10) || 0));
  if (kind === "batch") {
    const f = {};
    if (c(likes)) f[`like_${src2}`] = c(likes);
    if (c(skips)) f[`skip_${src2}`] = c(skips);
    if (c(msgs)) f.msg = c(msgs);
    if (Object.keys(f).length) await bump(env, f);
  } else if (kind === "like") await bump(env, { [`like_${src2}`]: c(n) || 1, ...(msg ? { msg: 1 } : {}) });
  else if (kind === "skip") await bump(env, { [`skip_${src2}`]: c(n) || 1 });
}

// ---------- AI相性チェック(速さ優先で小さいモデル) ----------
const FIT_TOOL = {
  name: "submit_fit",
  description: "相性の点数と短い理由を返す",
  input_schema: {
    type: "object",
    properties: {
      score: { type: "integer", description: "0〜100。好みに合うほど高い" },
      reason: { type: "string", description: "12文字くらいの短い理由(例: お酒好きが共通)" },
    },
    required: ["score", "reason"],
  },
};

export async function fitScore(env, { text, prefs }) {
  const k = await getKnowledge(env);
  const me = ["basic", "likes", "places", "holiday"]
    .flatMap((key) => (k.sections[key] || []).map((i) => "- " + i.text)).slice(0, 40).join("\n");
  const system = [
    { type: "text", text: "あなたはマッチングアプリのプロフィールを読み、本人(男性)との相性を採点する係です。"
      + "本人の好みに書かれた条件を最重視し、次に趣味・休日・住んでいる場所などの共通点を見ます。"
      + "情報が少ない人は50点前後にします。理由は短く、相手の悪口は書かないこと。" },
    { type: "text", text: `## 本人について\n${me || "(情報なし)"}`, cache_control: { type: "ephemeral" } },
  ];
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 200, system, tools: [FIT_TOOL], tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `## 本人の好み\n${prefs || "(特になし)"}\n\n## 相手のプロフィール\n${String(text || "").slice(0, 3000)}\n\n採点は必ず submit_fit ツールで返してください。` }],
    }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  await recordCost(env, "haiku", data.usage, "fit");
  const use = data.content.find((b) => b.type === "tool_use");
  const score = Math.max(0, Math.min(100, Math.round(Number(use?.input?.score ?? 50))));
  return { score, reason: String(use?.input?.reason || "").slice(0, 24) };
}

// ---------- 毎晩のクラウド自動いいね ----------
export async function getCloud(env) {
  return (await getJSON(env, "cloud_like", {})) || {};
}

// 「☁️ クラウドで今すぐ」を始める/止める
export async function startCloudNow(env, body) {
  const c = await getCloud(env);
  if (body.stop) { if (c.now) c.now.end = Date.now(), c.now.count = c.now.done; }
  else c.now = { at: Date.now(), count: Math.max(1, Math.min(300, parseInt(body.count, 10) || 50)), done: 0, skipped: 0, cfg: body.cfg || c.cfg || {} };
  await putJSON(env, "cloud_like", c);
  return c;
}

export async function setCloud(env, body) {
  const c = await getCloud(env);
  c.on = !!body.on;
  c.hour = Math.max(0, Math.min(23, parseInt(body.hour, 10) || 22));
  c.count = Math.max(1, Math.min(500, parseInt(body.count, 10) || 50));
  if (body.cfg) c.cfg = body.cfg;
  await putJSON(env, "cloud_like", c);
  return c;
}

// 10分ごとの定期実行から呼ばれる: 決めた時刻から、Worker が直接東カレにいいねする。
// 1回に最大8人(1時間に約50人のペース)。スマホも GitHub も使わない。
const PER_TICK = 8;
const XHR = { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript, */*; q=0.01" };
const plainText = (t) => t
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\[nrt]/g, " ").replace(/\\(["'\/])/g, "$1")
  .replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
const idsIn = (t) => [...new Set((t.match(/profile_open\((\d+)\)/g) || []).map((x) => x.match(/\d+/)[0]))];

function skipReason(cfg, text) {
  if (cfg.noPay === true) { // はじめはオフ
    const m = text.match(/初回デート費用\s*(\S+)/);
    if (m && m[1].includes("男性が全て支払う")) return "初回デート費用";
  }
  const words = String(cfg.ng || "").split(/[,、，\s]+/).map((w) => w.trim()).filter(Boolean);
  const hit = words.find((w) => text.includes(w));
  return hit ? "除外ワード" : "";
}

export async function cloudTick(env) {
  const c = await getCloud(env);
  // 「☁️ 今すぐ」: 時刻を待たずに、決めた人数までクラウドでいいねする(6時間たったら打ち切り)
  const now = c.now && c.now.done < c.now.count && Date.now() - c.now.at < 6 * 3600e3 ? c.now : null;
  if (c.now && !now && !c.now.end) { c.now.end = Date.now(); await putJSON(env, "cloud_like", c); }
  if (!now && !c.on) return 0;
  const day = today();
  if (c.day !== day) Object.assign(c, { day, done: 0, skipped: 0, page: 1 });
  if (!now && (jst().getUTCHours() < c.hour || c.done >= c.count)) return 0;
  const run = now || c; // 今回数える先(今すぐ / 毎晩)
  const cfg = (now && now.cfg) || c.cfg || {};
  const save = async (result) => {
    c.last = { at: stamp(), result };
    if (now && now.done >= now.count) now.end = Date.now();
    await putJSON(env, "cloud_like", c);
  };
  const list = await tk(env, "/search/list");
  if (loggedOut(list)) return save("ログインが切れていました(次の定期チェックのあと再開します)");
  const html = await list.text();
  const csrf = (html.match(/name="csrf-token" content="([^"]+)"/) || [])[1] || "";
  const post = (path, data) => tk(env, path, {
    method: "POST", body: new URLSearchParams(data).toString(),
    headers: { ...XHR, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-Token": csrf },
  });
  const seen = new Set((await getJSON(env, "cloud_seen", [])) || []);
  let queue = idsIn(html).filter((id) => !seen.has(id));
  // 探す画面の最初の HTML には人が入っておらず、一覧はあとから読み込まれる。今のページ(最初は1ページ目)から順に取りに行き、見終わったら次のページへ
  for (let k = 0; k < 3 && !queue.length; k++) {
    c.page = c.page || 1;
    const r = await post("/search/listed_users", { page: c.page });
    queue = idsIn(await r.text()).filter((id) => !seen.has(id));
    if (!queue.length) c.page++;
  }
  let liked = 0, looked = 0, skippedNow = 0;
  for (const id of queue) {
    if (liked >= PER_TICK || looked >= 15 || run.done >= run.count) break;
    looked++;
    seen.add(id);
    const r = await tk(env, "/search/show_user?id=" + id, { headers: XHR });
    if (loggedOut(r)) break;
    const raw = await r.text();
    if (!raw.includes(`post_like(${id})`)) continue; // いいね済み
    const text = plainText(raw);
    let why = skipReason(cfg, text);
    if (!why && cfg.ai) {
      try {
        const f = await fitScore(env, { text: text.slice(0, 3000), prefs: cfg.aiPrefs });
        if (f.score < (cfg.aiMin ?? 60)) why = "AI相性";
      } catch (e) { /* 判定できなければ条件だけで決める */ }
    }
    if (why) {
      run.skipped = (run.skipped || 0) + 1;
      skippedNow++;
      continue;
    }
    await new Promise((res) => setTimeout(res, 1500 + Math.random() * 2500)); // 人っぽい間隔
    const lr = await post("/search/like_from_profile", { id });
    const lt = lr ? await lr.text() : "";
    if (!lr || !lr.ok || !/user_buttons/.test(lt) || lt.includes(`post_like(${id})`)) continue;
    liked++;
    run.done = (run.done || 0) + 1;
  }
  if (liked || skippedNow) await bump(env, { ...(liked ? { like_cloud: liked } : {}), ...(skippedNow ? { skip_cloud: skippedNow } : {}) });
  if (looked) await putJSON(env, "cloud_seen", [...seen].slice(-5000));
  await save(now ? `今すぐ: ${now.done}/${now.count}人にいいね・飛ばした ${now.skipped || 0}人` : `今日 ${c.done}/${c.count}人にいいね・飛ばした ${c.skipped || 0}人`);
  return liked;
}

// クラウド自動いいねの試運転: いいねは押さずに、ログイン・一覧・プロフィール読み込み・条件判定まで通るかだけ確かめる
export async function cloudDryRun(env) {
  const c = await getCloud(env);
  const cfg = c.cfg || {};
  const steps = [];
  const list = await tk(env, "/search/list");
  if (loggedOut(list)) return { ok: false, steps: ["❌ 東カレのログインが切れています"] };
  const html = await list.text();
  const csrf = (html.match(/name="csrf-token" content="([^"]+)"/) || [])[1] || "";
  let ids = idsIn(html);
  steps.push(`✅ ログイン中・探す画面を読めた(最初の画面に ${ids.length}人)`);
  steps.push(csrf ? "✅ いいねに使う鍵(csrf)あり" : "⚠️ いいねに使う鍵(csrf)が見つからない");
  if (!ids.length) { // 一覧があとから読み込まれる画面: 1ページ目を取りに行く
    const r = await tk(env, "/search/listed_users", { method: "POST", body: new URLSearchParams({ page: 1 }).toString(),
      headers: { ...XHR, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-Token": csrf } });
    const t = await r.text();
    ids = idsIn(t);
    steps.push(`${ids.length ? "✅" : "❌"} 一覧の1ページ目: ${ids.length}人(応答 ${r.status}・${t.length}文字)`);
  }
  let liked = 0, can = 0, skip = {};
  for (const id of ids.slice(0, 5)) {
    const r = await tk(env, "/search/show_user?id=" + id, { headers: XHR });
    if (loggedOut(r)) { steps.push("❌ プロフィールを開いたらログインが切れた"); break; }
    const raw = await r.text();
    if (!raw.includes(`post_like(${id})`)) { liked++; continue; }
    const text = plainText(raw);
    let why = skipReason(cfg, text);
    if (!why && cfg.ai) {
      try { const f = await fitScore(env, { text: text.slice(0, 3000), prefs: cfg.aiPrefs }); if (f.score < (cfg.aiMin ?? 60)) why = `AI相性(${f.score}点)`; } catch (e) { why = "AI判定エラー"; }
    }
    if (why) skip[why] = (skip[why] || 0) + 1; else can++;
  }
  steps.push(`✅ プロフィール5人を読めた: いいねできる ${can}人・条件で飛ばす ${Object.values(skip).reduce((a, b) => a + b, 0)}人${Object.keys(skip).length ? `(${Object.entries(skip).map(([k, v]) => `${k} ${v}`).join("・")})` : ""}・いいね済み ${liked}人`);
  steps.push(`設定: ${c.on ? `オン(毎晩${c.hour}時ごろ・${c.count}人)` : "オフ"}${c.last ? ` / 最後の実行: ${c.last.at} ${c.last.result}` : ""}`);
  return { ok: true, steps };
}

// ---------- 新しいマッチ: 一覧に初めて出た人を記録し、1通目の案を先に作っておく ----------
const MAX_FIRST = 4;
export async function trackMatches(env, chats) {
  const knownBefore = (await getJSON(env, "known_chats", null)) || [];
  const known = new Set(knownBefore);
  const first = known.size === 0;
  const log = (await getJSON(env, "match_log", {})) || {};
  const logBefore = JSON.parse(JSON.stringify(log));
  let added = 0;
  for (const c of chats) {
    if (known.has(c.id)) continue;
    known.add(c.id);
    if (c.official) continue; // 公式のお知らせはマッチではない
    if (first) continue; // 初回は今いる人を覚えるだけ
    log[c.id] = { at: Date.now(), sent: false };
    added++;
  }
  if (added) {
    await bump(env, { match: added });
    // 新しくマッチした人は、最初から AI オン(自動返信)にする。オフにしたい人は一覧やトークで切り替える
    const en = (await getJSON(env, "enabled", {})) || {};
    let changed = false;
    for (const [pid, v] of Object.entries(log)) {
      if (Date.now() - v.at < 15 * 60e3 && !(pid in en)) { en[pid] = true; changed = true; }
    }
    if (changed) await putJSON(env, "enabled", en);
  }
  await putIfChanged(env, "known_chats", [...known].slice(-2000), knownBefore);

  // 1週間以内のマッチで、まだ自分から送っていない人
  const week = Date.now() - 7 * 86400 * 1000;
  for (const [pid, v] of Object.entries(log)) if (v.at < week) delete log[pid];
  const readyBefore = (await getJSON(env, "first_ready", [])) || [];
  const ready = new Set(readyBefore);
  let work = 0;
  const enabledNow = (await getJSON(env, "enabled", {})) || {};
  const knownLast = (await getJSON(env, "known_last", {})) || {};
  for (const c of chats) {
    const v = log[c.id];
    if (!v || v.sent || work >= MAX_FIRST) continue;
    if (!safeToOpen(c, enabledNow, knownLast)) continue; // 相手から届いている人は開かない(既読がつくため)
    work++;
    try {
      const page = await fetchChat(env, c.id);
      if (!page) break;
      const real = page.messages.filter((m) => m.from !== "system");
      if (real.some((m) => m.from === "me")) {
        v.sent = true;
        ready.delete(c.id);
        continue;
      }
      // マッチ直後の1通目を自動で送る(決まった挨拶 + プロフィールに触れた一言)。
      // 挨拶文が設定されていて、プロフィールで AI に手伝ってもらっていると伝えている場合だけ。
      const opener = await env.KV.get("opener_text");
      const told = ((await getJSON(env, "profile_ai", null)) || {}).ok;
      const since = Number((await env.KV.get("opener_since")) || 0);
      if (opener && told && !real.length) { // まだどちらも送っていない、1週間以内のマッチ
        const profile = await fetchProfile(env, c.id);
        const line = await makeOpenerLine(env, c, profile).catch(() => "");
        const parts = line ? [opener, line] : [opener];
        if (await fastSend(env, c.id, parts, { learn: false })) {
          v.sent = true;
          v.auto = true;
          ready.delete(c.id);
          knownLast[c.id] = parts[parts.length - 1];
          await putJSON(env, "known_last", knownLast);
          await bump(env, { opener: 1 });
          const { logAuto } = await import("./autolog.js");
          await logAuto(env, [{ pid: c.id, name: c.name, kind: "opener", parts, prev: "" }]);
          continue;
        }
      }
      if (!(await cachedDrafts(env, c.id, page.messages))) {
        const profile = await fetchProfile(env, c.id);
        await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo });
      }
      ready.add(c.id);
    } catch (e) { /* 次の回にまた試す */ }
  }
  for (const id of [...ready]) if (!log[id] || log[id].sent) ready.delete(id);
  await putIfChanged(env, "match_log", log, logBefore);
  await putIfChanged(env, "first_ready", [...ready], readyBefore);
  return added;
}

// ---------- 成績ページ ----------
// 30日分を1つずつ順番に読むと、空の日の読み込み待ちが積み重なって7秒以上かかっていた(「押しても開かない」の原因)。
// まとめて同時に読み、もう変わらない過去の日は1時間キャッシュする
export async function lastDays(env, n) {
  const today = jst().toISOString().slice(0, 10);
  const days = [...Array(n)].map((_, k) => new Date(jst().getTime() - (n - 1 - k) * 86400 * 1000).toISOString().slice(0, 10));
  const vals = await Promise.all(days.map((d) => env.KV.get(`stats:${d}`, d === today ? undefined : { cacheTtl: 3600 }).catch(() => null)));
  return days.map((d, k) => ({ day: d, ...(vals[k] ? JSON.parse(vals[k]) : {}) }));
}

export const likesOf = (s) => (s.like_search || 0) + (s.like_thanks || 0) + (s.like_foot || 0) + (s.like_cloud || 0);
const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");

// 獲得ファネル(直近30日): いいね → マッチ → 返信 → LINE交換 → アポ。率がいちばん低い段階が改善ポイント
export function acquisition(days, funnel, appos) {
  const d30 = days.slice(-30);
  const sum = (f) => d30.reduce((a, s) => a + f(s), 0);
  const cut = Date.now() - 30 * 86400e3;
  const st = [
    ["❤️ いいね", sum(likesOf)],
    // マッチは日々の記録、返信以降はトークを読んだ記録から数える。記録の取りこぼしで逆転しないよう、多いほうをマッチにする
    ["💞 マッチ", Math.max(sum((s) => s.match || 0), funnel?.d30?.talks || 0)],
    ["💬 返信", funnel?.d30 ? funnel.d30.talked : null],
    ["🟢 LINE交換", funnel?.d30 ? funnel.d30.line : null],
    ["📅 アポ", (appos || []).filter((a) => (a.at || 0) > cut).length],
  ];
  const names = ["マッチ率", "返信率", "LINE交換率", "アポ率"];
  const rates = names.map((n, i) => {
    const a = st[i][1], b = st[i + 1][1];
    return { n, v: a && b !== null && a !== null ? Math.min(100, Math.round((b / a) * 1000) / 10) : null };
  });
  // いちばん落ちている段階(いいね→マッチは桁が違うので、マッチ以降で比べる)
  const low = rates.slice(1).filter((r) => r.v !== null).sort((x, y) => x.v - y.v)[0];
  const hint = {
    返信率: "返信率が低め: 1通目(マッチ直後の挨拶)とプロフィール写真を見直すと上がりやすいです",
    LINE交換率: "LINE交換率が低め: 会話が続いている相手に、早めに日程かLINEの話を出してみましょう",
    アポ率: "アポ率が低め: 付箋で「ここで誘って」と指示すると、AI が誘うタイミングを早めます",
  }[low?.n] || "";
  const box = (label, n) => `<div class="st"><span>${label}</span><b>${n === null ? "—" : Number(n).toLocaleString()}</b></div>`;
  const arr = (r) => `<div class="ar${low && r.n === low.n ? " low" : ""}"><i>↓</i>${r.n} <b>${r.v === null ? "—" : r.v + "%"}</b></div>`;
  return `<div class="card"><h2>🎯 獲得ファネル <span class="s">直近30日</span></h2>
    <p class="s">いいねからアポまでの各段階の通過率です。率が低い段階が、改善ポイント(写真・プロフィール・会話)の目安になります。</p>
    <div class="acq">${st.map((x, i) => box(x[0], x[1]) + (i < rates.length ? arr(rates[i]) : "")).join("")}</div>
    ${hint ? `<p class="s" style="margin-top:8px">💡 ${hint}</p>` : ""}
    ${funnel?.d30 ? "" : '<p class="s">返信・LINE交換は、次の定期チェック(3時間ごと)で集計されます</p>'}</div>`;
}

export async function statsPage(env, url) {
  const [days, funnel0, cloud0, mode0, pai0, opener0, nudges0, line0, area0, appos0] = await Promise.all([lastDays(env, 30), getJSON(env, "funnel", null), getCloud(env),
    env.KV.get("model_mode"), getJSON(env, "profile_ai", null), env.KV.get("opener_text"), getJSON(env, "nudge_texts", null), env.KV.get("line_link"), env.KV.get("appo_area"), getJSON(env, "appo_list", [])]);
  const sum = (arr, f) => arr.reduce((a, s) => a + f(s), 0);
  const d7 = days.slice(-7);
  const t = days[days.length - 1];
  const funnel = funnel0 || null;
  const cloud = cloud0;
  const like7 = sum(d7, likesOf), match7 = sum(d7, (s) => s.match || 0);
  const skip7 = sum(d7, (s) => (s.skip_search || 0) + (s.skip_thanks || 0) + (s.skip_foot || 0) + (s.skip_cloud || 0));
  const max = Math.max(1, ...days.slice(-14).map(likesOf));
  const bars = days.slice(-14).map((s) => {
    const l = likesOf(s), m = s.match || 0;
    return `<div class="b"><div class="col"><i style="height:${(l / max) * 100}%"></i></div><div class="m">${m ? "💞" + m : ""}</div><div class="d">${s.day.slice(8)}</div></div>`;
  }).join("");
  const src = (k) => sum(d7, (s) => s[`like_${k}`] || 0);
  const tip = !like7 ? "まずは探す画面で「❤️ 自動いいね」を試してみましょう"
    : match7 / like7 >= 0.1 ? "マッチ率いい感じです。この条件のまま数を増やすのがおすすめ"
    : skip7 > like7 * 2 ? "飛ばす人が多めです。除外ワードやAIの合格ラインを少しゆるめても良さそう"
    : "いいね返し(💌)は相手から来ているぶんマッチしやすいので、こまめに回すのがおすすめ";
  const g = acquisition(days, funnel, appos0);
  const f = g + (funnel ? `
    <div class="card"><h2>💬 トークの進み具合 <span class="s">${funnel.updated || ""}時点・直近${funnel.total}人</span></h2>
      <div class="fun">
        <div><b>${funnel.total}</b><span>マッチ</span></div><em>›</em>
        <div><b>${funnel.sent}</b><span>自分から送った</span><small>${pct(funnel.sent, funnel.total)}</small></div><em>›</em>
        <div><b>${funnel.replied}</b><span>返信あり</span><small>${pct(funnel.replied, funnel.sent)}</small></div><em>›</em>
        <div><b>${funnel.date_talk}</b><span>日程の話</span><small>${pct(funnel.date_talk, funnel.replied)}</small></div>
      </div></div>` : `<div class="card"><h2>💬 トークの進み具合</h2><p class="s">次の定期チェック(3時間ごと)で集計されます</p></div>`);
  const yen = (u) => Math.round((u / 1e6) * 155).toLocaleString();
  const ym = t.day.slice(0, 7);
  const monthU = sum(days.filter((s) => s.day.startsWith(ym)), (s) => s.cost_u || 0);
  const dayN = Number(t.day.slice(8)) || 1;
  const lastDay = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const mode = mode0 || "balance";
  const tok = esc(url.searchParams.get("t") || "");
  const COLORS = { draft: "#B08D57", auto: "#6d8fb3", nudge: "#c47a8a", opener: "#7fa77a", fit: "#9a86c2", persona: "#d0b26a" };
  const kindU = Object.keys(COST_KINDS).map((k) => [k, sum(days.filter((s) => s.day.startsWith(ym)), (s) => s[`cost_${k}`] || 0)]);
  const totalK = kindU.reduce((a, [, u]) => a + u, 0);
  let acc = 0;
  const stops = kindU.filter(([, u]) => u > 0).map(([k, u]) => {
    const a0 = (acc / totalK) * 360; acc += u; const a1 = (acc / totalK) * 360;
    return `${COLORS[k]} ${a0.toFixed(1)}deg ${a1.toFixed(1)}deg`;
  }).join(",");
  const pie = totalK ? `<div style="display:flex;align-items:center;gap:14px;margin-top:10px">
    <div style="width:96px;height:96px;flex:none;border-radius:50%;background:conic-gradient(${stops})"></div>
    <div style="font-size:12px;line-height:1.7">${kindU.filter(([, u]) => u > 0).sort((a, b) => b[1] - a[1]).map(([k, u]) =>
      `<div><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${COLORS[k]};margin-right:5px"></span>${COST_KINDS[k]} ${Math.round((u / totalK) * 100)}%</div>`).join("")}</div></div>` : "";
  const pai = pai0 || null;
  const opener = opener0 || "";
  const nudges = nudges0 || [];
  const lineLink = line0 || "";
  const appoArea = area0 || env.APPO_AREA || "";
  const autoCard = `<div class="card"><h2>🤖 自動返信の設定 <span class="s">${pai && pai.ok ? "オン" : "オフ"}</span></h2>
    <p style="font-size:13px;margin:0 0 8px">${pai && pai.ok
      ? "AIオンの人に、返信・追いメッセージを自動で送ります。"
      : "東カレのプロフィールに「メッセージの返信はAIに手伝ってもらっています」のような一文(「AI」と「メッセージ」「返信」などを同じ文に)を書くと、AIオンの人に自動で返信するようになります。"}</p>
    <form method="post" action="/assist/profile_check?t=${tok}"><button style="font-size:13px;padding:6px 12px;border-radius:8px;border:1px solid #d9c49b;background:#fff8ea">プロフィールを確認し直す</button></form>
    <p style="font-size:13px;margin:14px 0 4px"><b>マッチ直後に送る1通目</b> <span class="s">空にすると送りません。このあとに相手のプロフィールに触れた一言を AI が添えます</span></p>
    <textarea id="op" rows="2" style="width:100%;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #e0d2b4;border-radius:8px" placeholder="例: マッチ嬉しいです。〇〇と言います。よろしくお願いします！">${esc(opener)}</textarea>
    <p style="font-size:13px;margin:12px 0 4px"><b>追いメッセージ</b> <span class="s">1行に1通。3日返事がないたびに上から順に送ります(最大3回)。空なら AI が考えて1回だけ</span></p>
    <textarea id="nu" rows="3" style="width:100%;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #e0d2b4;border-radius:8px" placeholder="例: 🥺🥺">${esc(nudges.join("\n"))}</textarea>
    <p style="font-size:13px;margin:12px 0 4px"><b>LINE の友だち追加リンク</b> <span class="s">任意。日時とお店が決まって LINE 交換に応じてもらえたら送ります(https://line.me/… の形)。空なら相手に ID か QR を聞きます</span></p>
    <input id="ll" value="${esc(lineLink)}" placeholder="https://line.me/ti/p/..." style="width:100%;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #e0d2b4;border-radius:8px">
    <p style="font-size:13px;margin:12px 0 4px"><b>アポのエリア</b> <span class="s">AI はここに誘います(相手に店や場所を決めさせません)。例: 表参道・渋谷・青山</span></p>
    <input id="aa" value="${esc(appoArea)}" placeholder="例: 表参道・渋谷・青山" style="width:100%;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #e0d2b4;border-radius:8px">
    <button id="sv" style="margin-top:8px;font-size:14px;padding:8px 14px;border:0;border-radius:8px;background:#B08D57;color:#fff">保存</button> <span id="svm" class="s"></span>
    <script>{
      const t = ${JSON.stringify(url.searchParams.get("t") || "")};
      document.getElementById("off").onclick = async (e) => {
        if (e.target.dataset.done === "2") return;
        if (e.target.dataset.ok !== "1") { e.target.dataset.ok = "1"; e.target.textContent = "本当に全員止めますか？(もう一度押す)"; return; }
        if (e.target.dataset.done === "1") { // 元に戻す
          await fetch("/assist/alloff/undo", { method: "POST", headers: { "X-Assist-Token": t } });
          e.target.textContent = "元に戻しました"; e.target.dataset.done = "2"; return;
        }
        await fetch("/assist/alloff", { method: "POST", headers: { "X-Assist-Token": t } });
        e.target.textContent = "全員止めました(押すと元に戻せます)"; e.target.dataset.done = "1";
      };
      document.getElementById("sv").onclick = async () => {
        const m = document.getElementById("svm"); m.textContent = "保存中…";
        try {
          const h = { "Content-Type": "application/json", "X-Assist-Token": t };
          await fetch("/assist/opener", { method: "POST", headers: h, body: JSON.stringify({ text: document.getElementById("op").value }) });
          await fetch("/assist/appo_area", { method: "POST", headers: h, body: JSON.stringify({ area: document.getElementById("aa").value }) });
          await fetch("/assist/line_link", { method: "POST", headers: h, body: JSON.stringify({ link: document.getElementById("ll").value }) });
          await fetch("/assist/nudge_texts", { method: "POST", headers: h, body: JSON.stringify({ texts: document.getElementById("nu").value.split("\n") }) });
          m.textContent = "保存しました";
        } catch (e) { m.textContent = "保存できませんでした"; }
      };
    }</script></div>`;
  const costCard = `<div class="card"><h2>💴 Claude の費用の目安</h2><div class="big">
    <div><b>¥${yen(t.cost_u || 0)}</b><span>今日</span></div><div><b>¥${yen(monthU)}</b><span>今月(${dayN}日分)</span></div><div><b>¥${yen((monthU / dayN) * lastDay)}</b><span>今月の見込み</span></div></div>
    ${pie}
    <table style="margin-top:10px"><tr><td class="s">項目(今月)</td><td class="s">回数</td><td class="s">1回あたり</td><td class="s">合計</td></tr>${Object.entries(COST_KINDS).map(([k, label]) => {
      const u = sum(days.filter((s) => s.day.startsWith(ym)), (s) => s[`cost_${k}`] || 0);
      const n = sum(days.filter((s) => s.day.startsWith(ym)), (s) => s[`n_${k}`] || 0);
      return `<tr><td>${label}</td><td>${n}</td><td>${n ? "¥" + ((u / 1e6) * 155 / n).toFixed(1) : "—"}</td><td>¥${yen(u)}</td></tr>`;
    }).join("")}</table>
    <p class="s" style="margin:8px 0 6px">1ドル155円で計算した目安です。実際の請求は Claude のコンソールの Billing で確認できます。</p>
    <form method="post" action="/assist/model?t=${tok}">${Object.entries(MODES).map(([k, m]) =>
      `<label style="display:block;padding:6px 0;font-size:13px"><input type="radio" name="mode" value="${k}" ${k === mode ? "checked" : ""} onchange="this.form.submit()"> <b>${m.label}</b> <span class="s">${m.note}</span></label>`).join("")}</form></div>`;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>アシスタント</title><style>
:root{--g:#B08D57;--bg:#fffaf1;--line:#efe5d3}
body{margin:0;background:var(--bg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#333}
header{position:sticky;top:0;background:#1d1d1d;color:#e8d8b8;padding:12px 16px;font-weight:bold;display:flex;align-items:center;gap:8px;z-index:2}
header a{color:#e8d8b8;text-decoration:none;font-size:20px}
main{padding:12px 16px 40px;max-width:560px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0 0 12px}
h2{font-size:14px;margin:0 0 10px;color:#6d5631}
.s{font-size:11px;color:#999;font-weight:normal}
.big{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center}
.big b{display:block;font-size:24px;color:#333}.big span{font-size:11px;color:#999}
.tip{background:#fff3dc;border-color:#f0dcb3;font-size:13px}
.chart{display:flex;align-items:flex-end;gap:3px;height:120px}
.b{flex:1;display:flex;flex-direction:column;align-items:center;height:100%}
.col{flex:1;width:100%;display:flex;align-items:flex-end}.col i{display:block;width:100%;background:var(--g);border-radius:3px 3px 0 0;min-height:1px}
.m{font-size:9px;height:12px}.d{font-size:9px;color:#aaa}
.acq{display:flex;flex-direction:column;gap:0}.acq .st{display:flex;align-items:center;justify-content:space-between;background:#faf7f1;border:1px solid var(--line,#efe5d3);border-radius:12px;padding:10px 14px}
.acq .st span{font-size:13px;color:#6d5631}.acq .st b{font-size:24px;font-variant-numeric:tabular-nums}
.acq .ar{display:flex;align-items:center;gap:8px;padding:4px 0 4px 18px;font-size:12px;color:#8a7a60}.acq .ar i{font-style:normal;color:#c9b78f}.acq .ar b{font-size:14px;color:#222}.acq .low b{color:#c0392b}
.fun{display:flex;align-items:center;justify-content:space-between;text-align:center;gap:2px}
.fun div{flex:1}.fun b{display:block;font-size:20px}.fun span{display:block;font-size:10px;color:#888}.fun small{font-size:11px;color:var(--g);font-weight:bold}
.fun em{color:#ccc;font-style:normal}
.nav{flex:1;display:block;text-decoration:none;color:#333;font-weight:bold;font-size:14px;background:#fff8ea;border:1px solid #e8d8b8;border-radius:12px;padding:10px}
.nav small{display:block;font-weight:normal;font-size:11px;color:#888;margin-top:3px}
.sec{font-size:13px;color:#999;margin:18px 4px 8px}
table{width:100%;border-collapse:collapse;font-size:13px}td{padding:5px 0;border-bottom:1px solid var(--line)}td:last-child{text-align:right}
</style></head><body>
<header><a href="https://tokyo-calendar-date.jp/friend/index">‹</a>⚙️ アシスタント</header>
<main>
  <div class="card" style="display:flex;gap:8px">
    <a class="nav" href="/assist/autolog?t=${tok}">🤖 自動返信の記録<small>AIが送ったメッセージと、直してほしい点のコメント</small></a>
    <a class="nav" href="/assist/persona?t=${tok}">🧠 ナレッジ<small>AIが覚えたあなたのこと。直せます</small></a>
  </div>
  <div class="card" style="border-color:#f1c9c4"><h2 style="color:#b0453a">🛑 AIを全員止める</h2>
    <p class="s" style="margin:0 0 8px">自動返信がおかしいときの緊急停止です。全員のAIがオフになります(あとで元に戻せます)。</p>
    <button id="off" type="button" style="font-size:14px;padding:8px 14px;border-radius:8px;border:1px solid #d9928a;background:#fff;color:#b0453a">全員止める</button></div>
  ${autoCard}
  ${costCard}
  <h2 class="sec">📊 成績(いいね・マッチ)</h2>
  <div class="card tip">💡 ${tip}</div>
  <div class="card"><h2>今日</h2><div class="big">
    <div><b>${likesOf(t)}</b><span>いいね</span></div><div><b>${t.match || 0}</b><span>新しいマッチ</span></div><div><b>${t.msg || 0}</b><span>メッセージ付き</span></div></div></div>
  <div class="card"><h2>この7日間</h2><div class="big">
    <div><b>${like7}</b><span>いいね</span></div><div><b>${match7}</b><span>新しいマッチ</span></div><div><b>${pct(match7, like7)}</b><span>マッチ率</span></div></div></div>
  <div class="card"><h2>いいねの数(14日) <span class="s">💞=その日のマッチ</span></h2><div class="chart">${bars}</div></div>
  ${f}
  <div class="card"><h2>どこからいいねした？(7日)</h2><table>
    <tr><td>❤️ 自動いいね(探す)</td><td>${src("search")}</td></tr>
    <tr><td>💌 いいね返し</td><td>${src("thanks")}</td></tr>
    <tr><td>👣 足あと返し</td><td>${src("foot")}</td></tr>
    <tr><td>🌙 クラウド(毎晩)</td><td>${src("cloud")}</td></tr>
    <tr><td>飛ばした人</td><td>${skip7}</td></tr></table></div>
  <div class="card"><h2>🌙 毎晩のクラウド自動いいね</h2>
    <p class="s">${cloud.on ? `オン・毎晩${cloud.hour}時ごろ・${cloud.count}人` : "オフ(探す画面の自動いいねの設定から変えられます)"}<br>${cloud.last ? `前回: ${cloud.last.at} ${cloud.last.result || ""}` : ""}</p></div>
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
