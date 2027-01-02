// 月額ライセンス(支払いは銀行振込。管理画面の「支払い方法」で note のメンバーシップ+合言葉にも切り替えられる)
// ・販売者(あなた)の Worker: 申し込みページ / 特商法の表記 / 管理画面 / 期限の確認窓口 を持つ
// ・お客さんの Worker: LICENSE_SERVER(販売者の URL)と LICENSE_KEY が設定されていれば、期限を確かめて切れていたら止める
// LICENSE_SERVER が空の Worker は「販売者」として動く(期限チェックなし)。

const H = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
const J = { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" };
const PRICE = 5000;
const PROMO_PRICE = 4000; // 引用リポスト割(#PR を付けて記事を引用リポストした人は初月だけこの値段)
// 次に振り込んでもらう金額: リポスト割の人は、まだ1回も払っていなければ初月の値段
export const priceFor = (lic) => (lic && lic.promo && !(lic.pays || []).length ? PROMO_PRICE : PRICE);
// 引用リポストの URL(X / Twitter の投稿)だけ受け付ける
export const repostUrl = (u) => { u = String(u || "").trim().slice(0, 200); return /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+/.test(u) ? u.split("?")[0] : ""; };

const getJSON = async (env, key, def) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
const putJSON = (env, key, v) => env.KV.put(key, JSON.stringify(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const jstDate = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const addMonth = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m, 1)); // 翌月1日
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};
const daysLeft = (until) => Math.floor((Date.parse(until + "T23:59:59+09:00") - Date.now()) / 86400e3);
const newKey = () => {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(12));
  const s = [...r].map((b) => a[b % a.length]).join("");
  return `TK-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
};

// ===================== お客さん側: 期限の確認 =====================
// 6時間ごとに販売者へ問い合わせ、結果を KV に覚える。通信できないときは前回の結果を使う(一時的な障害で止めない)
export async function licenseState(env) {
  if (!env.LICENSE_SERVER) return { ok: true, owner: true };
  if (!env.LICENSE_KEY) return { ok: false, reason: "nokey" };
  const cache = await getJSON(env, "lic_cache", null);
  if (cache && Date.now() - cache.at < 6 * 3600e3 && cache.key === env.LICENSE_KEY) return cache;
  try {
    // このツール(Worker)ごとの番号。1つのキーを複数人で使い回せないようにする
    const tok = (await env.KV.get("assist_token")) || "";
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok + ":inst"));
    const inst = [...new Uint8Array(h)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
    const r = await fetch(`${env.LICENSE_SERVER}/lic/check?key=${encodeURIComponent(env.LICENSE_KEY)}&inst=${inst}&acct=${encodeURIComponent(env.TOUKARE_ID || "")}`, { signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    const v = { ok: !!d.ok, until: d.until || "", days: d.days ?? -1, reason: d.ok ? "" : d.reason || "expired", apply: d.apply || "", mode: d.mode || "note", join: d.join || "", article: d.article || "", bank: d.bank || "", price: d.price || 0, trial: !!d.trial, at: Date.now(), key: env.LICENSE_KEY };
    await putJSON(env, "lic_cache", v);
    return v;
  } catch (e) {
    return cache || { ok: true, offline: true };
  }
}

// お知らせ+合言葉の入力欄(note のメンバーシップで続ける人向け)。expired=true なら期限切れ表示
function noticeScript(st, expired) {
  if (st.mode === "bank") return bankNotice(st, expired);
  let msg;
  if (st.reason === "nokey") msg = "ライセンスキーが設定されていません。CONFIG に LICENSE_KEY を足して、セットアップをもう一度実行してください。";
  else if (st.reason === "trialused") msg = "この東カレのアカウントは、もうお試しを使っています。続けるには note のメンバーシップに入り、限定記事の「今月の合言葉」を入れてください。";
  else if (st.reason === "other") msg = "このライセンスキーは別の環境で使われています。1つのキーは1人(1つの環境)でのみ使えます。入れ直した場合は販売者にご連絡ください。";
  else if (expired && st.trial) msg = "3日間の無料お試しが終わりました。続けて使うには、note のメンバーシップ(月額5,000円)に入り、メンバー限定記事の「今月の合言葉」を下の欄に入れてください。入れるとすぐ再開します。";
  else if (expired) msg = `ご利用期限(${st.until || "—"})が切れました。メンバー限定記事の「今月の合言葉」を下の欄に入れると、すぐ再開します。`;
  else if (st.trial) msg = `無料お試しは ${st.days <= 0 ? "今日まで" : `あと${st.days}日`}です。続けて使うには、note のメンバーシップに入って「今月の合言葉」を入れてください。`;
  else msg = `ご利用期限は ${st.until}(${st.days <= 0 ? "今日" : `あと${st.days}日`})です。メンバー限定記事の「今月の合言葉」を入れると1か月延びます。`;
  const canRenew = !["nokey", "other"].includes(st.reason);
  const btn = "display:inline-block;margin:8px 8px 0 0;padding:7px 14px;border-radius:16px;text-decoration:none;font-weight:bold;font-size:14px";
  const link = (st.join ? `<br><a href="${esc(st.join)}" target="_blank" style="${btn};background:#B08D57;color:#fff">メンバーシップに入る(月額5,000円)</a>` : "")
    + (st.article ? `<a href="${esc(st.article)}" target="_blank" style="${btn};border:1px solid #B08D57;color:#e8c88e">紹介記事を読む</a>` : "");
  const html = `<b>東カレアシスタント</b><br>${esc(msg)}${link}` + (canRenew
    ? `<div style="display:flex;gap:6px;margin-top:8px"><input placeholder="今月の合言葉" style="flex:1;min-width:0;font-size:16px;padding:6px 8px;border-radius:8px;border:1px solid #B08D57;background:#fff;color:#222"><button data-go style="border:0;border-radius:16px;background:#B08D57;color:#fff;padding:6px 14px;font-size:14px">更新</button></div><div data-r style="font-size:12px;margin-top:4px"></div>` : "");
  return `(() => {
  ${expired ? "" : 'try { if (sessionStorage.getItem("ta_lic_seen")) return; sessionStorage.setItem("ta_lic_seen", "1"); } catch (e) {}'}
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:12px;right:12px;${expired ? "bottom:16px" : "top:12px"};z-index:9999;background:#1d1a16;color:#f3e6cc;border:1px solid #B08D57;border-radius:14px;padding:12px 36px 12px 14px;font:14px/1.6 -apple-system,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.4)";
  d.innerHTML = ${JSON.stringify(html)} + '<button data-x style="position:absolute;right:8px;top:6px;background:none;border:0;color:#999;font-size:20px">×</button>';
  d.querySelector("[data-x]").onclick = () => d.remove();
  const go = d.querySelector("[data-go]");
  if (go) go.onclick = async () => {
    const r = d.querySelector("[data-r]"), pass = d.querySelector("input").value.trim();
    if (!pass) return;
    r.textContent = "確認しています…";
    try {
      const res = await fetch("__WORKER__/assist/renew", { method: "POST", headers: { "Content-Type": "application/json", "X-Assist-Token": "__TOKEN__" }, body: JSON.stringify({ pass }) });
      const j = await res.json();
      if (j.ok) { r.textContent = "更新しました(期限 " + j.until + ")。画面を読み込み直します"; setTimeout(() => location.reload(), 1500); }
      else r.textContent = j.message || "合言葉が違うようです";
    } catch (e) { r.textContent = "通信できませんでした。もう一度どうぞ"; }
  };
  document.body.appendChild(d);
})();\n`;
}

// 振込で続ける人向け: 振込先と「振り込みました」ボタン(押すと販売者にメールが届く)
function bankNotice(st, expired) {
  const yen = Number(st.price || PRICE).toLocaleString() + (st.price && st.price < PRICE ? "円(初月・リポスト割)" : "円");
  let msg;
  if (st.reason === "nokey") msg = "ライセンスキーが設定されていません。CONFIG に LICENSE_KEY を足して、セットアップをもう一度実行してください。";
  else if (st.reason === "other") msg = "このライセンスキーは別の環境で使われています。1つのキーは1人(1つの環境)でのみ使えます。入れ直した場合は販売者にご連絡ください。";
  else if (st.reason === "trialused") msg = `この東カレのアカウントは、もうお試しを使っています。続けるには、${yen}を下の口座にお振込みください。`;
  else if (expired && st.trial) msg = `無料お試しが終わりました。続けて使うには、${yen}を下の口座にお振込みください。入金を確認でき次第、すぐ再開します。`;
  else if (expired) msg = `ご利用期限(${st.until || "—"})が切れました。続けて使うには、${yen}を下の口座にお振込みください。入金を確認でき次第、すぐ再開します。`;
  else if (st.trial) msg = `無料お試しは ${st.days <= 0 ? "今日まで" : `あと${st.days}日`}です。続けて使うには、${yen}を下の口座にお振込みください。`;
  else msg = `ご利用期限は ${st.until}(${st.days <= 0 ? "今日" : `あと${st.days}日`})です。続ける場合は、期限までに${yen}をお振込みください。`;
  const canPay = !["nokey", "other"].includes(st.reason);
  const bank = canPay ? `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:#2a241c">振込先: ${esc(st.bank || "(準備中です。販売者にお問い合わせください)")}<br><span style="font-size:12px;color:#c9b894">名義はお申し込みのときのカタカナでお願いします。振込手数料はご負担ください。</span></div>
<button data-paid style="margin-top:8px;border:0;border-radius:16px;background:#B08D57;color:#fff;padding:7px 14px;font-size:14px;font-weight:bold">振り込みました</button><div data-r style="font-size:12px;margin-top:4px"></div>` : "";
  const html = `<b>東カレアシスタント</b><br>${esc(msg)}${bank}`;
  return `(() => {
  ${expired ? "" : 'try { if (sessionStorage.getItem("ta_lic_seen")) return; sessionStorage.setItem("ta_lic_seen", "1"); } catch (e) {}'}
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:12px;right:12px;${expired ? "bottom:16px" : "top:12px"};z-index:9999;background:#1d1a16;color:#f3e6cc;border:1px solid #B08D57;border-radius:14px;padding:12px 36px 12px 14px;font:14px/1.6 -apple-system,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.4)";
  d.innerHTML = ${JSON.stringify(html)} + '<button data-x style="position:absolute;right:4px;top:2px;background:none;border:0;color:#999;font-size:22px;min-width:44px;min-height:44px">×</button>';
  d.querySelector("[data-x]").onclick = () => d.remove();
  const go = d.querySelector("[data-paid]");
  if (go) go.onclick = async () => {
    const r = d.querySelector("[data-r]");
    if (go.disabled) return;
    go.disabled = true; r.textContent = "送っています…";
    try {
      const res = await fetch("__WORKER__/assist/paid", { method: "POST", headers: { "Content-Type": "application/json", "X-Assist-Token": "__TOKEN__" }, body: "{}" });
      const j = await res.json();
      r.textContent = j.ok ? "販売者に連絡しました。入金を確認でき次第、期限を延ばします(確認のメールが届きます)" : (j.message || "送れませんでした。もう一度どうぞ");
      if (!j.ok) go.disabled = false;
    } catch (e) { r.textContent = "通信できませんでした。もう一度どうぞ"; go.disabled = false; }
  };
  document.body.appendChild(d);
})();\n`;
}

// 期限切れのとき、本体の代わりに配る小さなスクリプト(東カレの画面上にお知らせだけ出す)
export function expiredScript(st) {
  return noticeScript(st, true);
}

// 期限が近いとき、本体の頭に付けるお知らせ
export function soonBanner(st) {
  if (!st.until || st.owner || st.days > 3) return "";
  return noticeScript(st, false);
}

// お客さん側: 「振り込みました」を販売者に伝える
export async function paidNotice(env) {
  if (!env.LICENSE_SERVER || !env.LICENSE_KEY) return { ok: false, message: "ライセンスキーが設定されていません" };
  try {
    const r = await fetch(`${env.LICENSE_SERVER}/lic/paid`, { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: env.LICENSE_KEY }) });
    return await r.json();
  } catch (e) {
    return { ok: false, message: "通信できませんでした。もう一度どうぞ" };
  }
}

// お客さん側: 合言葉で1か月延ばす(販売者に問い合わせる)
export async function renewLicense(env, pass) {
  if (!env.LICENSE_SERVER || !env.LICENSE_KEY) return { ok: false, message: "ライセンスキーが設定されていません" };
  const tok = (await env.KV.get("assist_token")) || "";
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok + ":inst"));
  const inst = [...new Uint8Array(h)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const r = await fetch(`${env.LICENSE_SERVER}/lic/renew`, { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: env.LICENSE_KEY, inst, pass }) });
    const d = await r.json();
    if (d.ok) await env.KV.delete("lic_cache");
    return d;
  } catch (e) {
    return { ok: false, message: "通信できませんでした。もう一度どうぞ" };
  }
}

// ===================== 販売者側 =====================
export async function licApi(req, env, url) {
  if (env.LICENSE_SERVER) return new Response("not found", { status: 404 });
  const p = url.pathname;
  if (p === "/lic/check") return check(env, url);
  if (p === "/lic/renew" && req.method === "POST") return renew(req, env);
  if (p === "/lic/paid" && req.method === "POST") return paid(req, env);
  if (p === "/lic/notify" && req.method === "POST") return notify(req, env);
  if (p === "/lic/mailoff" || p === "/lic/mailon") return mailOff(env, url, p === "/lic/mailoff");
  if (p === "/lic/apply") return req.method === "POST" ? applySubmit(req, env, url) : applyPage(env, url);
  if (p === "/lic/law") return lawPage(env);
  if (p === "/lic/ask" && req.method === "POST") return ask(req, env); // マニュアルの中の「💬 質問する」(AI が答える)
  if (p === "/lic/ask/send" && req.method === "POST") return askSend(req, env); // AI で解決しないとき、販売者に質問を送る
  if (p === "/lic/manual") return manualPage(); // 導入マニュアル(誰でも見られる。キーがなければツールは動かない)
  if (p.startsWith("/lic/admin")) {
    const real = await env.KV.get("assist_token");
    if (!real || url.searchParams.get("t") !== real) return new Response("unauthorized", { status: 401 });
    if (req.method === "POST") return adminPost(req, env, url);
    return adminPage(env, url);
  }
  return new Response("not found", { status: 404 });
}

// メールの「このお知らせメールを止める」/「再開する」(署名つきリンクだけ受け付ける)
async function mailOff(env, url, off) {
  const k = String(url.searchParams.get("k") || "");
  const { mailSig, offLink } = await import("./mailtext.js");
  const page = (msg) => new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>東カレアシスタント</title><body style="font-family:-apple-system,sans-serif;max-width:460px;margin:40px auto;padding:0 16px;color:#333;line-height:1.7">${msg}</body>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  if (!k || url.searchParams.get("s") !== (await mailSig(env, k))) return page("<p>リンクが正しくありません。メールのリンクをそのまま開いてください。</p>");
  if (k === "self") { if (off) await env.KV.put("mail_off_self", "1"); else await env.KV.delete("mail_off_self"); }
  else {
    const all = (await getJSON(env, "licenses", {})) || {};
    if (!all[k]) return page("<p>このお知らせはもう止まっています。</p>");
    all[k].mailOff = off;
    await env.KV.put("licenses", JSON.stringify(all));
  }
  const again = (await offLink(env, k)).replace("/lic/mailoff", off ? "/lic/mailon" : "/lic/mailoff");
  return page(off ? `<p><b>お知らせメールを止めました。</b><br>アポのお知らせ・週1の成績メールは、もう届きません。ツールはこれまでどおり使えます。</p><p><a href="${again}">やっぱり受け取る</a></p>`
    : `<p><b>お知らせメールを再開しました。</b></p><p><a href="${again}">止める</a></p>`);
}

// お客さんの Worker から「アポのお知らせ/週1の成績をメールして」。宛先はライセンスに登録されたメールアドレス
async function notify(req, env) {
  const b = await req.json().catch(() => ({}));
  const key = String(b.key || "").trim().toUpperCase();
  const lic = (await getJSON(env, "licenses", {}))[key];
  const no = (reason) => new Response(JSON.stringify({ ok: false, reason }), { headers: J });
  if (!lic || lic.stopped) return no("unknown");
  if (!lic.email || !/@/.test(lic.email)) return no("noemail");
  if (lic.until && lic.until < jstDate()) return no("expired");
  if (lic.mailOff) return no("off"); // お客さんが「このお知らせメールを止める」を押した
  if (!["appo", "weekly"].includes(b.kind)) return no("kind");
  // 1つのキーで1日20通まで(壊れたときに送りすぎない)
  const day = `notify_n:${key}:${jstDate()}`;
  const n = Number((await env.KV.get(day)) || 0);
  if (n >= 20) return no("limit");
  await env.KV.put(day, String(n + 1), { expirationTtl: 2 * 86400 });
  const { appoMail, weeklyMail, queueMail } = await import("./mailtext.js");
  const d = b.data || {};
  const m = b.kind === "appo" ? appoMail(d) : weeklyMail(d);
  const { appoHtml, offLink } = await import("./mailtext.js");
  const off = await offLink(env, key);
  const html = b.kind === "appo" ? appoHtml({ ...d, log: (d.log || []).slice(-40) }, off).slice(0, 60000) : "";
  await queueMail(env, { to: lic.email, subject: m.subject.slice(0, 120), body: m.body.slice(0, 4000) + (off ? `\n\nこのお知らせメールを止める: ${off}` : ""), html,
    photo: /^https:\/\//.test(d.photo || "") ? d.photo : "", kind: b.kind });
  return new Response(JSON.stringify({ ok: true }), { headers: J });
}

async function check(env, url) {
  const key = (url.searchParams.get("key") || "").trim().toUpperCase();
  const lic = (await getJSON(env, "licenses", {}))[key];
  const apply = `${url.origin}/lic/apply`;
  if (!lic) return new Response(JSON.stringify({ ok: false, reason: "unknown", apply }), { headers: J });
  if (lic.stopped) return new Response(JSON.stringify({ ok: false, reason: "stopped", until: lic.until, apply }), { headers: J });
  // 1つのキーは1つの環境だけ: 最初に使った環境に紐づける(管理画面で解除できる)
  const inst = (url.searchParams.get("inst") || "").slice(0, 32);
  if (inst && lic.inst && lic.inst !== inst) {
    const all = await getJSON(env, "licenses", {});
    if (all[key]) { all[key].other = jstDate(); await putJSON(env, "licenses", all); }
    return new Response(JSON.stringify({ ok: false, reason: "other", until: lic.until, apply }), { headers: J });
  }
  // お試しは東カレのアカウントごとに1回(メールを変えて申し込み直しても、同じ東カレのアカウントなら使えない)
  const acct = (url.searchParams.get("acct") || "").slice(0, 64);
  if (lic.trial && acct) {
    const used = (await getJSON(env, "trial_accts", {})) || {};
    if (used[acct] && used[acct] !== key) return new Response(JSON.stringify({ ok: false, reason: "trialused", until: lic.until, apply, price: priceFor(lic), ...modeOf(await settings(env)) }), { headers: J });
    if (!used[acct]) { used[acct] = key; await putJSON(env, "trial_accts", used); }
  }
  // お試しの3日間は、キーを出した日ではなく「ツールが実際に動き始めた日」から数える(導入に手間取っても試す時間が減らない)
  if (lic.trial && !lic.started && inst) {
    const allT = await getJSON(env, "licenses", {});
    const st0 = await settings(env);
    if (allT[key]) {
      allT[key].started = jstDate();
      allT[key].until = addDays(jstDate(), Math.max(1, trialDays(st0)) - 1);
      await putJSON(env, "licenses", allT);
      lic.until = allT[key].until;
    }
  }
  const days = daysLeft(lic.until);
  const all = await getJSON(env, "licenses", {});
  if (all[key] && (all[key].seen !== jstDate() || (inst && !all[key].inst))) {
    all[key].seen = jstDate();
    if (inst && !all[key].inst) all[key].inst = inst;
    await putJSON(env, "licenses", all);
  }
  const st = await settings(env);
  return new Response(JSON.stringify({ ok: days >= 0, until: lic.until, days, reason: days >= 0 ? "" : "expired", apply, trial: !!lic.trial, price: priceFor(lic), ...modeOf(st) }), { headers: J });
}

// 振込で続ける人が「振り込みました」を押した → 販売者にメール(1つのキーにつき1日3回まで)
async function paid(req, env) {
  let b = {};
  try { b = await req.json(); } catch {}
  const key = String(b.key || "").trim().toUpperCase();
  const lic = (await getJSON(env, "licenses", {}))[key];
  if (!lic) return new Response(JSON.stringify({ ok: false, message: "ライセンスキーが見つかりません。販売者にお問い合わせください" }), { headers: J });
  const k = `paid:${jstDate()}:${key}`, n = +(await env.KV.get(k)) || 0;
  if (n >= 3) return new Response(JSON.stringify({ ok: true }), { headers: J });
  await env.KV.put(k, String(n + 1), { expirationTtl: 172800 });
  const { queueMail } = await import("./mailtext.js");
  await queueMail(env, { to: "self", kind: "paid", subject: `💴 振込の連絡: ${String(lic.name || "").slice(0, 30)}さん(名義 ${String(lic.kana || "").slice(0, 30)})`,
    body: `お客さんが「振り込みました」を押しました。\n\nお名前: ${lic.name || ""}\n振込名義: ${lic.kana || "(未登録)"}\nメール: ${lic.email || ""}\nキー: ${key}\n今の期限: ${lic.until}${lic.trial ? "(お試し)" : ""}\n今回の金額: ${priceFor(lic).toLocaleString()}円${lic.promo && !(lic.pays || []).length ? `(初月・リポスト割: ${lic.promo.url})` : ""}\n\n入金を確認できたら、管理画面でこの人の「入金確認 ＋1か月」を押してください。押すと、お客さんに確認のメールが自動で届きます。` });
  return new Response(JSON.stringify({ ok: true }), { headers: J });
}

// note のメンバーシップで続ける人: 今月の合言葉を入れると、そのキーを1か月延ばす(同じ合言葉では1回だけ)
async function renew(req, env) {
  const b = await req.json().catch(() => ({}));
  const key = String(b.key || "").trim().toUpperCase();
  const st = await settings(env);
  const all = await getJSON(env, "licenses", {});
  const lic = all[key];
  const out = (o) => new Response(JSON.stringify(o), { headers: J });
  if (!lic) return out({ ok: false, message: "ライセンスキーが見つかりません" });
  if (lic.inst && b.inst && lic.inst !== b.inst) return out({ ok: false, message: "このキーは別の環境で使われています" });
  if (!st.pass || norm(b.pass) !== norm(st.pass)) return out({ ok: false, message: "合言葉が違うようです(メンバーシップ限定記事の最新のものを入れてください)" });
  if (lic.renewedFor === norm(st.pass)) return out({ ok: true, until: lic.until, message: "今月の分はもう更新済みです" });
  const today = jstDate();
  lic.until = addMonth(lic.until >= today ? lic.until : today);
  lic.renewedFor = norm(st.pass);
  lic.trial = false;
  lic.stopped = false;
  (lic.pays = lic.pays || []).push(today);
  await putJSON(env, "licenses", all);
  return out({ ok: true, until: lic.until });
}

const SETTINGS_FIELDS = [
  ["pay", "支払い方法", "bank"],
  ["seller", "販売者名(屋号でも可)", "例: 山田太郎"],
  ["bank", "振込先", "例: ○○銀行 渋谷支店 普通 1234567 ヤマダタロウ"],
  ["email", "連絡先メール", "例: support@example.com"],
  ["address", "所在地", "空欄なら「請求があれば遅滞なく開示します」と表示"],
  ["phone", "電話番号", "空欄なら「請求があれば遅滞なく開示します」と表示"],
  ["trialDays", "無料お試しの日数(0でお試しなし)", "3"],
  ["join", "note のメンバーシップのURL", "例: https://note.com/xxxx/membership"],
  ["article", "紹介記事のURL(期限切れのお知らせに「紹介記事を読む」で出る)", "例: https://note.com/xxxx/n/xxxx"],
  ["pass", "今月の合言葉(メンバーシップ限定記事にも同じものを書く)", "例: SAKURA-12"],
  ["passes", "1年分の合言葉(月:合言葉 をカンマ区切り。その月のものが自動で今月の合言葉になる)", "例: 2027-01:SAKURA, 2027-02:UME"],
];
// 支払い方法: 初期値は銀行振込。「note」にすると note のメンバーシップ+合言葉(URL が未設定なら販売者の note)
const DEFAULT_JOIN = "https://note.com/senobi_lab/membership";
const DEFAULT_ARTICLE = "https://note.com/senobi_lab"; // 紹介記事を公開したら、管理画面の「紹介記事のURL」に入れる
// 合言葉は1年分まとめて入れておける(「2027-01:SAKURA, 2027-02:UME, …」)。その月のものが「今月の合言葉」になる
export function monthPass(passes, ym) {
  for (const part of String(passes || "").split(/[,\n、]+/)) {
    const m = part.trim().match(/^(\d{4})-(\d{1,2})\s*[:：=]\s*(\S+)$/);
    if (m && `${m[1]}-${m[2].padStart(2, "0")}` === ym) return m[3];
  }
  return "";
}
const settings = async (env) => {
  const s = (await getJSON(env, "lic_settings", {})) || {};
  s.pay = s.pay === "note" ? "note" : "bank";
  if (s.pay === "bank") s.join = ""; // 振込のときは note の流れを使わない(申し込み・延長・お知らせが振込用になる)
  else if (!s.join) s.join = DEFAULT_JOIN;
  const mp = monthPass(s.passes, jstDate().slice(0, 7));
  if (mp) s.pass = mp;
  return s;
};
const trialDays = (s) => {
  const n = parseInt(s.trialDays ?? "3", 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 3;
};
const modeOf = (s) => s.pay === "note" ? { mode: "note", join: s.join, article: s.article || DEFAULT_ARTICLE } : { mode: "bank", bank: s.bank || "" };
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
const norm = (x) => String(x || "").toLowerCase().replace(/[\s　・.]/g, "");

const STYLE = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{--g:#B08D57;--bg:#fffaf1;--line:#efe5d3}*{box-sizing:border-box}
body{margin:0;background:var(--bg);font:15px/1.7 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#222}
header{background:#1d1a16;color:#f3e6cc;padding:14px 16px;font-weight:bold;font-size:17px}
main{padding:14px 16px 48px;max-width:640px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;margin:0 0 12px}
h2{font-size:16px;margin:0 0 8px;color:#6d5631}
label{display:block;font-size:13px;color:#666;margin-top:10px}
input,textarea{width:100%;font-size:16px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:#fff;font-family:inherit}
button,.btn{display:inline-block;border:0;background:var(--g);color:#fff;border-radius:20px;padding:9px 16px;font-size:14px;font-weight:bold;margin-top:10px;text-decoration:none;cursor:pointer}
button.sub{background:#fff;color:var(--g);border:1px solid var(--g)}button.red{background:#fff;color:#c0392b;border:1px solid #c0392b}
.s{font-size:12px;color:#888}table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.row{display:flex;gap:6px;flex-wrap:wrap}.k{font-family:ui-monospace,Menlo,monospace;font-size:13px;word-break:break-all}
.ok{color:#2e7d32}.ng{color:#c0392b}.big{font-size:22px;font-weight:bold}
</style>`;

async function applyPage(env, url) {
  const s = await settings(env);
  if (s.join) return applyPageNote(s);
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み｜東カレアシスタント</title>${STYLE}</head><body>
<header>東カレアシスタント お申し込み</header><main>
<div class="card"><h2>料金</h2><div class="big">月額 ${PRICE.toLocaleString()}円(税込)</div><div class="s">${trialDays(s) ? `申し込むとすぐ <b>${trialDays(s)}日間無料</b>で試せます(キーがこの画面に出ます)。続ける場合はお振込みで、残りの日数に1か月が足されます。` : "お振込みを確認した日から1か月ご利用いただけます。"}</div></div>
<div class="card"><h2>1. 申し込む</h2>
<form method="post"><label>お名前</label><input name="name" required maxlength="40">
<label>メールアドレス(ライセンスキーをお送りします)</label><input name="email" type="email" required maxlength="80">
<label>振込名義(カタカナ)</label><input name="kana" required maxlength="40" placeholder="例: ヤマダ タロウ">
<label>🔁 引用リポストのURL(任意・入れると初月 ${PROMO_PRICE.toLocaleString()}円)</label><input name="repost" type="url" maxlength="200" placeholder="https://x.com/あなたのID/status/…">
<div class="s">紹介記事を、文中に <b>#PR</b> を入れて X で引用リポストし、その投稿のURLを貼ってください(割引と引き換えの投稿は広告にあたるため、#PR が必要です)。確認できない場合は通常の料金になります。</div>
<button>申し込む</button></form></div>
<div class="card"><h2>2. 振り込む${trialDays(s) ? "(続ける場合)" : ""}</h2><p>${s.bank ? esc(s.bank) : "(振込先は準備中です)"}</p><div class="s">毎月の継続は、ネットバンクの「定額自動振込」が便利です。振込手数料はご負担ください。</div></div>
<div class="card"><h2>3. キーを入れる</h2><p>${trialDays(s) ? "申し込み直後に表示されるキー(お試し)を" : "入金確認後にメールでお送りするキーを"}、<a href="/lic/manual">導入マニュアル</a>の「CONFIG」に <b>LICENSE_KEY=キー</b> の1行で足してください。お振込み後も同じキーのまま使えます。</p></div>
<p class="s"><a href="/lic/law">特定商取引法に基づく表記</a></p></main></body></html>`;
  return new Response(html, { headers: H });
}

function applyPageNote(s) {
  const days = trialDays(s);
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み｜東カレアシスタント</title>${STYLE}</head><body>
<header>東カレアシスタント お申し込み</header><main>
<div class="card"><h2>料金</h2><div class="big">月額 ${PRICE.toLocaleString()}円</div><div class="s">note のメンバーシップでお支払いいただきます。${days ? `まず <b>${days}日間無料</b>で試すこともできます。` : ""}</div></div>
<div class="card"><h2>1. note のメンバーシップに入る</h2><a class="btn" href="${esc(s.join)}">メンバーシップのページへ</a><div class="s">入ると、限定記事で「今月の合言葉」が見られます。${days ? "お試しだけなら、ここは飛ばしてOKです。" : ""}</div></div>
<div class="card"><h2>2. キーを受け取る</h2>
<form method="post"><label>お名前(ニックネーム可)</label><input name="name" required maxlength="40">
<label>メールアドレス</label><input name="email" type="email" required maxlength="80">
<label>今月の合言葉${days ? `(空欄なら${days}日間のお試し)` : ""}</label><input name="pass" maxlength="40" autocomplete="off">
<button>キーを受け取る</button></form></div>
<div class="card"><h2>3. キーを入れる</h2><p>表示されたキーを、<a href="/lic/manual">導入マニュアル</a>のステップ1の欄に貼ってください。翌月からは、東カレの画面に出る入力欄に「今月の合言葉」を入れるだけで延長されます。</p></div>
<p class="s"><a href="/lic/law">特定商取引法に基づく表記</a></p></main></body></html>`;
  return new Response(html, { headers: H });
}

async function applySubmit(req, env, url) {
  const f = await req.formData();
  const a = { name: String(f.get("name") || "").slice(0, 40), email: String(f.get("email") || "").slice(0, 80), kana: String(f.get("kana") || "").slice(0, 40), at: jstDate() };
  const rp = repostUrl(f.get("repost"));
  if (rp) a.promo = { type: "repost", url: rp, at: a.at };
  if (!a.name || !a.email) return Response.redirect(`${url.origin}/lic/apply`, 303);
  const s = await settings(env);
  const days = trialDays(s);
  const all = await getJSON(env, "licenses", {});
  if (s.join) {
    // note のメンバーシップ: 合言葉が合えば1か月分のキー、空欄ならお試し
    const pass = String(f.get("pass") || "");
    const already = Object.entries(all).find(([, l]) => norm(l.email) === norm(a.email));
    const show = (title, k, note) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>キーを発行しました</title>${STYLE}</head><body><header>キーを発行しました</header><main>
<div class="card" style="border-color:#B08D57"><h2>${title}</h2><p class="big k" style="font-size:20px">${esc(k)}</p><p>導入マニュアルの「CONFIG」に、次の1行を足してください。</p>
<pre style="background:#1d1a16;color:#f3e6cc;border-radius:10px;padding:10px;overflow-x:auto">LICENSE_KEY=${esc(k)}</pre><p class="s">この画面は保存(スクリーンショット)しておいてください。${note || ""}</p><a class="btn" href="/lic/manual">導入マニュアルを開く</a></div></main></body></html>`, { headers: H });
    const fail = (m) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お申し込み</title>${STYLE}</head><body><header>お申し込み</header><main><div class="card"><p>${m}</p><a class="btn" href="/lic/apply">戻る</a></div></main></body></html>`, { headers: H });
    if (already) return fail(`このメールアドレスには、もうキーを発行しています。延長は東カレの画面に出る入力欄に「今月の合言葉」を入れてください。キーをなくした場合は ${esc(s.email || "販売者")} までご連絡ください。`);
    const today = jstDate();
    const k = newKey();
    if (pass && s.pass && norm(pass) === norm(s.pass)) {
      all[k] = { name: a.name, email: a.email, kana: "", until: addMonth(today), since: today, pays: [today], memo: "note", renewedFor: norm(s.pass) };
      await putJSON(env, "licenses", all);
      return show(`ライセンスキー(${esc(all[k].until)}まで)`, k, "翌月からは、東カレの画面の入力欄に新しい合言葉を入れると延長されます。");
    }
    if (pass) return fail("合言葉が違うようです。メンバーシップ限定記事の最新の合言葉を入れてください。");
    const trials = await getJSON(env, "lic_trials", []);
    if (!days || trials.some((t) => norm(t.email) === norm(a.email))) return fail("お試しは1回までです。メンバーシップに入って、今月の合言葉を入れてください。");
    all[k] = { name: a.name, email: a.email, kana: "", until: addDays(today, days - 1), since: today, pays: [], memo: "note", trial: true };
    await putJSON(env, "licenses", all);
    trials.push({ email: a.email, kana: "", at: today });
    await putJSON(env, "lic_trials", trials.slice(-2000));
    return show(`お試しのライセンスキー(導入して動き始めた日から${days}日間)`, k, "続ける場合は note のメンバーシップに入り、東カレの画面の入力欄に「今月の合言葉」を入れてください。");
  }
  const trials = await getJSON(env, "lic_trials", []);
  // お試しは1人1回: 同じメール・同じ振込名義では出さない
  const used = trials.some((t) => norm(t.email) === norm(a.email) || (norm(a.kana) && norm(t.kana) === norm(a.kana)))
    || Object.values(all).some((l) => norm(l.email) === norm(a.email));
  const page = (body) => new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>受け付けました</title>${STYLE}</head><body><header>受け付けました</header><main>${body}</main></body></html>`, { headers: H });
  const bank = `<p>${s.bank ? esc(s.bank) : "(振込先は準備中です)"}</p><p class="s">名義は「${esc(a.kana)}」でお願いします。</p>`;
  if (days && !used) {
    const today = jstDate();
    const k = newKey();
    all[k] = { name: a.name, email: a.email, kana: a.kana, until: addDays(today, days - 1), since: today, pays: [], memo: "", trial: true, ...(a.promo ? { promo: a.promo } : {}) };
    await putJSON(env, "licenses", all);
    trials.push({ email: a.email, kana: a.kana, at: today });
    await putJSON(env, "lic_trials", trials.slice(-2000));
    return page(`<div class="card" style="border-color:#B08D57"><h2>お試しのライセンスキー(${days}日間・${esc(all[k].until)}まで)</h2>
<p class="big k" style="font-size:20px">${esc(k)}</p><p>導入マニュアルの「CONFIG」に、次の1行を足してください。</p><pre style="background:#1d1a16;color:#f3e6cc;border-radius:10px;padding:10px;overflow-x:auto">LICENSE_KEY=${esc(k)}</pre>
<p class="s">この画面は保存(スクリーンショット)しておいてください。</p><a class="btn" href="/lic/manual">導入マニュアルを開く</a></div>
<div class="card"><h2>続ける場合は ${priceFor(all[k]).toLocaleString()}円をお振込み${a.promo ? "(初月・リポスト割)" : ""}</h2>${bank}<p class="s">確認でき次第、同じキーの期限を1か月延ばします(お試しの残り日数もそのまま)。</p></div>`);
  }
  const list = await getJSON(env, "lic_pending", []);
  if (list.length < 300) list.push(a);
  await putJSON(env, "lic_pending", list);
  return page(`<div class="card"><h2>お振込みをお願いします</h2>${used && days ? '<p class="s">お試しは1回までのため、今回はお振込み後のご利用開始になります。</p>' : ""}<div class="big">${(a.promo ? PROMO_PRICE : PRICE).toLocaleString()}円${a.promo ? '<span class="s">(初月・リポスト割)</span>' : ""}</div>${bank}
<p>入金を確認でき次第、${esc(a.email)} にライセンスキーをお送りします。</p></div>`);
}

async function lawPage(env) {
  const s = await settings(env);
  const hide = "請求があった場合は遅滞なく開示します";
  const rows = [
    ["販売事業者", s.seller || "(準備中)"], ["所在地", s.address || hide], ["電話番号", s.phone || hide], ["メールアドレス", s.email || "(準備中)"],
    ["販売価格", `月額 ${PRICE.toLocaleString()}円(税込)${trialDays(s) ? `。お申し込みから${trialDays(s)}日間は無料でお試しいただけます(お一人様1回)` : ""}${s.pay !== "note" ? `。紹介記事を #PR 付きで引用リポストした方は、初月のみ ${PROMO_PRICE.toLocaleString()}円` : ""}`], ["商品代金以外の必要料金", "インターネット接続料金、Claude API の利用料(お客様のアカウントに直接請求されます)"],
    ...(s.pay === "note" ? [
      ["支払方法", "note のメンバーシップ(note の決済方法に準じます)"], ["支払時期", "note のメンバーシップの規定に準じます(毎月)"], ["提供時期", "お申し込み後、画面にライセンスキーを表示します。継続はメンバー限定記事の合言葉で延長します"],
      ["返品・キャンセル", "デジタル商品の性質上、お支払い後の返金には応じかねます。note のメンバーシップを解約すれば、次の更新から終了します"],
    ] : [
      ["支払方法", "銀行振込(振込手数料はお客様のご負担となります)"], ["支払時期", "ご利用期限までに、1か月分を前払いでお振込みください"],
      ["提供時期", "お申し込み後、画面にライセンスキーを表示します(無料お試し)。お振込みを確認でき次第、ご利用期限を1か月延長し、メールでお知らせします"],
      ["返品・キャンセル", "デジタル商品の性質上、お支払い後の返金には応じかねます。お振込みをやめれば、期限の翌日から利用が止まります(解約の手続きは不要です)"],
    ]),
    ["動作環境", "iPhone(Safari)推奨。Android(Firefox)・パソコン(Chrome・Edge・Firefox)でも動作します。東カレのアカウントが必要です"],
  ];
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>特定商取引法に基づく表記</title>${STYLE}</head><body><header>特定商取引法に基づく表記</header><main><div class="card"><table>
${rows.map(([k, v]) => `<tr><th style="width:9em">${k}</th><td>${esc(v)}</td></tr>`).join("")}</table></div></main></body></html>`, { headers: H });
}

async function adminPost(req, env, url) {
  const f = await req.formData();
  const act = f.get("act");
  const all = await getJSON(env, "licenses", {});
  const key = String(f.get("key") || "");
  const today = jstDate();
  if (act === "pass") {
    const st = await settings(env);
    st.pass = String(f.get("pass") || "").slice(0, 40);
    await putJSON(env, "lic_settings", st);
  } else if (act === "settings") {
    const s = {};
    for (const [k] of SETTINGS_FIELDS) s[k] = String(f.get(k) || "").slice(0, k === "passes" ? 1500 : 200);
    s.pay = s.pay === "note" ? "note" : "bank";
    await putJSON(env, "lic_settings", s);
  } else if (act === "issue") {
    // 申し込み(または手入力)から発行: 今日から1か月
    const k = newKey();
    all[k] = { name: String(f.get("name") || "").slice(0, 40), email: String(f.get("email") || "").slice(0, 80), kana: String(f.get("kana") || "").slice(0, 40),
      until: addMonth(today), since: today, pays: [today], memo: "" };
    const pr = repostUrl(f.get("promo"));
    if (pr) all[k].promo = { type: "repost", url: pr, at: today };
    await putJSON(env, "licenses", all);
    const idx = Number(f.get("pending"));
    if (Number.isInteger(idx) && idx >= 0) {
      const list = await getJSON(env, "lic_pending", []);
      list.splice(idx, 1);
      await putJSON(env, "lic_pending", list);
    }
    if (all[k].email) {
      const { queueMail } = await import("./mailtext.js");
      await queueMail(env, { to: all[k].email, kind: "key", subject: "東カレアシスタント: ライセンスキーをお送りします",
        body: `${all[k].name} 様\n\nお振込みを確認しました。ありがとうございます。\nライセンスキーは次のとおりです(ご利用期限: ${all[k].until})。\n\n${k}\n\n導入マニュアルの「CONFIG」に、次の1行を足してください。\nLICENSE_KEY=${k}\n\n導入マニュアル: ${url.origin}/lic/manual\n\n東カレアシスタント` });
    }
    return Response.redirect(`${url.origin}/lic/admin?t=${url.searchParams.get("t")}&new=${k}&sent=${all[k].email ? 1 : 0}`, 303);
  } else if (act === "drop") {
    const list = await getJSON(env, "lic_pending", []);
    list.splice(Number(f.get("pending")), 1);
    await putJSON(env, "lic_pending", list);
  } else if (all[key]) {
    const l = all[key];
    if (act === "extend") {
      // 入金を確認: 期限内ならその期限から、切れていたら今日から1か月
      l.until = addMonth(l.until >= today ? l.until : today);
      l.stopped = false;
      l.trial = false;
      (l.pays = l.pays || []).push(today);
      if (l.email) {
        const { queueMail } = await import("./mailtext.js");
        await queueMail(env, { to: l.email, kind: "paid_ok", subject: "東カレアシスタント: お振込みを確認しました",
          body: `${l.name || ""} 様\n\nお振込みを確認しました。ありがとうございます。\nご利用期限を ${l.until} まで延ばしました。\n\n東カレの画面を開き直すと、そのまま使えます(止まっていた場合も、数分で再開します)。\n次回も、期限までに月額${PRICE.toLocaleString()}円をお振込みください。毎月の継続は、ネットバンクの「定額自動振込」が便利です。\n\n東カレアシスタント` });
      }
    } else if (act === "undo" && l.pays?.length) {
      // 押し間違いの取り消し(1か月戻す)
      const [y, m, d] = l.until.split("-").map(Number);
      l.until = new Date(Date.UTC(y, m - 2, d)).toISOString().slice(0, 10);
      l.pays.pop();
    } else if (act === "stop") l.stopped = !l.stopped;
    else if (act === "unbind") { delete l.inst; delete l.other; }
    else if (act === "nopromo") delete l.promo; // 投稿が確認できなかったとき(消されていた・#PR がない など)
    else if (act === "delete") delete all[key];
    await putJSON(env, "licenses", all);
  }
  return Response.redirect(`${url.origin}/lic/admin?t=${url.searchParams.get("t")}`, 303);
}

async function adminPage(env, url) {
  const all = await getJSON(env, "licenses", {});
  const pending = await getJSON(env, "lic_pending", []);
  const s = await settings(env);
  const t = esc(url.searchParams.get("t"));
  const fresh = url.searchParams.get("new");
  const today = jstDate();
  const rows = Object.entries(all).sort((a, b) => a[1].until.localeCompare(b[1].until)).map(([k, l]) => {
    const d = daysLeft(l.until);
    const st = l.stopped ? '<span class="ng">停止中</span>' : d < 0 ? '<span class="ng">期限切れ</span>' : d <= 3 ? `<span class="ng">あと${d}日</span>` : `<span class="ok">あと${d}日</span>`;
    const btn = (act, label, cls = "") => `<form method="post" style="display:inline"${act === "delete" ? ` onsubmit="return confirm('このお客さんを削除しますか？(元に戻せません)')"` : ""}><input type="hidden" name="act" value="${act}"><input type="hidden" name="key" value="${esc(k)}"><button class="${cls}">${label}</button></form>`;
    return `<tr><td><b>${esc(l.name)}</b><br><span class="s">${esc(l.kana)}<br>${esc(l.email)}</span><br><span class="k">${esc(k)}</span></td>
<td>${esc(l.until)}${l.trial ? ' <span class="s" style="background:#fff3dc;border-radius:8px;padding:1px 6px">お試し</span>' : ""}<br>${st}<br><span class="s">入金 ${(l.pays || []).length}回${l.seen ? `・最終利用 ${esc(l.seen)}` : ""}・次回 ${priceFor(l).toLocaleString()}円</span>${l.promo ? `<br><a class="s" href="${esc(l.promo.url)}" target="_blank" rel="noopener">🔁 リポスト割の投稿を確認</a>` : ""}${l.other ? `<br><span class="ng">⚠ 別の環境で使われそうになりました(${esc(l.other)})</span>` : ""}</td></tr>
<tr><td colspan="2"><div class="row">${btn("extend", "入金確認 ＋1か月")}${btn("undo", "取り消し", "sub")}${btn("stop", l.stopped ? "再開" : "停止", "sub")}${l.inst ? btn("unbind", "環境の紐づけ解除", "sub") : ""}${l.promo && !(l.pays || []).length ? btn("nopromo", "リポスト割を外す", "sub") : ""}${btn("delete", "削除", "red")}</div></td></tr>`;
  }).join("");
  const pend = pending.map((a, i) => `<tr><td><b>${esc(a.name)}</b>(${esc(a.kana)})<br><span class="s">${esc(a.email)}・${esc(a.at)}</span>${a.promo ? `<br><a class="s" href="${esc(a.promo.url)}" target="_blank" rel="noopener">🔁 リポスト割(${PROMO_PRICE.toLocaleString()}円)を確認</a>` : ""}</td><td>
<form method="post" style="display:inline"><input type="hidden" name="act" value="issue"><input type="hidden" name="pending" value="${i}">
<input type="hidden" name="name" value="${esc(a.name)}"><input type="hidden" name="email" value="${esc(a.email)}"><input type="hidden" name="kana" value="${esc(a.kana)}"><input type="hidden" name="promo" value="${esc(a.promo?.url || "")}"><button>入金確認 → キー発行</button></form>
<form method="post" style="display:inline"><input type="hidden" name="act" value="drop"><input type="hidden" name="pending" value="${i}"><button class="red">削除</button></form></td></tr>`).join("");
  const nl = fresh && all[fresh];
  const mail = nl ? `${nl.name} 様\n\nお振込みを確認しました。ありがとうございます。\nライセンスキーは次のとおりです(ご利用期限: ${nl.until})。\n\n${fresh}\n\n導入マニュアルの「CONFIG」に、次の1行を足してください。\nLICENSE_KEY=${fresh}\n\n${s.seller || ""}` : "";
  const live = Object.values(all).filter((l) => !l.stopped && l.until >= today);
  const active = live.filter((l) => !l.trial).length;
  const trying = live.length - active;
  const asks = ((await getJSON(env, "ask_log", [])) || []).slice(-30).reverse();
  const askRows = asks.map((x) => `<details style="margin:6px 0"><summary><span class="s">${esc(new Date(x.at + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " "))}</span> ${esc(x.q)}</summary><div class="s" style="white-space:pre-wrap;margin:6px 0 0 12px">${esc(x.a)}</div></details>`).join("");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ライセンス管理</title>${STYLE}</head><body>
<header>ライセンス管理</header><main>
${nl ? `<div class="card" style="border-color:#B08D57"><h2>${url.searchParams.get("sent") === "1" ? "キーを発行して、お客さんにメールで送りました(念のため文面も出しています)" : "キーを発行しました → この文面をメールで送ってください"}</h2><textarea rows="10" id="m" readonly>${esc(mail)}</textarea>
<div class="row"><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('m').value).then(()=>this.textContent='コピーしました')">文面をコピー</button>
<a class="btn sub" style="background:#fff;color:#B08D57;border:1px solid #B08D57" href="mailto:${esc(nl.email)}?subject=${encodeURIComponent("東カレアシスタント ライセンスキー")}&body=${encodeURIComponent(mail)}">メールアプリで開く</a></div></div>` : ""}
${s.join ? `<div class="card" style="border-color:#B08D57"><h2>今月の合言葉</h2><div class="big">${esc(s.pass || "(未設定)")}</div>
<form method="post" class="row"><input type="hidden" name="act" value="pass"><input name="pass" placeholder="新しい合言葉" style="flex:1"><button>変更</button></form>
<div class="s">月が変わったら新しくして、note のメンバーシップ限定記事にも同じものを書いてください。会員は東カレの画面で入れると1か月延びます。</div></div>` : ""}
${s.pay !== "note" && !s.bank ? `<div class="card" style="border-color:#c0392b"><h2 class="ng">振込先が未設定です</h2><div class="s">下の「販売者の情報」の「振込先」に口座を入れて保存してください。お客さんの画面・申し込みページに表示されます。</div></div>` : ""}
<div class="card"><h2>有料 ${active}人・月 ${(active * PRICE).toLocaleString()}円${trying ? `　お試し中 ${trying}人` : ""}</h2><div class="s">申し込みページ: <a href="/lic/apply">${esc(url.origin)}/lic/apply</a>(これをお客さんに送る)</div></div>
<div class="card"><h2>新しい申し込み ${pending.length}件</h2>${pending.length ? `<table>${pend}</table>` : '<div class="s">まだありません</div>'}</div>
<div class="card"><h2>お客さん ${Object.keys(all).length}人</h2>${rows ? `<table>${rows}</table>` : '<div class="s">まだいません</div>'}
<details style="margin-top:10px"><summary class="s">申し込みなしで手入力で発行する</summary><form method="post"><input type="hidden" name="act" value="issue">
<label>お名前</label><input name="name" required><label>メール</label><input name="email"><label>振込名義</label><input name="kana"><button>発行(今日から1か月)</button></form></details></div>
<div class="card"><h2>マニュアルへの質問(新しい順・最大30件)</h2>${askRows || '<div class="s">まだありません</div>'}<div class="s" style="margin-top:6px">同じ質問が多いところは、マニュアルの書き方を直すと迷う人が減ります。</div></div>
<div class="card"><h2>販売者の情報(申し込みページ・特商法の表記に出ます)</h2><form method="post"><input type="hidden" name="act" value="settings">
${SETTINGS_FIELDS.map(([k, label, ph]) => k === "pay"
  ? `<label>${label}</label><select name="pay" style="width:100%;font-size:16px;padding:8px;border-radius:10px;border:1px solid var(--line)"><option value="bank"${s.pay !== "note" ? " selected" : ""}>銀行振込(入金を見て「入金確認 ＋1か月」を押す)</option><option value="note"${s.pay === "note" ? " selected" : ""}>note のメンバーシップ+合言葉</option></select>`
  : (s.pay !== "note" && ["join", "article", "pass", "passes"].includes(k)) ? `<input type="hidden" name="${k}" value="${esc(s[k])}">`
  : `<label>${label}</label><input name="${k}" value="${esc(s[k])}" placeholder="${esc(ph)}">`).join("")}<button>保存</button></form>
<div class="s" style="margin-top:6px"><a href="/lic/law">特商法の表記を確認</a></div></div>
</main></body></html>`;
  return new Response(html, { headers: H });
}

// 導入マニュアル: 公開ひな形に置いた HTML をそのまま返す(1時間キャッシュ)
const MANUAL_URL = "https://raw.githubusercontent.com/tokare-assist/assistant/main/docs/manual.html";
async function manualPage() {
  const r = await fetch(MANUAL_URL + "?t=" + Math.floor(Date.now() / 120000), { cf: { cacheTtl: 120, cacheEverything: true } }); // 2分ごとに取り直す(古いキャッシュを使い続けない)
  if (!r.ok) return new Response("マニュアルを読み込めませんでした。少し待ってからもう一度開いてください", { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const body = await r.text();
  const html = /^\s*<!doctype/i.test(body) ? body : `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body style="margin:0">${body}</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=60" } });
}

// ===================== マニュアルの中で AI に質問 =====================
const ASK_PER_IP = 30, ASK_PER_DAY = 500; // 1人1日30問・全体で1日500問まで(使いすぎの防止)

// マニュアルの HTML → AI に読ませる文字だけ
export function manualText(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, " [画像: $1] ")
    .replace(/<a [^>]*href="(https?:[^"]{0,120})"[^>]*>([\s\S]*?)<\/a>/gi, "$2($1)")
    .replace(/<(br|\/p|\/li|\/h\d|\/div|\/summary)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 40000);
}

async function askLimit(env, ip) {
  const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const kIp = `ask:${day}:${ip}`, kAll = `ask:${day}`;
  const [n, all] = await Promise.all([env.KV.get(kIp), env.KV.get(kAll)]);
  if (+n >= ASK_PER_IP) return "今日はたくさん質問いただいたので、続きは明日お願いします。急ぎのときは下の「質問を送る」からどうぞ。";
  if (+all >= ASK_PER_DAY) return "いま質問が混み合っています。下の「質問を送る」から送ってください。";
  await Promise.all([env.KV.put(kIp, String(+n + 1), { expirationTtl: 172800 }), env.KV.put(kAll, String(+all + 1), { expirationTtl: 172800 })]);
  return "";
}

async function ask(req, env) {
  let b = {};
  try { b = await req.json(); } catch {}
  const q = String(b.q || "").trim().slice(0, 400);
  if (!q) return new Response(JSON.stringify({ error: "質問を入れてください" }), { status: 400, headers: J });
  if (!env.ANTHROPIC_API_KEY) return new Response(JSON.stringify({ error: "いまは AI が使えません。下の「質問を送る」からどうぞ。" }), { status: 503, headers: J });
  const stop = await askLimit(env, req.headers.get("CF-Connecting-IP") || "x");
  if (stop) return new Response(JSON.stringify({ error: stop }), { status: 429, headers: J });
  const r0 = await manualPage();
  const doc = r0.ok ? manualText(await r0.text()) : "";
  const hist = (Array.isArray(b.hist) ? b.hist : []).slice(-4).flatMap((h) => [
    { role: "user", content: String(h.q || "").slice(0, 400) || "?" }, { role: "assistant", content: String(h.a || "").slice(0, 1500) || "?" }]);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(25000), method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-5-5", max_tokens: 700,
      system: "あなたは「東カレアシスタント」の導入サポート係です。お客さんは、下の導入マニュアルを見ながら設定していて、わからないところを質問してきます。\n"
        + "・マニュアルの内容をもとに、日本語で、短く、やさしく答える。手順は番号つきで1つずつ。押すボタンの名前は「」でそのまま書く。\n"
        + "・GitHub・Cloudflare・Claude(platform.claude.com)・Userscripts・Tampermonkey などの一般的な操作は、あなたの知識で補ってよい。画面が英語のことがあるので、英語のボタン名も添える。\n"
        + "・マニュアルにも一般知識にもないこと、契約・返金・不具合の調査など個別の対応が要ることは、推測で答えず「下の『質問を送る』から送ってください」と案内する。\n"
        + "・パスワード・APIキー・トークンなどの秘密の値は、チャットに貼らないよう伝える。貼られていても繰り返さない。\n"
        + "・マークダウンの見出しや表は使わない。太字も使わない。\n\n# 導入マニュアル\n" + doc,
      messages: [...hist, { role: "user", content: q }],
    }),
  }).catch(() => null);
  if (!r || !r.ok) return new Response(JSON.stringify({ error: "うまく答えられませんでした。もう一度送るか、下の「質問を送る」からどうぞ。" }), { status: 502, headers: J });
  const data = await r.json();
  const a = (data.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
  try { const { recordCost } = await import("./extras.js"); await recordCost(env, "haiku", data.usage, "ask"); } catch {}
  const log = (await getJSON(env, "ask_log", [])) || []; // どこで迷う人が多いか、あとでマニュアルを直すのに使う
  log.push({ at: Date.now(), q, a: a.slice(0, 600) });
  await env.KV.put("ask_log", JSON.stringify(log.slice(-200)));
  return new Response(JSON.stringify({ a }), { headers: J });
}

async function askSend(req, env) {
  let b = {};
  try { b = await req.json(); } catch {}
  const q = String(b.q || "").trim().slice(0, 2000), email = String(b.email || "").trim().slice(0, 120);
  if (!q) return new Response(JSON.stringify({ error: "質問を入れてください" }), { status: 400, headers: J });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return new Response(JSON.stringify({ error: "返事を受け取るメールアドレスを入れてください" }), { status: 400, headers: J });
  const stop = await askLimit(env, "send:" + (req.headers.get("CF-Connecting-IP") || "x"));
  if (stop) return new Response(JSON.stringify({ error: "今日はこれ以上送れません。明日もう一度お願いします。" }), { status: 429, headers: J });
  const { queueMail } = await import("./mailtext.js");
  const chat = (Array.isArray(b.hist) ? b.hist : []).slice(-4).map((h) => `Q: ${String(h.q || "").slice(0, 400)}\nA: ${String(h.a || "").slice(0, 800)}`).join("\n\n");
  await queueMail(env, { to: "self", subject: `💬 マニュアルからの質問: ${q.slice(0, 40)}`, kind: "ask",
    body: `導入マニュアルの「質問を送る」から届きました。\n\n返信先: ${email}\n\n質問:\n${q}\n\n${chat ? "AI とのやり取り:\n" + chat : ""}` });
  return new Response(JSON.stringify({ ok: true }), { headers: J });
}
