// iPhone の Safari(Userscripts アプリ)から呼ばれる API。
// 東カレの画面に出す返信案やオン/オフはここを通る。
import SCRIPT from "./toukare-assist.user.js";
import LOADER from "./loader.user.js";
import { getKnowledge, renderKnowledge, saveKnowledge, knowledgePage } from "./knowledge.js";
import { fitScore, recordEvent, getCloud, setCloud, statsPage, recordCost, pickModel, MODES } from "./extras.js";
import { installPage } from "./install.js";
import ICON from "./icon.js";
import VERSION from "./version.js";
import { licenseState, expiredScript, soonBanner, renewLicense, paidNotice } from "./lic.js";

const CORS = {
  "Access-Control-Allow-Origin": "https://tokyo-calendar-date.jp",
  "Access-Control-Allow-Headers": "Content-Type, X-Assist-Token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS } });

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};

// ---------- アップデートのお知らせ(お客さんのコピーだけ) ----------
// ひな形の最新バージョンを6時間に1回見に行き、自分より新しければ画面に「アップデートあり」を出す。
// 更新するかどうかはお客さんが決める(バナーの「アップデートする」を押すと予約され、
// GitHub の「アップデート」が次に動いたとき(3時間以内)に取り込んで公開し直す)。
async function updateInfo(env) {
  if (!env.LICENSE_SERVER) return null; // 販売者自身の Worker では出さない
  let c = null;
  try { c = JSON.parse((await env.KV.get("update_check")) || "null"); } catch (e) {}
  if (!c || Date.now() - c.at > 6 * 3600e3) {
    try {
      const r = await fetch("https://raw.githubusercontent.com/tokare-assist/assistant/main/worker/src/version.js", { cf: { cacheTtl: 600 } });
      const latest = r.ok ? ((await r.text()).match(/"([^"]+)"/) || [])[1] || "" : "";
      c = { latest, at: Date.now() };
      await env.KV.put("update_check", JSON.stringify(c)).catch(() => {});
    } catch (e) { c = c || { latest: "", at: Date.now() }; }
  }
  if (!c.latest || c.latest.localeCompare(VERSION, "en", { numeric: true }) <= 0) return null; // 「.10」を「.9」より新しいと数える
  const approved = await env.KV.get("update_approved");
  return { current: VERSION, latest: c.latest, approved: approved === c.latest };
}

// ---------- 連携用のトークン ----------
export async function newAssistToken(env) {
  const t = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.KV.put("assist_token", t);
  return t;
}

async function authed(req, env, url) {
  const t = req.headers.get("X-Assist-Token") || url.searchParams.get("t");
  const real = await env.KV.get("assist_token");
  return !!real && t === real;
}

// ---------- 入口 ----------
export async function assistApi(req, env, url) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

  if (url.pathname === "/assist/ping") return new Response("ok", { headers: CORS });

  // ホーム画面用アイコン(誰でも取れる画像。個人情報は含まない)
  if (url.pathname === "/assist/icon.png") {
    const bin = Uint8Array.from(atob(ICON), (c) => c.charCodeAt(0));
    return new Response(bin, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }

  // 導入ページ(機種ごとの手順とインストールボタン)
  if (url.pathname === "/assist/install") {
    if (!(await authed(req, env, url))) return new Response("リンクが古いです。GitHub の「セットアップ」をもう一度実行してください", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    return installPage(url, url.searchParams.get("t"));
  }

  // インストール用: 小さな読み込み役(本体は毎回 /assist/app.js から最新を取る)
  if (url.pathname === "/assist/toukare-assist.user.js" || url.pathname === "/assist/app.js") {
    if (!(await authed(req, env, url))) return new Response("リンクが古いです。GitHub の「セットアップ」をもう一度実行して、新しいリンクを使ってください", { status: 401 });
    let src = url.pathname === "/assist/app.js" ? SCRIPT : LOADER;
    if (url.pathname === "/assist/app.js") {
      // 月額ライセンス: 切れていたらお知らせだけ、期限が近ければお知らせ付きで本体を配る
      const lic = await licenseState(env);
      src = lic.ok ? soonBanner(lic) + SCRIPT : expiredScript(lic);
    }
    const body = src.replaceAll("__WORKER__", url.origin).replaceAll("__TOKEN__", url.searchParams.get("t"));
    return new Response(body, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
  }

  if (!(await authed(req, env, url))) return json({ error: "unauthorized" }, 401);

  // 合言葉で延長(期限切れでも使えるように、止める前に受け付ける)
  if (url.pathname === "/assist/renew" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    return json(await renewLicense(env, String(b.pass || "")));
  }
  if (url.pathname === "/assist/paid" && req.method === "POST") return json(await paidNotice(env)); // 「振り込みました」→ 販売者に連絡

  // 月額ライセンスが切れていたら、ここから先の機能は止める
  const lst = await licenseState(env);
  if (!lst.ok) return json({ error: lst.mode === "bank" ? "ご利用期限が切れています。お振込みを確認でき次第、再開します(振込先は東カレの画面のお知らせに出ています)" : "ご利用期限が切れています。東カレの画面の入力欄に「今月の合言葉」を入れると再開します" }, 402);

  if (url.pathname === "/assist/state") {
    // 自分の Worker のアドレスを覚えておく(メールの「配信を止める」リンク用。変わったときだけ書く)
    if (env.ORIGIN && (await env.KV.get("self_origin")) !== env.ORIGIN) await env.KV.put("self_origin", env.ORIGIN);
    return json({
      enabled: await getJSON(env, "enabled", {}),
      profileAi: !!((await getJSON(env, "profile_ai", null)) || {}).ok,
      update: await updateInfo(env),
      // 自動返信の予定(ゲージ用): pid → { from, at, kind }
      auto: Object.fromEntries(Object.entries((await getJSON(env, "auto_reply", {})) || {})
        .filter(([, a]) => a && a.at && !a.wait)
        .map(([pid, a]) => [pid, { from: a.from || a.at - 3600e3, at: a.at, kind: a.nudgeFor ? "nudge" : "reply", fail: a.fail || 0, err: a.err || "" }])),
      nudge: await getJSON(env, "nudge_ids", []),
      updated: await getJSON(env, "chats_updated", ""),
      fresh: await getJSON(env, "first_ready", []),
      learn: await (await import("./fast.js")).learning(env),
      login: await loginWait(env),
      appo: ((await getJSON(env, "appo_list", [])) || []).slice(-5).map((x) => ({ pid: x.pid, name: x.name, summary: x.summary, at: x.at, cal: calendarLink(x) })),
    });
  }

  // 東カレのログインコード(Gmail を設定していない人): 画面の入力欄から受け取って、GitHub 側のログイン処理に渡す
  if (url.pathname === "/assist/login" && req.method === "POST") {
    const w = await loginWait(env);
    if (!w) return json({ ok: false, error: "いまはログイン待ちではありません" }, 409);
    const b = await req.json().catch(() => ({}));
    if (b.go) { await env.KV.put("login_go", JSON.stringify(Date.now())); return json({ ok: true }); }
    const code = String(b.code || "").replace(/\D/g, "");
    if (code.length < 4 || code.length > 8) return json({ ok: false, error: "数字のコードを入れてください" }, 400);
    await env.KV.put("login_code", JSON.stringify(code), { expirationTtl: 900 });
    await env.KV.put("login_wait", JSON.stringify({ ...w, phase: "checking", at: Date.now() }));
    return json({ ok: true });
  }

  // プロフィールの「AI」を今すぐ確かめ直す
  if (url.pathname === "/assist/profile_check") {
    const { profileDisclosed, profileAiLines } = await import("./fast.js");
    const ok = await profileDisclosed(env, true);
    if (req.method === "POST") return Response.redirect(`${url.origin}/assist/stats?t=${encodeURIComponent(url.searchParams.get("t") || "")}`, 303);
    return json({ ok, lines: (await profileAiLines(env)) || [] });
  }
  // バナーの「アップデートする」: 予約だけする(取り込みは GitHub の定期処理が行う)
  if (url.pathname === "/assist/update" && req.method === "POST") {
    const u = await updateInfo(env);
    if (u) await env.KV.put("update_approved", u.latest);
    return json({ ok: !!u });
  }
  // 自動返信の一覧・コメント・トーク画面の🤖マーク
  if (url.pathname === "/assist/since") return json(await (await import("./autolog.js")).sinceSummary(env, url.searchParams.get("t")));
  if (url.pathname === "/assist/autolog") return (await import("./autolog.js")).autoLogPage(env, url);
  if (url.pathname === "/assist/autolog/comment" && req.method === "POST") {
    const { id, comment } = await req.json();
    const r = await (await import("./autolog.js")).commentToRule(env, String(id || ""), String(comment || ""));
    return json(r || { error: "not found" });
  }
  if (url.pathname === "/assist/autolog/backfill" && req.method === "POST") {
    const { since } = await req.json();
    return json({ added: await (await import("./autolog.js")).backfillAutoLog(env, Number(since) || 0) });
  }
  if (url.pathname === "/assist/autotexts") {
    return json({ texts: await (await import("./autolog.js")).autoTexts(env, url.searchParams.get("pid") || "") });
  }
  // 返信案のモデル(成績ページのラジオボタンから)
  if (url.pathname === "/assist/model") {
    if (req.method === "POST") {
      const f = await req.formData().catch(() => null);
      const mode = f ? String(f.get("mode") || "") : "";
      if (MODES[mode]) await env.KV.put("model_mode", mode);
      return Response.redirect(`${url.origin}/assist/stats?t=${encodeURIComponent(url.searchParams.get("t") || "")}`, 303);
    }
    return json({ mode: (await env.KV.get("model_mode")) || "balance" });
  }
  // 追いメッセージの決まった文面(1回目, 2回目, …)。空にすると AI の案を1回だけ送る
  if (url.pathname === "/assist/nudge_texts") {
    if (req.method === "POST") {
      const { texts } = await req.json();
      const t = (Array.isArray(texts) ? texts : []).map((x) => String(x).trim().slice(0, 300)).filter(Boolean).slice(0, 5);
      if (t.length) await env.KV.put("nudge_texts", JSON.stringify(t)); else await env.KV.delete("nudge_texts");
    }
    return json({ texts: (await getJSON(env, "nudge_texts", null)) || [] });
  }
  // LINE の友だち追加リンク(任意)。LINE交換に応じてもらえたときに送る
  if (url.pathname === "/assist/appo_area" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const v = String(b.area || "").trim().slice(0, 60);
    if (v) await env.KV.put("appo_area", v); else await env.KV.delete("appo_area");
    return json({ area: v });
  }
  if (url.pathname === "/assist/line_link") {
    if (req.method === "POST") {
      const { link } = await req.json();
      const v = String(link || "").trim();
      if (/^https:\/\/line\.me\//.test(v)) await env.KV.put("line_link", v.slice(0, 200)); else await env.KV.delete("line_link");
    }
    let link = (await env.KV.get("line_link")) || "";
    if (!link && url.searchParams.get("find")) {
      // まだ入っていなければ、本人が過去に送ったメッセージから LINE の友だち追加リンクを探す
      const samples = (await getJSON(env, "style_samples", [])) || [];
      const m = samples.join("\n").match(/https:\/\/line\.me\/[A-Za-z0-9_\/?=.~%-]+/);
      if (m) { link = m[0]; await env.KV.put("line_link", link); }
      if (!link) {
        // トークの中からも探す(既読がつかない相手だけ開く)
        const { fetchChat, safeToOpen } = await import("./toukare.js");
        const chats = (await getJSON(env, "chats", [])) || [];
        const en = (await getJSON(env, "enabled", {})) || {};
        const kl = (await getJSON(env, "known_last", {})) || {};
        const all = url.searchParams.get("find") === "all"; // 本人の了解を得て、既読がつく人も含めて全員見る
        let checked = 0;
        for (const c of chats) {
          if ((!all && !safeToOpen(c, en, kl)) || checked >= 40) continue;
          checked++;
          const page = await fetchChat(env, c.id).catch(() => null);
          if (page && all) { const r = page.messages.filter((x) => x.from !== "system"); if (r.length) kl[c.id] = String(r[r.length - 1].text || "").slice(0, 200); }
          const mine = page ? page.messages.filter((x) => x.from === "me").map((x) => x.text).join("\n") : "";
          const mm = mine.match(/https:\/\/line\.me\/[A-Za-z0-9_\/?=.~%-]+/);
          if (mm && !link) { link = mm[0]; await env.KV.put("line_link", link); if (!all) break; }
        }
        if (all) await env.KV.put("known_last", JSON.stringify(kl)).catch(() => {}); // 読んだ人は、これから裏で開いても既読が増えない
      }
    }
    return json({ link, found: !!link });
  }
  // マッチ直後に自動で送る挨拶文(空にすると自動の1通目は止まる)
  if (url.pathname === "/assist/opener") {
    if (req.method === "POST") {
      const { text } = await req.json();
      if (text && String(text).trim()) {
        if (!(await env.KV.get("opener_text"))) await env.KV.put("opener_since", String(Date.now()));
        await env.KV.put("opener_text", String(text).trim().slice(0, 300));
      }
      else await env.KV.delete("opener_text");
    }
    return json({ text: (await env.KV.get("opener_text")) || "" });
  }
  // 付箋: トークの特定のメッセージに「ここで誘うべし」などの指示を貼る(その相手だけに効く)
  if (url.pathname === "/assist/notes") {
    const pid = String(url.searchParams.get("pid") || "");
    if (req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      const id = String(b.pid || pid);
      if (!/^\d+$/.test(id)) return json({ error: "pid" }, 400);
      let list = (await getJSON(env, `notes:${id}`, [])) || [];
      if (b.del) list = list.filter((n) => n.id !== b.del);
      else {
        const text = String(b.text || "").trim().slice(0, 300);
        if (!text) return json({ error: "空です" }, 400);
        const n = { id: crypto.randomUUID().slice(0, 8), mid: String(b.mid || ""), quote: String(b.quote || "").slice(0, 80), text, at: Date.now() };
        // 「このメッセージはないわ」「〜は絶対やめて」のように全体に効かせたそうな付箋は、ナレッジにも足す
        const { noteToRule } = await import("./autolog.js");
        const g = await noteToRule(env, text, n.quote).catch(() => null);
        if (g) { n.global = true; n.rule = g.rule; n.section = g.section; }
        list.push(n);
        list = list.slice(-20);
      }
      await env.KV.put(`notes:${id}`, JSON.stringify(list));
      await env.KV.delete(`draft_cache:${id}`).catch(() => {}); // 次の返信から付箋を反映
      return json({ notes: list });
    }
    return json({ notes: (await getJSON(env, `notes:${pid}`, [])) || [] });
  }
  if (url.pathname === "/assist/sendnow" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const { sendNow } = await import("./fast.js");
    return json(await sendNow(env, b.pid));
  }
  if (url.pathname === "/assist/stats") return statsPage(env, url);

  if (url.pathname === "/assist/event" && req.method === "POST") {
    await recordEvent(env, await req.json());
    return json({ ok: true });
  }

  if (url.pathname === "/assist/fit" && req.method === "POST") {
    try {
      return json(await fitScore(env, await req.json()));
    } catch (e) {
      return json({ error: "AI判定できませんでした" }, 500);
    }
  }

  if (url.pathname === "/assist/cloud/now" && req.method === "POST") {
    const { startCloudNow, cloudTick } = await import("./extras.js");
    const body = await req.json();
    const c = await startCloudNow(env, body);
    // 1回目はすぐ始める(返事は待たせない)。次からは10分ごとの定期実行が続きを回す
    if (!body.stop) { const run = cloudTick(env).catch(() => 0); if (env.CTX && env.CTX.waitUntil) env.CTX.waitUntil(run); }
    return json(c);
  }
  // アポのお知らせを作り直して送り直す(日時ややり取りが入っていなかったとき用)
  if (url.pathname === "/assist/appo/remail" && req.method === "POST") {
    const { pid } = await req.json();
    const list = (await getJSON(env, "appo_list", [])) || [];
    const it = list.find((x) => String(x.pid) === String(pid));
    if (!it) return json({ ok: false, error: "そのアポは見つかりません" }, 404);
    const { fetchChat } = await import("./toukare.js");
    const page = await fetchChat(env, String(pid));
    const real = page ? page.messages.filter((m) => m.from !== "system") : [];
    Object.assign(it, fillAppo(it, real));
    it.log = real.slice(-40).map((m) => ({ me: m.from === "me", t: String(m.text || "").slice(0, 300), at: m.at || 0 }));
    if (page && page.photo) it.photo = page.photo;
    const { appoHtml, notifySeller, offLink } = await import("./mailtext.js");
    it.html = appoHtml(it, await offLink(env, "self"));
    it.mailed = false;
    if (await notifySeller(env, "appo", it)) it.mailed = true;
    await env.KV.put("appo_list", JSON.stringify(list));
    if (!it.mailed && env.GH_TOKEN && env.GH_REPO) {
      await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/mail.yml/dispatches`, {
        method: "POST", headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "toukare-bot" },
        body: JSON.stringify({ ref: "main" }) }).catch(() => {});
    }
    return json({ ok: true, summary: it.summary, start: it.start, log: it.log.length });
  }
  if (url.pathname === "/assist/cloud/test") return json(await (await import("./extras.js")).cloudDryRun(env));
  if (url.pathname === "/assist/cloud") {
    if (req.method === "POST") return json(await setCloud(env, await req.json()));
    return json(await getCloud(env));
  }

  if (url.pathname === "/assist/toggle" && req.method === "POST") {
    const { pid } = await req.json();
    const enabled = await getJSON(env, "enabled", {});
    enabled[pid] = !enabled[pid]; // オフも false として残す(新マッチの自動オンで勝手に戻らないように)
    await env.KV.put("enabled", JSON.stringify(enabled));
    return json({ pid, on: !!enabled[pid] });
  }

  if (url.pathname === "/assist/persona") return knowledgePage(env, url);

  if (url.pathname === "/assist/slots") {
    if (req.method === "POST") {
      // { date: "2026-12-19", on: true } で候補に入れる/外す
      const { date, on } = await req.json();
      const picks = (await getJSON(env, "slot_picks", {})) || {};
      picks[date] = !!on;
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      for (const k of Object.keys(picks)) if (k < today) delete picks[k];
      await env.KV.put("slot_picks", JSON.stringify(picks));
      await env.KV.put("slot_picks_ver", String(Date.now()));
    }
    return json({ days: await calendarDays(env) });
  }

  if (url.pathname === "/assist/knowledge") {
    if (req.method === "PUT") return json({ ok: true, knowledge: await saveKnowledge(env, await req.json()) });
    return json(await getKnowledge(env));
  }

  if (url.pathname === "/assist/knowledge/refresh" && req.method === "POST") {
    await refreshPersona(env);
    return json({ ok: true });
  }

  if (url.pathname === "/assist/remember" && req.method === "POST") {
    // 画面から「覚えて」: 基本情報に1行足す
    const { text, section = "basic" } = await req.json();
    const k = await getKnowledge(env);
    (k.sections[section] = k.sections[section] || []).push({ text: String(text).trim().slice(0, 200), src: "me" });
    await env.KV.put("knowledge", JSON.stringify(k));
    return json({ ok: true });
  }

  if (url.pathname === "/assist/choice" && req.method === "POST") {
    await recordChoice(env, await req.json(), "safari");
    return json({ ok: true });
  }

  if (url.pathname === "/assist/alloff" && req.method === "POST") {
    // 間違えて押しても戻せるように、直前のオン/オフを取っておく
    const before = await env.KV.get("enabled");
    if (before && before !== "{}") await env.KV.put("enabled_backup", before);
    await env.KV.put("enabled", "{}");
    return json({ ok: true });
  }
  if (url.pathname === "/assist/alloff/undo" && req.method === "POST") {
    const b = await env.KV.get("enabled_backup");
    if (b) await env.KV.put("enabled", b);
    return json({ ok: !!b });
  }

  if (url.pathname === "/assist/draft" && req.method === "POST") {
    const body = await req.json();
    try {
      if (await (await import("./fast.js")).learning(env)) return json({ drafts: [], error: "いま過去のトークを学習中です。終わるまで少しお待ちください" }, 503);
      return json({ drafts: await makeDrafts(env, body) });
    } catch (e) {
      const msg = /abort|timeout/i.test(`${e.name} ${e.message}`) ? "時間がかかりすぎました。もう一度押してください"
        : /[ぁ-んァ-ン]/.test(e.message || "") ? e.message : "うまく作れませんでした(" + String(e.message || e).slice(0, 80) + ")。もう一度押してください";
      return json({ error: msg }, 500);
    }
  }

  // 本人がトークを開いた: 最後のメッセージを「もう見た」として覚える(裏で開いても既読が増えない人)
  if (url.pathname === "/assist/seen" && req.method === "POST") {
    const { pid, text } = await req.json();
    if (pid && text) await rememberSeen(env, String(pid), String(text));
    return json({ ok: true });
  }

  if (url.pathname === "/assist/sent" && req.method === "POST") {
    // 画面から送った文章も文体見本に足す
    const { text, pid } = await req.json();
    if (pid && text) await rememberSeen(env, pid, text);
    const samples = await getJSON(env, "style_samples", []);
    if (text && !samples.includes(text)) {
      samples.push(text);
      await env.KV.put("style_samples", JSON.stringify(samples.slice(-200)));
    }
    return json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}

// ---------- 返信案づくり(Python 側の drafts.py と同じ組み立て) ----------
function historyText(messages, limit = 40) {
  const lines = messages.slice(-limit).filter((m) => m.from !== "system")
    .map((m) => `${m.from === "me" ? "自分" : "相手"}: ${m.text}`);
  return lines.join("\n") || "(まだやり取りなし)";
}

export function rallies(messages) {
  let n = 0, prev = null;
  for (const m of messages) {
    if (m.from === "system") continue;
    if (prev === "them" && m.from === "me") n++;
    prev = m.from;
  }
  return n;
}

// 毎回ほぼ同じ部分(自分のプロフィールと文体見本)。プロンプトキャッシュで再利用して速くする
// ---------- 選んだ案から学ぶ ----------
// 3案のうちどれを選んだか / 選ばずに自分で書いたか / 選んだ後どう直したか を記録する
export async function recordChoice(env, c, via) {
  const list = (await getJSON(env, "choices", [])) || [];
  const clip = (a) => (Array.isArray(a) ? a : a ? [a] : []).map((x) => String(x).slice(0, 300)).slice(0, 3);
  list.push({
    at: Date.now(), via, pid: c.pid || "",
    context: (c.context || []).slice(-4).map((m) => ({ from: m.from === "me" ? "me" : "them", text: String(m.text || "").slice(0, 200) })),
    chosen: c.chosen ? clip(c.chosen) : null,
    others: (c.others || []).slice(0, 3).map(clip),
    sent: clip(c.sent),
  });
  await env.KV.put("choices", JSON.stringify(list.slice(-300)));
}

const norm = (a) => (a || []).join(" ｜ ");

export function choiceExamples(choices = [], n = 8) {
  const recent = choices.filter((c) => c.sent && c.sent.length).slice(-n);
  if (!recent.length) return "";
  return recent.map((c) => {
    const ctx = c.context.length ? c.context.map((m) => `${m.from === "me" ? "自分" : "相手"}「${m.text}」`).join(" → ") : "(最初の一通)";
    const lines = [`- 状況: ${ctx}`];
    if (c.chosen) {
      lines.push(`  選んだ案: ${norm(c.chosen)}`);
      if (norm(c.sent) !== norm(c.chosen)) lines.push(`  実際に送った(直した後): ${norm(c.sent)}`);
    } else {
      lines.push(`  どの案も選ばず、自分で書いて送った: ${norm(c.sent)}`);
    }
    if (c.others.length) lines.push(`  選ばなかった案: ${c.others.map(norm).join(" / ")}`);
    return lines.join("\n");
  }).join("\n");
}

export function stableBlock(samples = [], myProfile = "", knowledgeText = "", examples = "") {
  const knowledge = [myProfile || "", knowledgeText || ""].filter(Boolean).join("\n\n");
  return `# 本人のナレッジ(好きなもの・定番の答え・文体の癖。これを最優先で守る)
${knowledge || "(まだなし)"}

${examples ? `# 本人の案の選び方(最近)。選んだ案・直した後の文に寄せ、選ばなかった案の書き方は避ける\n${examples}\n\n` : ""}# 最近のメッセージ(文体の確認用。「｜」は続けて連投した区切り)
${samples.slice(-30).map((s) => "- " + s).join("\n") || "(まだなし)"}`;
}

export function buildPrompt({ partner = {}, messages = [], profile = "", samples = [], myProfile = "", slots = [], split = false }) {
  const real = messages.filter((m) => m.from !== "system");
  let task;
  if (!real.some((m) => m.from === "me")) {
    task = "まだ自分からメッセージを送っていません。プロフィールや写真から話題を拾った、最初の一通の案を3つ作ってください。";
  } else if (real.length && real[real.length - 1].from === "me") {
    task = "最後に送ったのは自分です。続けて送っても不自然でない、相手が返しやすい一言の案を3つ作ってください(催促にはしない。プロフィールから新しい話題を拾ってもよい)。";
  } else {
    task = "相手の最新メッセージへの返信案を3つ作ってください。";
  }
  return `# 相手
名前: ${partner.name || ""} / ${partner.age || ""}歳 / ${partner.sub || ""}

# 相手のプロフィール
${(profile || "(取得できず)").slice(0, 3000)}

${split ? "" : stableBlock(samples, myProfile) + "\n\n"}# このトークの履歴(古い順)
${historyText(messages)}

# 往復の回数
${rallies(messages)}往復

# 候補日(自分のカレンダーで空いている日)
${slots.length ? slots.join(", ") : "(取得できず。日程を出すときは「来週あたりどうですか」のようにぼかす)"}

# お願い
${task}`;
}

// 1案 = 送る順のメッセージの配列(1〜3通)
// 「｜」で区切って1つの文字列に入れてきた場合も、別々のメッセージに分ける(｜がそのまま送られないように)
const parts = (d) => (Array.isArray(d) ? d : [d]).filter((x) => typeof x === "string" && x.trim())
  .flatMap((x) => x.split(/\s*[｜|]\s*/)).map((x) => x.trim()).filter(Boolean).slice(0, 3);

// 返信案は「道具(tool)」として受け取る = 必ず決まった形の JSON で返ってくる
export const DRAFT_TOOL = {
  name: "submit_drafts",
  description: "返信案を提出する。各案は送る順のメッセージの配列(1〜3通)。",
  input_schema: {
    type: "object",
    properties: {
      drafts: { type: "array", minItems: 1, maxItems: 3,
        items: { type: "array", minItems: 1, maxItems: 3, items: { type: "string" } } },
    },
    required: ["drafts"],
  },
};

// 念のための後始末: どんな形で来ても、JSON の記号が画面に出ないようにする
const looksLikeJson = (t) => /[{}\[\]]|"drafts"|drafts\s*:/.test(t);

export function parseDrafts(raw) {
  if (raw && typeof raw === "object") {
    const d = Array.isArray(raw) ? raw : raw.drafts;
    if (Array.isArray(d)) return d.map(parts).filter((p) => p.length && !p.some(looksLikeJson)).slice(0, 3);
    return [];
  }
  const text = String(raw || "");
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try { return parseDrafts(JSON.parse(m[0])); } catch (_) { /* 下で救出 */ }
  }
  // 途中で切れた JSON などから、"…" の中身だけ拾う
  const quoted = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).filter((x) => x && x !== "drafts");
  if (quoted.length) return quoted.slice(0, 3).map((q) => [q.replace(/\\n/g, "\n").replace(/\\"/g, '"')]);
  return looksLikeJson(text) || !text.trim() ? [] : [[text.trim()]];
}

// 候補日 = カレンダーの空き(明日から10日)+ 画面でのチェックの付け外し
export async function calendarDays(env) {
  const days = (await getJSON(env, "cal_days", [])) || [];
  const picks = (await getJSON(env, "slot_picks", {})) || {};
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return days.filter((d) => d.date > today).map((d) => ({ ...d, picked: d.date in picks ? !!picks[d.date] : !!d.free }));
}

async function currentSlots(env, ctx) {
  const days = await calendarDays(env);
  if (!days.length) return ctx.slots || [];
  return days.filter((d) => d.picked).map((d) => `${d.label} ${d.slot}`);
}

const lastKey = (messages = []) => {
  const real = messages.filter((m) => m.from !== "system");
  return real.length ? `${real[real.length - 1].id}:${real.length}` : "first";
};

// 作った案は「相手ID+最後のメッセージ」で覚えておき、同じ状況ならすぐ返す
export async function cachedDrafts(env, pid, messages) {
  if (!pid) return null;
  const c = await getJSON(env, `draft_cache:${pid}`);
  const ver = (await env.KV.get("slot_picks_ver")) || "0";
  if (c && c.key === lastKey(messages) && c.ver === ver && Date.now() - c.at < 12 * 3600 * 1000) {
    const clean = parseDrafts(c.drafts); // 古い壊れた案が残っていても出さない
    return clean.length ? clean : null;
  }
  return null;
}

async function rememberSeen(env, pid, text) {
  const known = (await getJSON(env, "known_last", {})) || {};
  const t = text.slice(0, 200);
  if (known[pid] === t) return;
  known[pid] = t;
  await env.KV.put("known_last", JSON.stringify(known)).catch(() => {});
}

// 敬語/タメ口は相手に合わせる(全部の文づくりに入れる)
// ログイン待ちの状態(30分より古いものは、処理が止まったとみなして出さない)
async function loginWait(env) {
  const v = await env.KV.get("login_wait");
  if (!v) return null;
  try { const w = JSON.parse(v); return Date.now() - (w.at || 0) < 1800e3 ? w : null; } catch (e) { return null; }
}

export const TONE_RULE = "敬語とタメ口: 最初は敬語。相手のメッセージがタメ口(「〜だよ」「〜してる？」など語尾が崩れている)になったら、こちらもタメ口に切り替える。相手が敬語のうちは敬語のまま。\n語尾をくり返さない: 自分の直近のメッセージや、連投の中で同じ語尾・同じ言い回し(例:「〜とかどうですか？」を何度も)を続けない。「〜はどうですか？」「〜とかどうかな？」「〜からとか！」「〜も良さそう！」「〜いけたりしますか？」のように毎回変える。機械っぽさが一番出るところなので必ず守る。\n「(笑)」は本人がふだん使うので使ってよい。ただし冗談やおどけでない文(日時・集合場所の確認、誘いの決めの一文、真面目な質問や返事)には付けない。例: 「表参道駅集合で大丈夫ですか？(笑)」は不自然なのでダメ。";

// LINE 交換のタイミング(早すぎると「誰だっけ」になり、遅すぎると当日の連絡が不便)
// アポに向けてギアを上げる(ただし流れは自然に)
export const APPO_RULE = "アポに向かう: 目的はデートの約束を取ること。だらだら雑談を続けない。\n"
  + "誘うきっかけ(食べ物・カフェ・お酒・お店・休日の過ごし方・相手が「行ってみたい」と言った話・好意的な反応)が出たら、その返信で自然に誘う。例: カフェの話なら「〇〇(アポのエリア)にいいカフェあるんで今度行きましょう」。話の流れを切って唐突に誘ったり、急に距離を詰めたり、性的なことを匂わせたりはしない。今の話題から一歩進めるだけにする。\n"
  + "お店と場所はこちらが決めて連れていく。相手におすすめの店やエリアを聞かない、相手にお店を決めさせない、相手の家の近くのお店を聞き出さない。\n"
  + "返信は基本1通(多くても2通)。相手が何通か送ってきても全部の話題に答えなくてよい。アポにつながる話題だけ拾って短く返す。\n"
  + "相手が乗り気でない・断られたときは押し付けず、軽く受け流して日を改める。";
export const areaRule = (area) => area
  ? `アポの場所: 基本は ${area} のエリアに誘う(文脈に合わせて呼び方を使い分ける)。相手の住まいから遠すぎる、または相手がほかの場所に強いこだわりがある場合だけ、例外として相手に寄せてよい。`
  : "アポの場所: 自分の行きつけのエリアに誘う(相手に決めさせない)。";
export const LINE_RULE = "LINE交換: 会う日時とお店(場所)が決まるまでは自分から言い出さない。決まったら、次の返信で一度だけ「当日連絡とりやすいようにLINE交換しませんか？」と軽く提案する。相手から聞かれたら、いつでも応じる。\n集合時間: 時間を提案するときは30分単位(19:00、19:30 など)にする。本人のナレッジや数字に「提案した集合時間」の傾向があれば、その時間帯を優先して提案する。";
// 会う段取りの質問(日時・お店・待ち合わせ)
export const SCHED = /何時|何日|いつ|空いて|あいて|日程|候補|お店|どこで|どこに|どこか|待ち合わせ|予約|集合|曜日|時から|時間/;

const NUDGE_SYSTEM = `あなたは、マッチングアプリ「東カレデート」を使っている男性ユーザー本人のための返信アシスタントです。
本人が最後にメッセージを送ってから、相手の返信が2日以上ありません。相手が返し忘れているだけかもしれないので、
「軽い追いメッセージ」を1つだけ作ります。

守ること:
- 催促・責める感じ・「返信まだかな？」のような直接的な言い方は絶対にしない。
- 新しい軽い話題や、前の話題の続きで、相手が気軽に返せる一言にする(1〜2文、短く)。
- 本人の普段の口調・長さ・絵文字の使い方を真似る。1〜2通。
- ${TONE_RULE}
- 過去に送った追いメッセージと似た言い回しにしない。
- 本人の事実(予定・仕事など)を勝手に作らない。
- 答えは必ず submit_drafts ツールで、案は1つだけ返す。`;

// マッチ直後の1通目のあとに添える、相手のプロフィールに触れた一言
export async function makeOpenerLine(env, partner, profile) {
  const samples = (await getJSON(env, "style_samples", [])) || [];
  const text = `# 相手のプロフィール\n${String(profile || "").slice(0, 2500) || "(なし)"}\n\n`
    + `# 自分の普段のメッセージ(文体見本)\n${samples.slice(-20).map((x) => "- " + x).join("\n") || "(まだなし)"}`;
  const mdl = await pickModel(env, true);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(20000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: mdl, max_tokens: 300,
      system: "マッチングアプリ「東カレデート」で、男性本人がマッチ直後に送る挨拶(「マッチ嬉しいです。名前と言います。よろしくお願いします！」)のすぐあとに続ける一言を作ります。"
        + "相手のプロフィールの具体的な内容(趣味・好きなもの・休日など)に1つだけ触れて、気軽に答えられる短い質問で終わる1文にします。"
        + "本人の普段の口調と絵文字の使い方を真似ます。名乗りや挨拶は繰り返さない。本人の事実を勝手に作らない。"
        + "答えは必ず submit_drafts ツールで、1案・1通だけ返す。",
      tools: [DRAFT_TOOL], tool_choice: { type: "auto" }, messages: [{ role: "user", content: text }] }),
  });
  if (!r.ok) return "";
  const data = await r.json();
  await recordCost(env, mdl, data.usage, "opener");
  const use = data.content.find((b) => b.type === "tool_use");
  const d = use ? parseDrafts(use.input) : [];
  return (d[0] && d[0][0]) || "";
}

// 返信が止まっている相手への追いメッセージ案(1案)
export async function makeNudge(env, partner, messages, past = []) {
  const samples = (await getJSON(env, "style_samples", [])) || [];
  const hist = messages.filter((m) => m.from !== "system").slice(-30)
    .map((m) => `${m.from === "me" ? "自分" : "相手"}: ${String(m.text || "").slice(0, 200)}`).join("\n");
  const text = `# 相手\n${partner.name || ""} ${partner.age ? partner.age + "歳" : ""} ${partner.sub || ""}\n\n`
    + `# 自分の普段のメッセージ(文体見本)\n${samples.slice(-30).map((x) => "- " + x).join("\n") || "(まだなし)"}\n\n`
    + `# 以前この相手に送った追いメッセージ(これと似せない)\n${past.map((x) => "- " + x).join("\n") || "(なし)"}\n\n`
    + `# このトークの履歴(古い順)\n${hist}`;
  const mdl = await pickModel(env, true);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(25000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: mdl, max_tokens: 600, system: NUDGE_SYSTEM,
      tools: [DRAFT_TOOL], tool_choice: { type: "auto" }, messages: [{ role: "user", content: text }] }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  await recordCost(env, mdl, data.usage, "nudge");
  const use = data.content.find((b) => b.type === "tool_use");
  const drafts = use ? parseDrafts(use.input) : parseDrafts(data.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  return drafts[0] || null;
}

export const appoName = (a) => String(a.realName || a.name || "").replace(/さん$/, "").trim() || "相手";
// メールなどに出す名前: 「リリ(美咲)」のように、表示名のあとに相手が名乗った名前
export const appoDisplay = (a) => {
  const n = String(a.name || "").replace(/さん$/, "").trim(), r = String(a.realName || "").replace(/さん$/, "").trim();
  return n && r && n !== r ? `${n}(${r})` : n || r || "相手";
};
// 押すと相手のプロフィールが開くリンク(トーク画面を開いて、ツールがプロフィールを開く)
export const profileUrl = (pid) => `https://tokyo-calendar-date.jp/friend/chat/${pid || ""}#ta-profile`;
// Googleカレンダーに「アポ」の予定(3時間)を1タップで入れるリンク
export function calendarLink(a) {
  const m = String(a.start || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return "";
  const st = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const f = (t) => new Date(t).toISOString().replace(/[-:]/g, "").slice(0, 15);
  // 予定の名前は「美咲アポ」のように(アプリ名は入れない)。トークで名乗っていなければ、アプリでの表示名(例: Y)
  const q = new URLSearchParams({ action: "TEMPLATE", text: `${appoName(a)}アポ`, dates: `${f(st)}/${f(st + 3 * 3600e3)}`, ctz: "Asia/Tokyo",
    details: `${a.summary || ""}\nプロフィール: ${profileUrl(a.pid)}`, location: a.place || "" });
  return `https://calendar.google.com/calendar/render?${q}`;
}

// ---------- アポ(デートの日時)が決まったかを見る ----------
// 日時の話が出ているトークだけ、安いモデルで「日にちと時間が、お互いに合意して決まったか」を判定する
export const APPO_HINT = /\d{1,2}[\/月]\d{1,2}|\d{1,2}時|\d{1,2}:\d{2}|曜|今日|明日|明後日|今週|来週|週末|土日|日程|空いて|予定|楽しみ|よろしくお願いします|決まり|了解|OK|おけ/;
const APPO_TOOL = {
  name: "submit_appo",
  description: "デートの約束が決まったかどうかを返す",
  input_schema: { type: "object", properties: {
    booked: { type: "boolean", description: "日にちと時間の両方が、自分と相手の双方の合意で決まっていれば true。候補を出しただけ・相手の返事待ち・あいまいなら false" },
    date: { type: "string", description: "決まった日(例: 12/29(火))。わからなければ空" },
    time: { type: "string", description: "集合時間(例: 19:30)。わからなければ空" },
    name: { type: "string", description: "トークの中で相手が自分から名乗った名前(例: 美咲)。名乗っていなければ空" },
    start: { type: "string", description: "開始日時を 2026-12-29T19:30 の形で(日本時間)。日にちと時間が決まっていれば必ず入れる" },
    place: { type: "string", description: "場所やお店(例: 渋谷・恵比寿のカフェ)。未定なら空" },
    summary: { type: "string", description: "一行のまとめ。日にち・時間・場所を必ず入れる(例: 12/29(火)19:30〜 渋谷で飲み)" },
  }, required: ["booked", "date", "time", "start", "place", "summary"] },
};
export async function detectAppo(env, partner, messages) {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const hist = messages.filter((m) => m.from !== "system").slice(-12)
    .map((m) => `${m.from === "me" ? "自分" : "相手"}: ${String(m.text || "").slice(0, 200)}`).join("\n");
  const mdl = await pickModel(env, true);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    signal: AbortSignal.timeout(20000),
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: mdl, max_tokens: 300,
      system: `マッチングアプリのトークを読み、デートの約束(日にちと時間)が双方の合意で決まったかを判定する。今日は ${today}。必ず submit_appo ツールで答える。`,
      tools: [APPO_TOOL], tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `相手: ${partner.name || ""}\n\n${hist}` }] }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  await recordCost(env, mdl, data.usage, "appo");
  const use = data.content.find((b) => b.type === "tool_use");
  return use && use.input && use.input.booked ? fillAppo(use.input, messages) : null;
}

// AI が時間を取りこぼしたときの保険: トークの文面から日にちと時間を拾って、開始日時とまとめを埋める
export function fillAppo(a, messages, now = Date.now()) {
  a = { ...a };
  const texts = (messages || []).filter((m) => m.from !== "system").slice(-12).map((m) => String(m.text || "")).reverse();
  const z2 = (n) => String(n).padStart(2, "0");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(a.start || "")) {
    for (const t of texts) {
      const d = t.match(/(\d{1,2})[\/月](\d{1,2})日?/);
      const h = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})/) || t.match(/(\d{1,2})\s*時(半)?/);
      if (!d || !h) continue;
      const mo = +d[1], da = +d[2];
      const hh = +h[1] + (+h[1] < 12 && /夜|夕方|午後/.test(t) ? 12 : 0);
      const mm = h[2] === "半" ? 30 : h[2] && /^\d+$/.test(h[2]) ? +h[2] : 0;
      const j = new Date(now + 9 * 3600e3);
      let y = j.getUTCFullYear();
      if (mo < j.getUTCMonth() + 1 - 1) y++; // 12月に「1/4」なら来年
      a.start = `${y}-${z2(mo)}-${z2(da)}T${z2(hh)}:${z2(mm)}`;
      if (!a.time) a.time = `${hh}:${z2(mm)}`;
      if (!a.date) a.date = `${mo}/${da}`;
      break;
    }
  }
  if (!a.time && /T(\d{2}):(\d{2})/.test(a.start || "")) a.time = a.start.match(/T(\d{2}:\d{2})/)[1];
  // まとめには必ず日時と場所を入れる
  if (a.time && !String(a.summary || "").includes(a.time.replace(/^0/, "").split(":")[0])) {
    a.summary = [a.date, a.time && `${a.time}〜`, a.place].filter(Boolean).join(" ");
  }
  return a;
}

export async function makeDrafts(env, { pid, partner, messages, profile, photo, fresh, model, auto }) {
  const lastThem = (messages || []).filter((m) => m.from === "them").pop();
  const sched = !!lastThem && SCHED.test(lastThem.text || "");
  if (!fresh && !sched) { // 日程の話は、カレンダーが変わっているかもしれないので作り直す
    const hit = await cachedDrafts(env, pid, messages);
    if (hit) return hit;
  }
  const ctx = await getJSON(env, "assist_ctx", {});
  if (!ctx.system) throw new Error("準備中です。少し待ってからもう一度押してください");
  // 日程の話のときは、Google カレンダーを今読み直して候補日を最新にする(さっき入った予定とかぶらないように)
  if (sched) {
    const { refreshCalendar } = await import("./calendar.js");
    await refreshCalendar(env).catch(() => false);
  }
  const samples = await getJSON(env, "style_samples", []);
  const notes = pid ? ((await getJSON(env, `notes:${pid}`, [])) || []) : [];
  const noteBlock = notes.length ? "\n\n# この相手について、本人(あなたが代わりに書いている男性)からの指示(付箋)。最優先で従う\n"
    + notes.map((n) => `- ${n.quote ? `「${n.quote}」のところで: ` : ""}${n.text}`).join("\n") : "";
  const text = buildPrompt({ partner, messages, profile, slots: await currentSlots(env, ctx), split: true }) + noteBlock;
  const system = [
    { type: "text", text: ctx.system },
    { type: "text", text: stableBlock(samples, ctx.my_profile, renderKnowledge(await getKnowledge(env), ctx.stats || ""),
      (await getJSON(env, "choice_examples", "")) || ""),
      cache_control: { type: "ephemeral" } },
  ];
  const useModel = model || (await pickModel(env, !!auto));
  const link = (await env.KV.get("line_link")) || "";
  const area = ((await env.KV.get("appo_area")) || env.APPO_AREA || "").trim();
  const lineLink = link ? `\n相手がLINE交換に応じたら、この友だち追加リンクを送る: ${link}(最初に「東カレの〇〇です」と送ってね、と一言添える)` : "\n相手がLINE交換に応じたら、自分のLINEのIDやリンクは書かず「IDかQR送ってもらえますか？」と聞く。";
  const call = async (withPhoto) => {
    const content = [];
    if (withPhoto && photo) content.push({ type: "image", source: { type: "url", url: photo } });
    content.push({ type: "text", text: text + "\n\n" + TONE_RULE + "\n" + APPO_RULE + "\n" + areaRule(area) + "\n" + LINE_RULE + lineLink + "\n答えは必ず submit_drafts ツールで返してください。" });
    return fetch("https://api.anthropic.com/v1/messages", {
      signal: AbortSignal.timeout(25000), // 固まったら25秒で打ち切って「もう一度」を出す
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: useModel, max_tokens: 1500, system,
        tools: [DRAFT_TOOL], tool_choice: { type: "auto" },
        messages: [{ role: "user", content }] }),
    });
  };
  let r = await call(true);
  if (r.status === 400 && photo) r = await call(false); // 写真が読めないときは文章だけで
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    console.log("Claude API error", r.status, t.slice(0, 300));
    if (/credit balance/i.test(t)) throw new Error("Claude の残高が足りません。console.anthropic.com の Billing でチャージしてください");
    if (r.status === 401) throw new Error("Claude の API キーが使えません。キーを作り直して設定し直してください");
    if (r.status === 429) throw new Error("Claude の利用上限に当たりました。少し待つか、上限を上げてください");
    if (r.status === 529 || r.status >= 500) throw new Error("Claude が混み合っています。少し待ってもう一度押してください");
    let why = "";
    try { why = JSON.parse(t).error.message || ""; } catch (e) {}
    throw new Error(`Claude からエラーが返りました(${r.status} ${why.slice(0, 120)})`);
  }
  const data = await r.json();
  await recordCost(env, useModel, data.usage, auto ? "auto" : "draft");
  const use = data.content.find((b) => b.type === "tool_use");
  const drafts = use ? parseDrafts(use.input) : parseDrafts(data.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  if (!drafts.length) throw new Error("案をうまく作れませんでした。もう一度押してください");
  if (pid && drafts.length) {
    const ver = (await env.KV.get("slot_picks_ver")) || "0";
    await env.KV.put(`draft_cache:${pid}`, JSON.stringify({ key: lastKey(messages), ver, drafts, at: Date.now() }),
      { expirationTtl: 86400 }).catch(() => {}); // 上限の日でも案は返す
  }
  return drafts;
}

// ---------- ナレッジの確認・編集ページ ----------
async function refreshPersona(env) {
  // GitHub のトークンがなくても、次の定期チェック(3時間ごと)でまとめ直す印を付けておく
  await env.KV.put("persona_request", "1");
  if (!env.GH_TOKEN) return;
  await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/check.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "toukare-bot" },
    body: JSON.stringify({ ref: "main", inputs: { notify: "0", persona: "1" } }),
  }).catch(() => {});
}

