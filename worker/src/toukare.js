// Worker から直接東カレを読み書きする(GitHub Actions を起動しないので数秒で終わる)。
// ログイン状態は GitHub 側の Playwright が保存した Cookie(KV の session_storage)を使い回す。
// ログインが切れていたら null / false を返し、呼び出し側が GitHub Actions に任せる。

const BASE = "https://tokyo-calendar-date.jp";
const DEFAULT_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

// ---------- Cookie ----------
async function loadJar(env) {
  const v = await env.KV.get("session_storage");
  return v ? JSON.parse(v) : null;
}

function cookieHeader(jar) {
  const now = Date.now() / 1000;
  return (jar.cookies || [])
    .filter((c) => (c.domain || "").replace(/^\./, "").endsWith("tokyo-calendar-date.jp") && (!c.expires || c.expires < 0 || c.expires > now))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

function mergeSetCookies(jar, res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  let changed = false;
  for (const sc of list) {
    const [pair] = sc.split(";");
    const i = pair.indexOf("=");
    if (i < 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    const c = (jar.cookies || []).find((x) => x.name === name);
    if (c) {
      if (c.value !== value) { c.value = value; changed = true; }
    } else {
      jar.cookies.push({ name, value, domain: "tokyo-calendar-date.jp", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" });
      changed = true;
    }
  }
  return changed;
}

export async function tk(env, path, opts = {}) {
  const jar = await loadJar(env);
  if (!jar) return null;
  const rawUa = await env.KV.get("session_ua");
  let ua = DEFAULT_UA;
  try { if (rawUa) ua = JSON.parse(rawUa); } catch (e) { ua = rawUa; }
  const headers = Object.assign({ "User-Agent": ua, Cookie: cookieHeader(jar), "Accept-Language": "ja-JP" }, opts.headers || {});
  const res = await fetch(BASE + path, { method: opts.method || "GET", headers, body: opts.body, redirect: "manual" });
  // ログインの合鍵(クッキー)は毎回少しずつ変わる。毎回保存すると無料枠の書き込み回数(1日1000回)をすぐ使い切るので、
  // 変わっていても保存は30分に1回まで(古いものでもログインは保たれる)
  if (mergeSetCookies(jar, res) && Date.now() - (jar.savedAt || 0) > 30 * 60e3) {
    jar.savedAt = Date.now();
    await env.KV.put("session_storage", JSON.stringify(jar)).catch(() => {});
  }
  return res;
}

// ログイン切れだとトップページ(/?rp=...)へ飛ばされる
export const loggedOut = (res) => !res || (res.status >= 300 && res.status < 400) || res.status === 401;

// ---------- 既読をつけないための判定 ----------
// トーク画面を開くと、東カレ側で相手のメッセージが既読になる。
// 裏で開いてよいのは「AIオン(自動返信)の人」「まだメッセージがない新しいマッチ」
// 「一覧の最後のメッセージが、もう本人が見た(または送った)ものと同じ人」だけ。
const normText = (s) => String(s || "").replace(/\s|…|\.\.\./g, "");
export function sameLast(known, listLast) {
  const a = normText(known), b = normText(listLast);
  if (!a || !b) return false;
  const head = b.slice(0, 20);
  return a.startsWith(head) || a.endsWith(head) || a.includes(head);
}
export function safeToOpen(c, enabled, known) {
  if (c.official) return false; // 公式のお知らせは開かない
  if (enabled && enabled[c.id]) return true;
  if (c.unread) return false; // 未読がある人は開かない(開くと既読がつく)
  if (/メッセージ交換を始めましょう/.test(c.last || "")) return true;
  return sameLast((known || {})[c.id], c.last);
}
export const lastText = (messages) => {
  const real = (messages || []).filter((m) => m.from !== "system");
  return real.length ? real[real.length - 1].text : "";
};

// ---------- 読み取り ----------
const strip = (h) => h.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/[ \t]+\n/g, "\n").trim();

// 一覧の1行に未読のしるし(赤い数字のバッジなど)があるか。迷ったら未読扱い(開かない)
export function rowUnread(row) {
  if (/badge|unread|font-weight:\s*bold|<b>|<strong/i.test(row)) return true;
  return /<(p|span|div)[^>]*>\s*\d{1,3}\s*<\/\1>/.test(row);
}

// 東カレデート公式からのお知らせ(実在の相手ではない)。返信も学習もしない
export const OFFICIAL = /東カレ|東京カレンダー|運営|事務局|公式|お知らせ|サポート|カスタマー/;
export const isOfficial = (c) => OFFICIAL.test(c.name || "") || (!c.age && !c.sub && !/メッセージ交換を始めましょう/.test(c.last || ""));

export function parseChatList(html) {
  const rows = {};
  for (const seg of html.split(/<li[\s>]/).slice(1)) {
    const id = (seg.match(/\/friend\/chat\/(\d+)/) || [])[1];
    if (id && !rows[id]) rows[id] = seg.slice(0, seg.indexOf("</li>") + 1 || undefined);
  }
  const icons = {};
  for (const m of html.matchAll(/<a href="\/friend\/chat\/(\d+)"[^>]*style="[^"]*url\('?([^')]+)'?\)/g)) {
    icons[m[1]] = m[2].replace("_300x300", "_100x100");
  }
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<a href="\/friend\/chat\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const [, id, inner] = m;
    if (seen.has(id) || !/<span/.test(inner)) continue;
    seen.add(id);
    const spans = [...inner.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) => strip(x[1]));
    const divs = [...inner.matchAll(/<div[^>]*>([\s\S]*?)<\/div>/g)].map((x) => strip(x[1])).filter(Boolean);
    const nm = (spans[0] || "").match(/^(.+?)\s*(\d+)歳$/);
    out.push({
      id, name: nm ? nm[1] : spans[0] || id, age: nm ? nm[2] : "", sub: spans[1] || "", when: spans[2] || "",
      last: divs[divs.length - 1] || "", icon: icons[id] || "", unread: rowUnread(rows[id] || ""),
    });
    out[out.length - 1].official = isOfficial(out[out.length - 1]);
  }
  return out;
}

export function parseChat(html) {
  const ul = (html.match(/<ul id="messages">([\s\S]*?)<\/ul>/) || [])[1] || "";
  const out = [];
  let date = "";
  for (const m of ul.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/g)) {
    const attrs = m[1];
    const inner = m[2];
    const id = (attrs.match(/id="message_(\d+)"/) || [])[1];
    const style = ((attrs.match(/style="([^"]*)"/) || [])[1] || "").replace(/\s/g, "");
    if (!id) { date = strip(inner) || date; continue; }
    let from = "them";
    if (style.includes("text-align:center")) from = "system";
    else if (style.includes("text-align:right")) from = "me";
    const body = (inner.match(/<div style="word-break[^"]*">([\s\S]*?)<\/div>/) || [])[1];
    let text = body !== undefined ? strip(body) : strip(inner);
    if (!text && /<img/.test(inner)) text = "[画像]";
    const time = (inner.match(/font-size:9px[^>]*>\s*([\d:]+)/) || [])[1] || "";
    out.push({ id, from, text, date, time });
  }
  return out;
}

export async function fetchChatList(env) {
  const res = await tk(env, "/friend/index");
  if (loggedOut(res)) return null;
  const list = parseChatList(await res.text());
  return list.length ? list : null;
}

export async function fetchChat(env, pid) {
  const res = await tk(env, `/friend/chat/${pid}`);
  if (loggedOut(res)) return null;
  const html = await res.text();
  if (!html.includes('id="messages"')) return null;
  const icon = (html.match(/headerBarRight[\s\S]*?url\('?([^')]+)'?\)/) || [])[1] || "";
  return { messages: parseChat(html), html, photo: icon.replace("_100x100", "_300x300") };
}

export async function fetchProfile(env, pid) {
  const res = await tk(env, `/friend/show_friend?id=${pid}`, {
    headers: { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript" },
  });
  if (loggedOut(res)) return "";
  let s = await res.text();
  s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\"/g, '"').replace(/\\\//g, "/").replace(/\\n/g, "\n");
  s = s.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  return strip(s).replace(/\n\s*\n+/g, "\n").slice(0, 3000);
}

// ---------- 送信 ----------
export async function sendMessage(env, pid, text) {
  const page = await fetchChat(env, pid);
  if (!page) return false;
  const html = page.html;
  const csrf = (html.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1] || "";
  const form = (html.match(/<form[^>]*id="new_message_mb4"[\s\S]*?<\/form>/) || [])[0] || "";
  if (!form) return false;
  const fields = new URLSearchParams();
  for (const m of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const name = (m[0].match(/name="([^"]+)"/) || [])[1];
    const value = (m[0].match(/value="([^"]*)"/) || [])[1] || "";
    if (name) fields.set(name, value.replace(/&amp;/g, "&"));
  }
  fields.set("message_mb4[content]", text);
  fields.set("commit", "送信");
  const before = page.messages.filter((m) => m.from === "me").length;
  const res = await tk(env, "/friend/post_message", {
    method: "POST",
    body: fields.toString(),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-Token": csrf,
      Accept: "text/javascript, application/javascript, */*",
      Origin: BASE,
      Referer: `${BASE}/friend/chat/${pid}`,
    },
  });
  if (!res || res.status >= 300) return false;
  // 本当に増えたかを確認
  const after = await fetchChat(env, pid);
  if (!after) return false;
  const mine = after.messages.filter((m) => m.from === "me");
  const norm = (s) => s.replace(/\s/g, "");
  return mine.length > before && norm(mine[mine.length - 1].text) === norm(text);
}
