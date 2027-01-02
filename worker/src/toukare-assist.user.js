// ==UserScript==
// @name         トーカレアシスタント
// @description  東カレのウェブ版に返信案とオン/オフのスイッチを足す
// @version      2.0.0
// @updateURL    __WORKER__/assist/toukare-assist.user.js?t=__TOKEN__
// @downloadURL  __WORKER__/assist/toukare-assist.user.js?t=__TOKEN__
// @match        https://tokyo-calendar-date.jp/*
// @grant        GM.xmlHttpRequest
// @connect      workers.dev
// @run-at       document-end
// @noframes
// ==/UserScript==

(function () {
  "use strict";
  // アシスタントの不具合で東カレの画面を壊さないよう、エラーは表に出さず握りつぶす
  window.addEventListener("unhandledrejection", (e) => {
    if (String(e.reason && e.reason.stack || "").includes("assist")) e.preventDefault();
  });
  const WORKER = "__WORKER__";
  const TOKEN = "__TOKEN__";
  const GOLD = "#B08D57";

  // ---------- アシスタントが動いている目印(画面のふちを金色で囲む) ----------
  // 公式アプリと見分けがつくように。タップの邪魔はしない
  try {
    const frame = document.createElement("div");
    frame.id = "ta-frame";
    // どの端末でも同じ見え方になるよう、線は画面の上側だけに描く。
    // 下のツールバーやホームバーの幅は端末ごとに違うので、そこには届かせない(高さは「ツールバーを除いた画面」の70%)。
    // 左右の線は途中から下に向かってすっと消える。
    frame.style.cssText = "position:fixed;top:0;left:0;right:0;height:70vh;height:70svh;pointer-events:none;z-index:2147483646;"
      + "box-shadow:inset 0 3px 0 0 #C9A45C,inset 3px 0 0 0 #C9A45C,inset -3px 0 0 0 #C9A45C,inset 0 14px 14px -10px rgba(201,164,92,.55);"
      + "animation:taGlow 3s ease-in-out infinite;"
      + "-webkit-mask-image:linear-gradient(to bottom,#000 0,#000 50%,transparent 100%);"
      + "mask-image:linear-gradient(to bottom,#000 0,#000 50%,transparent 100%)";
    const st = document.createElement("style");
    st.textContent = "@keyframes taGlow{0%,100%{opacity:1}50%{opacity:.55}}@media (prefers-reduced-motion:reduce){#ta-frame{animation:none!important}}";
    document.head.appendChild(st);
    (document.body || document.documentElement).appendChild(frame);
  } catch (e) {}

  // ---------- ホーム画面に置いたときのアイコンと名前 ----------
  // 「ホーム画面に追加」で、東カレAIのアイコンと名前になるようにする
  try {
    document.querySelectorAll('link[rel="apple-touch-icon"],link[rel="apple-touch-icon-precomposed"],link[rel="manifest"],meta[name="apple-mobile-web-app-title"]').forEach((el) => el.remove());
    const icon = document.createElement("link");
    icon.rel = "apple-touch-icon";
    icon.href = WORKER + "/assist/icon.png";
    const title = document.createElement("meta");
    title.name = "apple-mobile-web-app-title";
    title.content = "東カレAI";
    document.head.append(icon, title);
  } catch (e) {}

  // ---------- 通信 ----------
  function api(path, body) {
    const opts = {
      method: body ? "POST" : "GET",
      url: WORKER + path,
      headers: { "Content-Type": "application/json", "X-Assist-Token": TOKEN },
      data: body ? JSON.stringify(body) : undefined,
    };
    if (typeof GM !== "undefined" && GM.xmlHttpRequest) {
      return new Promise((resolve, reject) => {
        GM.xmlHttpRequest(Object.assign({}, opts, {
          onload: (r) => {
            try {
              const d = JSON.parse(r.responseText);
              r.status >= 400 ? reject(new Error(d.error || r.status)) : resolve(d);
            } catch (e) { reject(new Error("応答を読めませんでした")); }
          },
          onerror: () => reject(new Error("通信できませんでした")),
          ontimeout: () => reject(new Error("時間切れ")),
          timeout: 60000,
        }));
      });
    }
    return fetch(opts.url, { method: opts.method, headers: opts.headers, body: opts.data })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || r.status);
        return d;
      });
  }

  // ---------- 見た目 ----------
  const css = document.createElement("style");
  css.textContent = `
    .ta-pill{position:relative;touch-action:manipulation;display:inline-block;margin-left:6px;padding:1px 7px;border-radius:10px;font-size:10px;line-height:16px;
      border:1px solid ${GOLD};color:${GOLD};background:transparent;vertical-align:middle;cursor:pointer}
    .ta-pill.on{background:${GOLD};color:#fff}
    .ta-timer{display:inline-block;margin-left:6px;padding:0 6px;border-radius:10px;font-size:10px;line-height:16px;vertical-align:middle;
      color:#7a5c22;background:#f3ead8;font-variant-numeric:tabular-nums;white-space:nowrap}
    .ta-new{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:10px;font-size:10px;line-height:16px;background:#e8f5e9;color:#2e7d32;vertical-align:middle}
    .ta-bell{margin-left:4px;font-size:11px}
    /* 一覧の上の操作バー: 文字は切らない。入りきらない時はボタン単位できれいに2行目へ */
    #ta-top{position:sticky;top:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 8px;
      background:#fffaf1;border-bottom:1px solid #e6dcc8;font-size:11px;color:#888}
    #ta-top button{flex:0 0 auto;border:1px solid ${GOLD};background:#fff;color:${GOLD};border-radius:12px;padding:2px 8px;
      font-size:12px;line-height:18px;white-space:nowrap}
    .ta-pill::after{content:"";position:absolute;inset:-10px -8px} /* 見た目はそのまま、押せる範囲だけ広く */
    #ta-top .ta-upd{flex:0 0 auto;margin-left:auto;white-space:nowrap}
    [id^="ta-"] button,[class^="ta-"] button,button[class^="ta-"]{touch-action:manipulation}
    #ta-top .ta-stats{flex:1 1 auto;min-height:40px;font-size:14px;font-weight:bold;border-radius:20px;touch-action:manipulation}
    #ta-top button.on{background:${GOLD};color:#fff}
    #ta-top .ta-off{border-color:#ccc;color:#999}
    #ta-drop{position:sticky;z-index:19;background:#fffaf1;border-bottom:1px solid #e6dcc8;box-shadow:0 4px 10px rgba(0,0,0,.08);
      max-height:60vh;overflow-y:auto;padding-bottom:6px}
    @media (max-width:360px){#ta-top button{padding:2px 6px;font-size:11px}#ta-top{gap:4px}}
    .ta-hint{font-size:11px;color:${GOLD};background:#fff;border-radius:10px;padding:2px 8px;box-shadow:0 1px 4px rgba(0,0,0,.15)}
    /* 普段はメッセージに一切かぶらない: 入力欄の左に小さな ✨ だけ。押したときだけ下からシートが出る */
    #ta-go{position:absolute;left:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;border:none;border-radius:16px;
      background:${GOLD};color:#fff;font-size:15px;line-height:32px;padding:0;z-index:3}
    #ta-go.ready::after{content:"";position:absolute;top:2px;right:2px;width:7px;height:7px;border-radius:4px;background:#4caf50;border:1px solid #fff}
    #ta-panel{display:none;position:fixed;left:0;right:0;bottom:46px;z-index:50;font-size:13px;color:#333;background:#fffaf1;
      border-top:1px solid #e6dcc8;max-height:55vh;overflow-y:auto;-webkit-overflow-scrolling:touch;box-shadow:0 -2px 8px rgba(0,0,0,.08)}
    #ta-panel.open{display:block;max-height:45vh}
    #ta-panel.mini{display:block;max-height:none;overflow:hidden}
    #ta-panel.mini #ta-bar,#ta-panel.mini #ta-list{display:none}
    #ta-mini{display:none;padding:7px 12px;font-size:12px;color:#6d5631;text-align:center}
    #ta-panel.mini #ta-mini{display:block}
    #ta-bar{display:flex;align-items:center;gap:6px;padding:6px 10px;position:sticky;top:0;background:#fffaf1}
    #ta-bar button{border:1px solid #e6dcc8;background:#fff;color:#6d5631;border-radius:14px;padding:3px 9px;font-size:12px}
    #ta-auto{background:#fff}
    #ta-auto.on{background:${GOLD}}
    #ta-close{border:none!important;background:transparent!important;color:#999!important;margin-left:auto;font-size:16px!important}
    .ta-day{display:flex;align-items:center;gap:8px;margin:0 10px;padding:8px 4px;border-bottom:1px solid #f0e8da;font-size:14px}
    .ta-day input{width:20px;height:20px;accent-color:${GOLD}}
    .ta-day .busy{font-size:11px;color:#c0392b;margin-left:auto}
    .ta-day .free{font-size:11px;color:#2e7d32;margin-left:auto}
    .ta-card{margin:0 10px 8px;padding:9px 11px;background:#fff;border:1px solid #e6dcc8;border-radius:10px;line-height:1.5;white-space:pre-wrap}
    .ta-card:active{background:#f3ebdd}
    .ta-note{padding:2px 12px 8px;font-size:11px;color:#999}
  `;
  document.head.appendChild(css);

  const path = location.pathname;
  let state = { enabled: {}, nudge: [], fresh: [] };
  const loadState = () => api("/assist/state").then((s) => (state = s)).catch(() => {});

  // ---------- アップデートのバナー(新しい版があるときだけ) ----------
  function updateBanner() {
    const u = state.update;
    let b = document.getElementById("ta-update");
    if (!u) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement("div");
      b.id = "ta-update";
      b.style.cssText = "position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99999;background:#1d1d1d;color:#f3dfa8;"
        + "border:1px solid #B08D57;border-radius:12px;padding:10px 12px;font-size:13px;display:flex;align-items:center;gap:8px;box-shadow:0 4px 14px rgba(0,0,0,.3)";
      document.body.appendChild(b);
    }
    if (u.approved) {
      b.innerHTML = '<span style="flex:1">✅ アップデートを予約しました。3時間以内に自動で新しくなります</span><button style="background:none;border:0;color:#aaa;font-size:16px">×</button>';
      b.querySelector("button").onclick = () => b.remove();
      return;
    }
    b.innerHTML = '<span style="flex:1">🆕 新しいバージョンがあります</span><button id="ta-up-go" style="background:#B08D57;color:#fff;border:0;border-radius:8px;padding:6px 10px;font-size:13px;font-weight:bold">アップデートする</button><button id="ta-up-x" style="background:none;border:0;color:#aaa;font-size:16px">×</button>';
    b.querySelector("#ta-up-x").onclick = () => b.remove();
    b.querySelector("#ta-up-go").onclick = (e) => {
      e.target.textContent = "…";
      api("/assist/update", {}).then(() => { u.approved = true; updateBanner(); }).catch(() => { e.target.textContent = "もう一度"; });
    };
  }
  // ---------- このツールのボタンは、どこに置いても確実に押せるようにする(全体の仕組み) ----------
  // 東カレの画面はスクロールを独自の部品(iScroll)で動かしていて、その部品が画面全体の「指が触れた」を先に受け取り、
  // ふつうの「押された(click)」を止めてしまうことがある。このツールの部品(class か id が ta- で始まるもの)の上で
  // 指が触れたときは、その知らせをスクロールの部品に渡さない。これで、あとから足すボタンも全部ふつうに押せる
  const TA_UI = '[id^="ta-"],[class^="ta-"],[class*=" ta-"]';
  const guardTap = (e) => { const t = e.target; if (t && t.closest && t.closest(TA_UI)) e.stopPropagation(); };
  for (const type of ["touchstart", "pointerdown", "mousedown", "MSPointerDown"]) document.addEventListener(type, guardTap, { capture: true, passive: true });

  // ---------- タップを確実に拾う ----------
  // 東カレの一覧・トーク画面はスクロールの部品(iScroll)が指の動きを先に取ってしまい、ふつうの click が届かないことがある
  // (「何回押しても反応しない」の原因)。ボタンで指が触れたらスクロールの部品に渡さず、指を離した瞬間に1回だけ動かす
  function onTap(el, fn) {
    let sx = 0, sy = 0, st = 0, last = 0;
    el.addEventListener("touchstart", (e) => { e.stopPropagation(); const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
    el.addEventListener("touchend", (e) => {
      const t = e.changedTouches[0];
      if (e.touches.length || Math.hypot(t.clientX - sx, t.clientY - sy) > 12 || Date.now() - st > 800) return; // スクロールや長押しは無視
      e.preventDefault(); e.stopPropagation();
      last = Date.now(); fn(e);
    }, { passive: false });
    el.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (Date.now() - last < 800) return; // 指で押した直後に届く click は二重にしない
      fn(e);
    }, true);
  }

  loadState().then(() => { updateBanner(); learnOverlay(); loginBox(); appoBanner(); welcomeBack(); });

  // ---------- アポが決まったお知らせ(1件につき1回だけ) ----------
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // ---------- おかえりカード: 前に開いてから、AI が見えないところでやったこと ----------
  function welcomeBack() {
    if (/^\/friend\/chat\//.test(location.pathname) || document.getElementById("ta-welcome")) return; // トークの中では出さない
    let seen = 0; try { seen = +localStorage.getItem("ta_seen_at") || 0; } catch (e) {}
    const now = Date.now();
    const mark = () => { try { localStorage.setItem("ta_seen_at", String(Date.now())); } catch (e) {} };
    if (!seen) { mark(); return; } // 初めては基準の時刻を覚えるだけ
    if (now - seen < 20 * 60e3) { mark(); return; } // 20分以内に開き直しただけなら出さない
    api("/assist/since?t=" + seen).then((r) => {
      mark();
      if (!r || (!r.msgs && !r.matches && !(r.appos || []).length)) return;
      const ago = (() => { const m = Math.round((now - seen) / 60e3); return m < 60 ? `${m}分` : m < 1440 ? `${Math.round(m / 60)}時間` : `${Math.round(m / 1440)}日`; })();
      const box = document.createElement("div");
      box.id = "ta-welcome";
      box.style.cssText = "position:fixed;left:10px;right:10px;bottom:calc(env(safe-area-inset-bottom,0px) + 70px);z-index:99996;background:linear-gradient(160deg,#1c1813,#0e0d0b);color:#f3e7c9;"
        + "border:1px solid #B08D57;border-radius:16px;padding:14px 40px 14px 16px;box-shadow:0 10px 30px rgba(0,0,0,.5);font-size:14px;line-height:1.5;max-width:520px;margin:0 auto";
      const stat = (n, label) => `<div style="flex:1;min-width:0;text-align:center"><b style="display:block;font-size:26px;color:#e8c88e;font-variant-numeric:tabular-nums">${n}</b><span style="font-size:11px;color:#bba98a">${label}</span></div>`;
      const ap = (r.appos || []).length;
      box.innerHTML = `<div style="font-size:12px;color:#bba98a">おかえりなさい。前回(${ago}前)から、AI がやったこと</div>`
        + `<div style="display:flex;gap:6px;margin:10px 0 8px">${stat(r.msgs, "通 返信")}${stat(r.people, "人と やり取り")}${stat(r.matches, "人 新マッチ")}${ap ? stat(ap, "件 アポ") : ""}</div>`
        + (r.minutes ? `<div style="font-size:12px;color:#d9c8a6">⏱ メッセージを考える時間 約${r.minutes}分ぶんを代わりにやりました</div>` : "")
        + (() => { // この7日間の合計(大きな数字で、ふだんの働きぶりを見せる)
          const w = r.week || {};
          if (!w.msgs && !w.likes && !w.matches) return "";
          const big = (n, label) => `<div style="flex:1;min-width:0;text-align:center"><b style="display:block;font-size:22px;color:#fff;font-variant-numeric:tabular-nums">${Number(n || 0).toLocaleString()}</b><span style="font-size:11px;color:#bba98a">${label}</span></div>`;
          const hrs = w.minutes >= 600 ? `約${Math.round(w.minutes / 60)}時間` : w.minutes >= 60 ? `約${Math.round(w.minutes / 6) / 10}時間` : `約${w.minutes || 0}分`;
          return `<div style="margin-top:10px;padding:10px 8px 8px;border-radius:12px;background:rgba(176,141,87,.14)"><div style="font-size:11px;color:#bba98a;text-align:center">この7日間の合計</div>`
            + `<div style="display:flex;gap:4px;margin-top:4px">${big(w.msgs, "通 AIが返信")}${big(w.likes, "人に いいね")}${big(w.matches, "人と マッチ")}${w.appos ? big(w.appos, "件 アポ") : ""}</div>`
            + (w.minutes ? `<div style="font-size:11px;color:#d9c8a6;text-align:center;margin-top:4px">メッセージを考える時間 ${hrs}ぶんを節約</div>` : "") + `</div>`;
        })()
        + (r.latest || []).map((l) => `<div style="margin-top:6px;font-size:12px;color:#cfc2a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">🤖 ${esc(l.name || "")}さんへ「${esc(l.text)}」</div>`).join("")
        + `<a class="ta-wb-go" href="${WORKER}/assist/autolog?t=${TOKEN}" style="display:block;margin-top:10px;text-align:center;background:#B08D57;color:#fff;border-radius:20px;padding:10px;font-weight:700;text-decoration:none;min-height:44px;box-sizing:border-box">AI が送ったメッセージを見る</a>`
        + '<button aria-label="閉じる" style="position:absolute;right:6px;top:4px;background:none;border:0;color:#999;font-size:22px;min-width:36px;min-height:36px">×</button>';
      box.querySelector("button").onclick = () => box.remove();
      document.body.appendChild(box);
      setTimeout(() => box.remove(), 20000);
    }).catch(() => {});
  }

  function appoBanner() {
    const list = state.appo || [];
    let seen = 0; try { seen = +localStorage.getItem("ta_appo_seen") || 0; } catch (e) {}
    const fresh = list.filter((a) => a.at > seen);
    if (!fresh.length || document.getElementById("ta-appo")) return;
    const b = document.createElement("div");
    b.id = "ta-appo";
    b.style.cssText = "position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99997;background:#141418;color:#f3e7c9;"
      + "border:1px solid #B08D57;border-radius:14px;padding:12px 36px 12px 14px;font-size:14px;line-height:1.6;box-shadow:0 6px 24px rgba(0,0,0,.4)";
    b.innerHTML = "<b>📅 アポが決まりました！</b>" + fresh.map((a) => `<div><a href="/friend/chat/${encodeURIComponent(a.pid)}" style="color:#e8c88e">${esc(a.name || "")}さん</a> ${esc(a.summary || "")}${a.cal ? ` <a href="${esc(a.cal)}" target="_blank" style="color:#e8c88e;white-space:nowrap">📆 カレンダーに入れる</a>` : ""}</div>`).join("")
      + '<button style="position:absolute;right:8px;top:6px;background:none;border:0;color:#999;font-size:20px">×</button>';
    b.querySelector("button").onclick = () => { try { localStorage.setItem("ta_appo_seen", String(Math.max(...fresh.map((a) => a.at)))); } catch (e) {} b.remove(); };
    document.body.appendChild(b);
  }

  // ---------- 東カレのログインコード(Gmail を設定していない人だけ。最初の1回と、ログインが切れたとき) ----------
  let loginPoll = null;
  function loginBox() {
    const w = state.login;
    let b = document.getElementById("ta-login");
    if (!w) {
      if (b) b.remove();
      if (loginPoll) { clearInterval(loginPoll); loginPoll = null; }
      return;
    }
    if (!loginPoll) loginPoll = setInterval(() => loadState().then(() => { loginBox(); learnOverlay(); }), 4000);
    if (!b) {
      b = document.createElement("div");
      b.id = "ta-login";
      b.style.cssText = "position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99999;background:#141418;color:#f3e7c9;"
        + "border:1px solid #B08D57;border-radius:14px;padding:14px;font-size:14px;line-height:1.6;box-shadow:0 6px 24px rgba(0,0,0,.4)";
      document.body.appendChild(b);
    }
    if (b.dataset.phase === w.phase && b.dataset.phase !== "go") return; // 入力中に書き換えない
    b.dataset.phase = w.phase;
    const btn = "background:#B08D57;color:#fff;border:0;border-radius:10px;padding:10px 14px;font-size:15px;font-weight:bold";
    if (w.phase === "go") {
      b.innerHTML = '<b>🔑 AIの準備: 東カレのログインを1回だけ</b><div style="font-size:13px;color:#c9bfa8;margin:4px 0 10px">ボタンを押すと、東カレからメールにコードが届きます。そのコードをここに入れてください。</div>'
        + `<button id="ta-login-go" style="${btn}">コードを送ってもらう</button>`;
      b.querySelector("#ta-login-go").onclick = (e) => {
        e.target.disabled = true; e.target.textContent = "送ってもらっています…";
        api("/assist/login", { go: true }).catch(() => { e.target.disabled = false; e.target.textContent = "もう一度"; });
      };
    } else if (w.phase === "code" || w.phase === "retry") {
      b.innerHTML = `<b>${w.phase === "retry" ? "⚠️ コードがちがったようです。新しいメールのコードを入れてください" : "📩 メールに届いたコードを入れてください"}</b>`
        + `<div style="display:flex;gap:8px;margin-top:10px"><input id="ta-login-code" inputmode="numeric" autocomplete="one-time-code" placeholder="1234" style="flex:1;min-width:0;font-size:20px;letter-spacing:4px;padding:8px 10px;border-radius:10px;border:1px solid #B08D57;background:#fff;color:#111">`
        + `<button id="ta-login-ok" style="${btn}">ログイン</button></div><div id="ta-login-msg" style="font-size:12px;color:#e88;margin-top:6px"></div>`;
      const inp = b.querySelector("#ta-login-code"), msg = b.querySelector("#ta-login-msg");
      b.querySelector("#ta-login-ok").onclick = (e) => {
        const code = inp.value.replace(/\D/g, "");
        if (code.length < 4) { msg.textContent = "数字のコードを入れてください"; return; }
        e.target.disabled = true; e.target.textContent = "確認中…";
        api("/assist/login", { code }).then(() => { b.dataset.phase = "checking"; b.innerHTML = "⏳ ログインしています…(数十秒)"; })
          .catch((er) => { e.target.disabled = false; e.target.textContent = "ログイン"; msg.textContent = er.message; });
      };
    } else {
      b.innerHTML = "⏳ ログインしています…(数十秒)";
    }
  }

  // ---------- iPad でパソコン用のページ(アプリのダウンロード案内だけ)が出たときの案内 ----------
  // iPad の Safari はパソコン用のページを開くので、東カレがログイン画面を出さずにアプリの案内だけを出す
  try {
    const iPad = /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if (iPad && document.querySelector('a[href*="itunes.apple.com"], a[href*="apps.apple.com"]') && !document.querySelector('a[href*="/friend/"]')) {
      const h = document.createElement("div");
      h.style.cssText = "position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99999;background:#141418;color:#f3e7c9;"
        + "border:1px solid #B08D57;border-radius:14px;padding:14px;font-size:15px;line-height:1.6;box-shadow:0 6px 24px rgba(0,0,0,.4)";
      h.innerHTML = "<b>📱 iPad ではここを1回だけ</b><br>アドレスバーの左の <b>パズルのマーク</b>(または ぁあ)→ <b>「モバイル用Webサイトを表示」</b> を押すと、ログイン画面が出ます。";
      document.body.appendChild(h);
    }
  } catch (e) {}

  // ---------- トーク画面の左上「戻る」を確実に効かせる ----------
  // 東カレのトーク画面はスクロールの部品(iScroll)が指の動きを先に取るので、戻るのタップが拾われにくい。
  // ボタンはそのまま(見た目も位置も変えない)で、指を離した瞬間にメッセージ一覧へ1回だけ移る。
  // 戻り先は「一覧」と決め打ち(history.back を使わない)なので、二重に戻ることはない
  function fixBack() {
    const a = document.querySelector('.headerBarLeft a[href="/friend/index"]');
    if (!a || a.dataset.taBack) return;
    a.dataset.taBack = "1";
    a.style.touchAction = "manipulation";
    let going = false, sx = 0, sy = 0, st = 0;
    const go = (e) => {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (going) return;
      going = true;
      a.style.opacity = "0.4"; // 押せたことがわかるように
      location.assign("/friend/index");
    };
    a.addEventListener("touchstart", (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
    a.addEventListener("touchend", (e) => {
      const t = e.changedTouches[0];
      // 指が大きく動いた(スクロールやピンチのつもり)ときや、長押しは戻らない
      if (e.touches.length || Math.hypot(t.clientX - sx, t.clientY - sy) > 12 || Date.now() - st > 800) return;
      go(e);
    }, { passive: false });
    a.addEventListener("click", go);
    // 戻るで前の画面がそのまま出てきたとき(ページの記憶)にまた押せるように
    window.addEventListener("pageshow", () => { going = false; a.style.opacity = ""; });
  }
  if (/^\/friend\/chat\//.test(path)) { fixBack(); setTimeout(fixBack, 1500); }
  // カレンダーのアポの予定から開いたとき(#ta-profile): 相手のプロフィールを開く
  if (/^\/friend\/chat\//.test(path) && location.hash === "#ta-profile") {
    const openProf = () => { const a = document.querySelector('.headerBarRight a[onclick*="profile_open"]'); if (a) { a.click(); history.replaceState(null, "", location.pathname); return true; } return false; };
    if (!openProf()) setTimeout(openProf, 1200);
  }

  // ---------- 導入直後の学習(「学習中 ◯%」の画面。終わるまで AI の機能は休み) ----------
  const LEARN_TIPS = ["文体と語尾のクセ", "絵文字の使い方", "メッセージの長さ", "よく使う言い回し", "デートに誘うタイミング", "集合時間やお店の好み", "趣味や話題"];
  let learnPoll = null, learnMini = false;
  function learnOverlay() {
    const p = state.learn;
    let o = document.getElementById("ta-learn");
    if (!p) {
      if (o && o.dataset.mode === "run") {
        // 今ちょうど終わった: 完了の画面を出す
        o.dataset.mode = "done";
        o.innerHTML = '<div class="tl-card"><div class="tl-big">✅</div><div class="tl-h">学習が終わりました</div>'
          + '<div class="tl-s">あなたらしい、精度の高いAIの準備ができました。これから返信案も自動返信も、学んだ内容で動きます。</div>'
          + '<button class="tl-go">はじめる</button></div>';
        o.querySelector(".tl-go").onclick = () => o.remove();
      }
      if (learnPoll) { clearInterval(learnPoll); learnPoll = null; }
      return;
    }
    if (!o) {
      o = document.createElement("div");
      o.id = "ta-learn";
      document.body.appendChild(o);
      const st = document.createElement("style");
      st.textContent = `#ta-learn{position:fixed;inset:0;z-index:99998;background:rgba(10,10,14,.82);display:flex;align-items:center;justify-content:center;padding:20px;font-family:-apple-system,"Hiragino Sans",sans-serif}
        #ta-learn.mini{inset:auto 8px auto 8px;top:calc(env(safe-area-inset-top,0px) + 8px);background:none;padding:0;display:block}
        #ta-learn .tl-card{background:#141418;color:#f3e7c9;border:1px solid ${GOLD};border-radius:16px;padding:22px 20px;max-width:360px;width:100%;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)}
        #ta-learn.mini .tl-card{max-width:none;padding:8px 12px;border-radius:12px;text-align:left;display:flex;align-items:center;gap:10px}
        #ta-learn .tl-big{font-size:40px;line-height:1;margin-bottom:8px;animation:tlb 1.6s ease-in-out infinite}
        @keyframes tlb{50%{transform:scale(1.12)}}
        @media(prefers-reduced-motion:reduce){#ta-learn .tl-big,#ta-learn .tl-bar i{animation:none}}
        #ta-learn .tl-h{font-size:17px;font-weight:700;margin-bottom:12px}
        #ta-learn .tl-bar{height:12px;border-radius:6px;background:#2a2a30;overflow:hidden;margin:6px 0}
        #ta-learn.mini .tl-bar{flex:1;height:8px;margin:0}
        #ta-learn .tl-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#8a6a3a,${GOLD},#f3dfa8);border-radius:6px;transition:width .8s}
        #ta-learn .tl-pct{font-size:28px;font-weight:800;color:#f3dfa8;font-variant-numeric:tabular-nums}
        #ta-learn.mini .tl-pct{font-size:14px}
        #ta-learn .tl-s{font-size:13px;color:#c9bfa8;line-height:1.6;margin-top:8px}
        #ta-learn .tl-tip{font-size:13px;color:#f3dfa8;margin-top:10px;min-height:1.6em}
        #ta-learn .tl-go,#ta-learn .tl-min{margin-top:14px;background:${GOLD};color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:15px;font-weight:700}
        #ta-learn .tl-min{background:none;color:#9a917e;font-size:12px;font-weight:400;padding:6px;margin-top:8px}`;
      document.head.appendChild(st);
    }
    o.dataset.mode = "run";
    o.className = learnMini ? "mini" : "";
    const pct = p.total ? Math.min(99, Math.floor((p.done / p.total) * 100)) : 0;
    const left = p.total && p.done > 2 ? Math.max(1, Math.round(((Date.now() - p.start) / p.done) * (p.total - p.done) / 60000)) : null;
    if (learnMini) {
      o.innerHTML = `<div class="tl-card"><span>🧠 学習中</span><div class="tl-bar"><i style="width:${pct}%"></i></div><span class="tl-pct">${pct}%</span></div>`;
      o.querySelector(".tl-card").onclick = () => { learnMini = false; learnOverlay(); };
    } else {
      const tip = LEARN_TIPS[Math.floor(Date.now() / 4000) % LEARN_TIPS.length];
      o.innerHTML = `<div class="tl-card"><div class="tl-big">🧠</div><div class="tl-h">AIがあなたの過去のトークを学習中</div>`
        + `<div class="tl-pct">${pct}%</div><div class="tl-bar"><i style="width:${pct}%"></i></div>`
        + `<div class="tl-s">${p.total ? `${p.done} / ${p.total} 人分を読みました` : "準備しています…"}${left ? ` ・ あと約${left}分` : ""}</div>`
        + `<div class="tl-tip">いま覚えていること: ${tip}</div>`
        + `<div class="tl-s">終わると、あなたらしい精度の高いAIになります。それまでAIの機能はお休みです。<br>未読のトークは開かないので、既読はつきません。</div>`
        + `<button class="tl-min">東カレだけ先に使う</button></div>`;
      o.querySelector(".tl-min").onclick = () => { learnMini = true; learnOverlay(); };
    }
    if (!learnPoll) learnPoll = setInterval(() => loadState().then(learnOverlay), 8000);
  }

  // ---------- 自動返信までのゲージ(1秒ごとに動く) ----------
  function tickTimers() {
    document.querySelectorAll(".ta-timer").forEach((el) => {
      const a = state.auto && state.auto[el.dataset.pid];
      if (!a) { el.remove(); return; }
      // 送るのは10分ごとの確認のとき。時刻を過ぎていたら、次の確認(+1分の余裕)までを数える
      const target = a.at > Date.now() ? a.at : Math.ceil(Date.now() / 600e3) * 600e3 + 60e3;
      const left = target - Date.now();
      const done = Math.max(0, Math.min(1, (Date.now() - a.from) / Math.max(1, a.at - a.from)));
      const label = a.kind === "nudge" ? "追いメッセ" : "次の返信";
      let t;
      if (left <= 0) t = "送信中…";
      else {
        const s = Math.ceil(left / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
        t = (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0");
      }
      el.textContent = "⏱ " + (el.dataset.long ? label + " " : "") + t;
      el.style.background = `linear-gradient(90deg,#e2cfa4 ${done * 100}%,#f3ead8 ${done * 100}%)`;
    });
  }
  setInterval(tickTimers, 1000);
  setInterval(() => { if (!document.hidden) loadState().then(tickTimers); }, 60 * 1000); // 送ったら消えるように1分ごとに取り直す(画面を見ていない間は取りに行かない)

  // ---------- メッセージ一覧: オン/オフと🔔 ----------
  function decorateList() {
    document.querySelectorAll('a[href^="/friend/chat/"]').forEach((a) => {
      const span = a.querySelector("span");
      if (!span || a.dataset.ta) return;
      a.dataset.ta = "1";
      const pid = (a.getAttribute("href").match(/chat\/(\d+)/) || [])[1];
      if (!pid) return;
      // 東カレデート公式からのお知らせには AI のスイッチを出さない(返信しない相手)
      if (/東カレ|東京カレンダー|運営|事務局|公式|お知らせ|サポート|カスタマー/.test(span.textContent) || !/\d+歳/.test(span.textContent)) return;
      const pill = document.createElement("span");
      const paint = () => {
        const on = !!state.enabled[pid];
        pill.className = "ta-pill" + (on ? " on" : "");
        pill.textContent = on ? "AI オン" : "AI";
      };
      paint();
      onTap(pill, () => {
        if (pill.textContent === "…") return; // 切り替え中は二重に押さない
        pill.textContent = "…";
        api("/assist/toggle", { pid }).then((r) => {
          state.enabled[pid] = r.on;
          paint();
        }).catch(() => paint());
      });
      span.after(pill);
      if (state.auto && state.auto[pid]) {
        const tm = document.createElement("span");
        tm.className = "ta-timer";
        tm.dataset.pid = pid;
        pill.after(tm);
      }
      if (false) { // 「🆕 1通目の案あり」はやめた(新しいマッチには1通目を自動で送る)
        const nw = document.createElement("span");
        nw.className = "ta-new";
        nw.textContent = "🆕 1通目の案あり";
        pill.after(nw);
      }
      if (false) { // 🔔 返信待ちの目印はやめた(AIオンの人には追いメッセージを自動で送る)
        const bell = document.createElement("span");
        bell.className = "ta-bell";
        bell.textContent = "🔔";
        bell.title = "48時間以上返信なし";
        pill.after(bell);
      }
    });
  }

  // 一覧の上の操作バー: 返信待ちだけ表示 / 全部オフ
  // 候補日のチェック欄(一覧画面とトーク画面の両方で使う)
  async function renderDays(container, onChange) {
    const { days } = await api("/assist/slots");
    container.innerHTML = "";
    if (!days.length) {
      const n = document.createElement("div");
      n.className = "ta-note";
      n.textContent = "カレンダーの情報がまだありません(数分後にもう一度)";
      container.appendChild(n);
      return;
    }
    const head = document.createElement("div");
    head.className = "ta-note";
    head.textContent = "チェックした日だけ、返信案で候補日として出します";
    container.appendChild(head);
    days.forEach((d) => {
      const row = document.createElement("label");
      row.className = "ta-day";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = d.picked;
      cb.addEventListener("change", () => {
        api("/assist/slots", { date: d.date, on: cb.checked }).then(() => onChange && onChange())
          .catch(() => { cb.checked = !cb.checked; });
      });
      const t = document.createElement("span");
      t.textContent = `${d.label} ${d.slot}`;
      const st = document.createElement("span");
      st.className = d.free ? "free" : "busy";
      st.textContent = d.free ? "空き" : "予定あり";
      row.append(cb, t, st);
      container.appendChild(row);
    });
  }

  function topBar() {
    if (document.getElementById("ta-top")) return;
    const bar = document.createElement("div");
    bar.id = "ta-top";
    const n = state.nudge.length;
    const nf = (state.fresh || []).length;
    // ボタンは3つだけ(新マッチの絞り込み・候補日・全部オフはやめた。候補日はトーク画面に、全部オフは成績・設定ページにある)
    bar.innerHTML = `<button class="ta-stats">⚙️ アシスタント(設定・記録・成績)</button><span class="ta-upd"></span>`
      + `<button class="ta-autolog" hidden></button><button class="ta-know" hidden></button>`
      + `<button class="ta-cal" hidden></button><button class="ta-off" hidden></button>`;
    // 押した瞬間に「開いています…」と見せる(反応がないと思って何度も押さないように)。二度押しは無視
    const sb = bar.querySelector(".ta-stats");
    const sbReset = () => { delete sb.dataset.busy; sb.style.opacity = ""; sb.textContent = "⚙️ アシスタント(設定・記録・成績)"; };
    onTap(sb, () => {
      if (sb.dataset.busy) return;
      sb.dataset.busy = "1"; sb.style.opacity = ".7"; sb.textContent = "⏳ 開いています…";
      location.href = WORKER + "/assist/stats?t=" + TOKEN;
      setTimeout(sbReset, 10000); // 開けなかったときは押し直せるように戻す
    });
    window.addEventListener("pageshow", sbReset); // 戻るボタンで戻ってきたとき
    bar.querySelector(".ta-upd").textContent = state.updated ? "更新 " + state.updated.split(" ").pop() : "";
    bar.querySelector(".ta-autolog").addEventListener("click", () => {
      location.href = WORKER + "/assist/autolog?t=" + TOKEN;
    });
    bar.querySelector(".ta-know").addEventListener("click", () => {
      location.href = WORKER + "/assist/persona?t=" + TOKEN;
    });
    // 📅 候補日: バーのすぐ下に開くパネル。外をタップすると閉じる
    const calBtn = bar.querySelector(".ta-cal");
    const drop = document.createElement("div");
    drop.id = "ta-drop";
    calBtn.addEventListener("click", async () => {
      if (drop.isConnected) { drop.remove(); calBtn.classList.remove("on"); return; }
      calBtn.classList.add("on");
      drop.innerHTML = '<div class="ta-note">カレンダーを読み込み中…</div>';
      bar.after(drop);
      try { await renderDays(drop); } catch (e) { drop.innerHTML = '<div class="ta-note">読み込めませんでした。もう一度押してください</div>'; }
    });
    document.addEventListener("click", (e) => {
      if (drop.isConnected && !drop.contains(e.target) && !calBtn.contains(e.target)) { drop.remove(); calBtn.classList.remove("on"); }
    }, true);
    // 🔔 返信待ち / 🆕 新マッチ: 押すとその人だけ表示(もう一度押すと全員)
    let only = "";
    bar.querySelectorAll(".ta-filter").forEach((filter) => filter.addEventListener("click", () => {
      only = only === filter.dataset.k ? "" : filter.dataset.k;
      bar.querySelectorAll(".ta-filter").forEach((f) => f.classList.toggle("on", f.dataset.k === only));
      const ids = only ? state[only] || [] : null;
      document.querySelectorAll('a[href^="/friend/chat/"]').forEach((a) => {
        const id = (a.getAttribute("href").match(/chat\/(\d+)/) || [])[1];
        // その人のリンクだけを含む一番外側の枠を1行とみなす
        let row = a;
        while (row.parentElement && row.parentElement !== document.body &&
          [...row.parentElement.querySelectorAll('a[href^="/friend/chat/"]')].every((x) => x.getAttribute("href") === a.getAttribute("href"))) {
          row = row.parentElement;
        }
        row.style.display = ids && !ids.includes(id) ? "none" : "";
      });
    }));
    bar.querySelector(".ta-off").addEventListener("click", () => {
      if (!confirm("全員のAIをオフにしますか？")) return;
      api("/assist/alloff", {}).then(() => {
        state.enabled = {};
        document.querySelectorAll(".ta-pill").forEach((p) => { p.className = "ta-pill"; p.textContent = "AI"; });
      });
    });
    const header = document.getElementById("header");
    const anchor = document.querySelector('a[href^="/friend/chat/"]');
    const host = (anchor && (anchor.closest("ul") || anchor.parentElement)) || document.body;
    host.parentElement ? host.parentElement.insertBefore(bar, host) : document.body.prepend(bar);
    if (header && getComputedStyle(header).position !== "static") bar.style.top = header.offsetHeight + "px";
  }

  if (/^\/friend\/index/.test(path)) {
    loadState().then(() => {
      topBar();
      decorateList();
      new MutationObserver(decorateList).observe(document.body, { childList: true, subtree: true });
    });
    return;
  }

  // ---------- 探す / いいね / 足あと: 自動でいいね ----------
  const LIKE_MODES = {
    search: { title: "自動いいね", fab: "❤️ 自動いいね", unit: "いいねする人数", btn: "いいね", show: "/search/show_user", scroll: false },
    thanks: { title: "いいね返し", fab: "💌 いいね返し", unit: "返す人数", btn: "ありがとう", show: "/like/show_user", scroll: true },
    foot: { title: "足あと返し", fab: "👣 足あと返し", unit: "いいねする人数", btn: "いいね", show: "/access_log/show_user", scroll: true },
  };
  const likeMode = /^\/search\/list/.test(path) ? "search" : /^\/like\/receives/.test(path) ? "thanks" : /^\/access_log\/index/.test(path) ? "foot" : "";
  if (likeMode) {
    autoLike(likeMode);
    return;
  }

  function autoLike(modeKey) {
    const M = LIKE_MODES[modeKey];
    const LS = (k, v) => {
      try {
        if (v === undefined) return JSON.parse(localStorage.getItem("ta_" + k) || "null");
        localStorage.setItem("ta_" + k, JSON.stringify(v));
      } catch (e) { return null; }
    };
    const st = document.createElement("style");
    st.textContent = `
      #ta-lk{position:fixed;right:12px;bottom:72px;z-index:60;border:none;border-radius:22px;background:${GOLD};color:#fff;
        font-size:14px;padding:10px 14px;box-shadow:0 2px 8px rgba(0,0,0,.25)}
      /* 探す画面: 自動いいねと「メッセージへ」は1つの箱に縦に並べる(位置を別々に決めると、東カレ側の文字の大きさ次第で重なる) */
      #ta-fabs{position:fixed;right:12px;bottom:calc(72px + env(safe-area-inset-bottom,0px));z-index:60;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
      #ta-fabs > #ta-lk{position:static}
      #ta-lk,#ta-msgfab{box-sizing:border-box;min-height:44px;line-height:1.2;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;margin:0}
      #ta-msgfab{border:1px solid ${GOLD};border-radius:22px;background:#fff;color:${GOLD};
        font-size:14px;font-weight:bold;padding:10px 14px;box-shadow:0 2px 8px rgba(0,0,0,.25);text-decoration:none;touch-action:manipulation}
      #ta-lks{display:none;position:fixed;left:0;right:0;bottom:0;z-index:61;background:#fffaf1;border-top:1px solid #e6dcc8;
        box-shadow:0 -2px 10px rgba(0,0,0,.12);font-size:14px;color:#333;border-radius:14px 14px 0 0;flex-direction:column;max-height:46vh}
      #ta-lks.open{display:flex}
      /* 見出しとスタートは固定、間の条件だけスクロール。中をスクロールしても後ろの一覧は動かない */
      #ta-lks .hd{display:flex;align-items:center;padding:8px 8px 4px 14px;font-weight:bold;color:#6d5631;flex:0 0 auto}
      #ta-lks .bd{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 14px 6px}
      #ta-lks .ft{flex:0 0 auto;padding:8px 14px 16px;border-top:1px solid #f0e8da}
      #ta-lks .row{display:flex;align-items:center;gap:8px;margin:6px 0}
      #ta-lks .lbl2{margin:10px 0 4px}
      #ta-lks .sec{margin:14px 0 2px;padding-top:10px;border-top:1px dashed #e6dcc8;font-weight:bold;color:#6d5631;font-size:13px}
      #ta-lks select{font-size:16px;padding:3px 4px;border:1px solid #e6dcc8;border-radius:8px;background:#fff}
      #ta-lkpref{margin-top:4px}
      #ta-lks textarea{display:block;width:100%;box-sizing:border-box;font-size:16px;line-height:1.4;padding:6px 8px;border:1px solid #e6dcc8;
        border-radius:8px;resize:none;max-height:96px;font-family:inherit;background:#fff}
      #ta-lks input[type=number]{width:80px;font-size:16px;padding:4px 6px;border:1px solid #e6dcc8;border-radius:8px}
      #ta-lks input[type=text]{flex:1;min-width:0;font-size:16px;padding:4px 6px;border:1px solid #e6dcc8;border-radius:8px}
      #ta-lks input[type=checkbox]{width:20px;height:20px;accent-color:${GOLD}}
      #ta-lks .go{width:100%;border:none;border-radius:20px;background:${GOLD};color:#fff;font-size:15px;padding:10px}
      #ta-lks .go small{display:block;font-size:11px;font-weight:normal;opacity:.9}
      #ta-lks .go2{width:100%;margin-top:6px;border:1px solid ${GOLD};border-radius:20px;background:#fff;color:#6d5631;font-size:13px;padding:8px}
      #ta-lkc{margin-left:auto;width:32px;height:32px;border:none;background:transparent;color:#999;font-size:24px;line-height:32px;padding:0}
      /* 開いている間だけ画面全体を覆う透明な膜。外を1回タップしたら閉じるだけで、下の画面には触れない */
      #ta-lkbg{display:none;position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.12)}
      #ta-lkbg.open{display:block}
      #ta-lks .note{font-size:11px;color:#999}
      #ta-lkr{display:none;position:fixed;left:0;right:0;bottom:0;z-index:61;background:#fffaf1;border-top:1px solid #e6dcc8;
        box-shadow:0 -2px 10px rgba(0,0,0,.12);padding:10px 14px 16px;font-size:14px;color:#333;align-items:center;gap:10px}
      #ta-lkr.open{display:flex}
      #ta-lkr .bar{flex:1;min-width:0}
      #ta-lkr .meter{height:6px;background:#eee;border-radius:3px;margin-top:5px;overflow:hidden}
      #ta-lkr .meter i{display:block;height:100%;width:0;background:${GOLD};transition:width .3s}
      #ta-lkr .msg{font-size:11px;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #ta-lkr button{border:1px solid #c0392b;background:#fff;color:#c0392b;border-radius:18px;padding:7px 14px;font-size:14px}
      .ta-liked{opacity:.35}
      .ta-skip{opacity:.15}
      .ta-now{outline:3px solid ${GOLD};outline-offset:-3px;position:relative;z-index:2;animation:taPulse 1s ease-in-out infinite}
      @keyframes taPulse{50%{outline-color:#f3d9a4}}
      #ta-pop{position:fixed;left:50%;bottom:96px;transform:translateX(-50%) translateY(12px);width:min(330px,calc(100vw - 32px));z-index:62;
        background:#fff;border-radius:16px;box-shadow:0 6px 24px rgba(0,0,0,.35);overflow:hidden;opacity:0;pointer-events:none;
        transition:opacity .25s,transform .25s;font-size:13px;color:#333}
      #ta-pop.show{opacity:1;transform:translateX(-50%) translateY(0)}
      #ta-pop .hd{display:flex;gap:10px;align-items:center;padding:10px 12px;background:#fffaf1;border-bottom:1px solid #f0e8da}
      #ta-pop .ph{width:52px;height:52px;border-radius:26px;background:#eee center/cover no-repeat;flex:0 0 auto}
      #ta-pop .nm{font-weight:bold;font-size:14px;color:#333}
      #ta-pop .sb{font-size:11px;color:#999;margin-top:2px}
      #ta-pop ol{list-style:none;margin:0;padding:8px 12px 10px}
      #ta-pop li{display:flex;align-items:center;gap:8px;padding:4px 0;color:#bbb;transition:color .2s}
      #ta-pop li i{font-style:normal;width:18px;text-align:center;flex:0 0 auto}
      #ta-pop li.run{color:#6d5631}
      #ta-pop li.ok{color:#2e7d32}
      #ta-pop li.skip{color:#c0392b}
      #ta-pop li .d{margin-left:auto;font-size:11px;color:#999;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #ta-pop .heart{position:absolute;right:14px;top:14px;font-size:26px;opacity:0;transform:scale(.3);transition:all .35s cubic-bezier(.3,1.6,.5,1)}
      #ta-pop.liked .heart{opacity:1;transform:scale(1)}
    `;
    document.head.appendChild(st);
    const cfg = Object.assign({ count: 50, noPay: false, ng: "", ai: false, aiPrefs: "", aiMin: 60 }, LS("like_cfg") || {});
    // 「男性が全て支払う人は飛ばす」は、はじめはオフ(前の版でオンのまま保存された設定も1回だけオフに戻す)
    if (!cfg.payV) { cfg.noPay = false; cfg.payV = 2; }
    // いいねの人数は、はじめは50人(前の版で200人のまま保存された設定も1回だけ50人に)
    if (cfg.countV !== 2) { if (cfg.count === 200) cfg.count = 50; cfg.countV = 2; }
    const DONE_KEY = modeKey === "thanks" ? "thanked" : "liked2";
    const done = new Set(LS(DONE_KEY) || []);

    const fab = document.createElement("button");
    fab.id = "ta-lk";
    fab.textContent = M.fab;
    const sheet = document.createElement("div");
    sheet.id = "ta-lks";
    sheet.innerHTML = `
      <div class="hd">${M.fab}<button id="ta-lkc" aria-label="閉じる">×</button></div>
      <div class="bd" id="ta-lkbd">
        <div class="row">${M.unit} <input type="number" min="1" max="2000" id="ta-lkn"> 人</div>
        <label class="row"><input type="checkbox" id="ta-lkp"><span>初回デート費用「男性が全て支払う」の人は飛ばす</span></label>
        <div class="row">除外ワード <input type="text" id="ta-lkw" placeholder="例: 喫煙, 子どもあり"></div>
        <div${modeKey === "thanks" ? ' style="display:none"' : ""}><div class="lbl2">メッセージ付きいいね <span class="note">（プレミアム・空欄ならいいねだけ）</span></div>
        <textarea id="ta-lkmsg" rows="1" maxlength="300" placeholder="例: はじめまして！写真の雰囲気が素敵でいいねしました"></textarea></div>
        <div class="sec">🤖 AI相性チェック</div>
        <label class="row"><input type="checkbox" id="ta-lkai"><span>自己紹介をAIが読んで、相性が良さそうな人だけにする</span></label>
        <textarea id="ta-lkpref" rows="1" maxlength="400" placeholder="どんな人がいい？ 例: お酒が好き・都内住み・明るい"></textarea>
        <div class="row">合格ライン <input type="number" min="0" max="100" id="ta-lkmin"> 点以上</div>
        ${modeKey === "search" ? `<div class="sec">🌙 毎晩クラウドでも自動いいね</div>
        <label class="row"><input type="checkbox" id="ta-cl"><span>スマホを閉じていても、毎晩この条件で回す（1時間に約50人のペース）</span></label>
        <div class="row">時刻 <select id="ta-clh">${[18, 19, 20, 21, 22, 23].map((h) => `<option value="${h}">${h}時ごろ</option>`).join("")}</select>
          人数 <input type="number" min="1" max="500" id="ta-cln"> 人</div>
        <div class="note" id="ta-cll"></div>
        <button type="button" id="ta-clt" style="margin-top:6px;border:1px solid #B08D57;background:#fff;color:#6d5631;border-radius:16px;min-height:36px;padding:0 12px;font-size:13px">🔍 試運転(いいねは押さない)</button>
        <div class="note" id="ta-clr" style="white-space:pre-line"></div>` : ""}
        <div class="note" style="margin-top:8px">プロフィールを1人ずつ読んで、条件に合う人だけに${M.btn}します。動いている間は画面を開いたままにしてください。</div>
      </div>
      <div class="ft">${modeKey === "search" ? `<button class="go" id="ta-lkcn">☁️ クラウドで今すぐスタート<small>画面を閉じても大丈夫です</small></button>
        <div class="note" id="ta-lkcs" style="margin:6px 0;text-align:center"></div>
        <button class="go2" id="ta-lkg">この画面でスタート(画面を開いたまま)</button>` : '<button class="go" id="ta-lkg">スタート</button>'}</div>`;
    const run = document.createElement("div");
    run.id = "ta-lkr";
    run.innerHTML = `<div class="bar"><div id="ta-lkt">準備中…</div><div class="meter"><i id="ta-lkm"></i></div><div class="msg" id="ta-lkx"></div></div><button id="ta-lks2">停止</button>`;
    document.body.append(fab, sheet, run);
    // 探す画面: 自動いいねの下に「メッセージ一覧へ」を一発で
    let msgFab = null;
    if (modeKey === "search") {
      msgFab = document.createElement("a");
      msgFab.id = "ta-msgfab";
      msgFab.href = "/friend/index";
      msgFab.textContent = "💬 メッセージへ";
      const fabs = document.createElement("div");
      fabs.id = "ta-fabs";
      fabs.append(fab, msgFab); // 縦に並ぶので、どちらの大きさが変わっても重ならない
      document.body.appendChild(fabs);
    }
    const $ = (id) => document.getElementById(id);
    $("ta-lkn").value = cfg.count;
    $("ta-lkp").checked = cfg.noPay;
    $("ta-lkw").value = cfg.ng;
    $("ta-lkmsg").value = cfg.msg || "";
    $("ta-lkai").checked = !!cfg.ai;
    $("ta-lkpref").value = cfg.aiPrefs || "";
    $("ta-lkmin").value = cfg.aiMin;
    // 🌙 クラウド(探す画面だけ): 今の設定を読み込む
    if ($("ta-cl")) {
      api("/assist/cloud").then((c) => {
        $("ta-cl").checked = !!c.on;
        $("ta-clh").value = String(c.hour || 22);
        $("ta-cln").value = c.count || 50;
        $("ta-cll").textContent = c.last ? `前回: ${c.last.at} ${c.last.result || ""}` : "まだ動かしたことはありません";
      }).catch(() => { $("ta-cll").textContent = "設定を読み込めませんでした"; });
      const saveCloud = () => {
        readCfg();
        api("/assist/cloud", { on: $("ta-cl").checked, hour: +$("ta-clh").value, count: +$("ta-cln").value || 50, cfg })
          .then(() => { $("ta-cll").textContent = $("ta-cl").checked ? `毎晩${$("ta-clh").value}時から回します（スマホは閉じてOK）` : "オフにしました"; })
          .catch(() => { $("ta-cll").textContent = "保存できませんでした。もう一度どうぞ"; });
      };
      ["ta-cl", "ta-clh", "ta-cln"].forEach((k) => $(k).addEventListener("change", saveCloud));
      // ☁️ クラウドで今すぐ: サーバーがいいねするので、画面を閉じても進む
      const nowOn = (c) => c && c.now && !c.now.end && c.now.done < c.now.count;
      const paintCloudNow = (c) => {
        if (nowOn(c)) {
          fab.textContent = `☁️ いいね中 ${c.now.done}/${c.now.count}`;
          $("ta-lkcs").innerHTML = `☁️ クラウドでいいね中 ${c.now.done}/${c.now.count}人(飛ばした ${c.now.skipped || 0}人)<br>画面を閉じても大丈夫です。1時間に約50人のペースで進みます <button type="button" id="ta-lkcx" style="border:1px solid #c0392b;color:#c0392b;background:#fff;border-radius:14px;padding:2px 10px;font-size:12px">止める</button>`;
          $("ta-lkcx").onclick = () => api("/assist/cloud/now", { stop: true }).then(paintCloudNow);
          $("ta-lkcn").disabled = true; $("ta-lkcn").style.opacity = ".6";
        } else {
          fab.textContent = M.fab;
          $("ta-lkcs").textContent = c && c.now && c.now.end ? `前回のクラウド: ${c.now.done}/${c.now.count}人にいいね` : "";
          $("ta-lkcn").disabled = false; $("ta-lkcn").style.opacity = "";
        }
      };
      api("/assist/cloud").then(paintCloudNow).catch(() => {});
      setInterval(() => { if (!document.hidden && fab.textContent.startsWith("☁️")) api("/assist/cloud").then(paintCloudNow).catch(() => {}); }, 60000);
      $("ta-lkcn").addEventListener("click", () => {
        readCfg();
        $("ta-lkcn").disabled = true;
        api("/assist/cloud/now", { count: +$("ta-lkn").value || 50, cfg })
          .then((c) => { paintCloudNow(c); $("ta-lkcs").innerHTML = `☁️ クラウドで${c.now.count}人へのいいねを始めました。<b>画面を閉じても大丈夫です</b>。1時間に約50人のペースで進みます`; })
          .catch(() => { $("ta-lkcn").disabled = false; $("ta-lkcs").textContent = "始められませんでした。もう一度どうぞ"; });
      });
      // 試運転: クラウドから東カレにつながるか・条件で何人飛ばすかを、いいねせずに確かめる
      $("ta-clt").addEventListener("click", () => {
        readCfg();
        $("ta-clt").disabled = true; $("ta-clr").textContent = "⏳ クラウドから東カレを見ています…";
        api("/assist/cloud", { on: $("ta-cl").checked, hour: +$("ta-clh").value, count: +$("ta-cln").value || 50, cfg })
          .then(() => api("/assist/cloud/test"))
          .then((r) => { $("ta-clr").textContent = (r.steps || []).join("\n"); })
          .catch(() => { $("ta-clr").textContent = "試運転できませんでした。もう一度どうぞ"; })
          .finally(() => { $("ta-clt").disabled = false; });
      });
    }
    const bg = document.createElement("div");
    bg.id = "ta-lkbg";
    document.body.appendChild(bg);
    const openSheet = (on) => { sheet.classList.toggle("open", on); bg.classList.toggle("open", on); };
    fab.onclick = () => openSheet(true);
    $("ta-lkc").onclick = () => openSheet(false);
    const shut = (e) => { e.preventDefault(); e.stopPropagation(); openSheet(false); };
    bg.addEventListener("click", shut);
    bg.addEventListener("touchend", shut);
    // 膜の上・シートの上で指を動かしても後ろの一覧はスクロールさせない(条件の欄だけ動く)
    const bd = sheet.querySelector(".bd");
    let y0 = 0;
    sheet.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (!bd.contains(e.target)) return e.preventDefault();
      const dy = e.touches[0].clientY - y0;
      const atTop = bd.scrollTop <= 0, atEnd = bd.scrollTop + bd.clientHeight >= bd.scrollHeight - 1;
      if ((dy > 0 && atTop) || (dy < 0 && atEnd)) e.preventDefault();
    }, { passive: false });
    bg.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    // メッセージ欄は書いた分だけ伸びる(最大4行くらい)
    ["ta-lkmsg", "ta-lkpref"].forEach((k) => {
      const t = $(k);
      const grow = () => { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 96) + "px"; };
      t.addEventListener("input", grow);
    });

    let stop = false;
    let wake = null;
    // 停止はすぐ効かせる: 待ち時間を打ち切り、その場で画面を「停止しました」にする(以降は1件も送らない)
    let waiters = [];
    let last = { liked: 0, skipped: 0 };
    let finished = true;
    function stopNow() {
      if (stop) return;
      stop = true;
      waiters.forEach((w) => w());
      waiters = [];
      document.querySelectorAll(".ta-now").forEach((c) => c.classList.remove("ta-now"));
      finish(`停止しました（${M.btn} ${last.liked}、飛ばした ${last.skipped}）`);
    }
    $("ta-lks2").onclick = stopNow;
    function readCfg() {
      cfg.count = Math.max(1, Math.min(2000, parseInt($("ta-lkn").value, 10) || 50));
      cfg.noPay = $("ta-lkp").checked;
      cfg.ng = $("ta-lkw").value;
      cfg.msg = $("ta-lkmsg").value.trim();
      cfg.ai = $("ta-lkai").checked;
      cfg.aiPrefs = $("ta-lkpref").value.trim();
      cfg.aiMin = Math.max(0, Math.min(100, parseInt($("ta-lkmin").value, 10) || 60));
      LS("like_cfg", cfg);
    }
    const go = () => start().catch((e) => finish("止まりました: " + (e && e.message || e)));
    $("ta-lkg").onclick = () => {
      readCfg();
      if (modeKey === "search" && $("ta-lkcn")) { askWhere(); return; } // 画面を閉じると止まることを先に伝える
      openSheet(false);
      go();
    };
    // 「この画面で」を選んだ人に: 閉じると止まる・閉じても続けたいならクラウドで、を選んでもらう
    function askWhere() {
      document.getElementById("ta-where")?.remove();
      const w = document.createElement("div");
      w.id = "ta-where";
      w.style.cssText = "position:fixed;inset:0;z-index:99997;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:20px";
      w.innerHTML = `<div style="background:#fffaf1;color:#333;border-radius:16px;padding:18px;max-width:340px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:14px;line-height:1.6">
        <b style="font-size:16px">⚠️ この方法は、画面を閉じると止まります</b>
        <p style="margin:8px 0 14px">この画面でいいねする間は、Safari を開いたまま、ほかのアプリに切り替えないでください。<br>閉じても続けたいときは、<b>☁️ クラウドで実行</b>を選んでください。サーバーが代わりにいいねするので、スマホを閉じても進みます(1時間に約50人)。</p>
        <button type="button" class="w-cloud" style="width:100%;min-height:44px;border:none;border-radius:22px;background:${GOLD};color:#fff;font-size:15px;font-weight:bold">☁️ クラウドで実行(閉じてもOK)</button>
        <button type="button" class="w-here" style="width:100%;min-height:40px;margin-top:8px;border:1px solid ${GOLD};border-radius:20px;background:#fff;color:#6d5631;font-size:13px">この画面で続ける(開いたまま)</button>
        <button type="button" class="w-x" style="width:100%;min-height:36px;margin-top:4px;border:0;background:none;color:#999;font-size:13px">やめる</button></div>`;
      document.body.appendChild(w);
      w.querySelector(".w-cloud").onclick = () => { w.remove(); $("ta-lkcn").click(); };
      w.querySelector(".w-here").onclick = () => { w.remove(); openSheet(false); go(); };
      w.querySelector(".w-x").onclick = () => w.remove();
    }
    // クラウドからの自動実行(毎晩): 合図があればすぐ始める
    const auto = LS("autostart");
    const cloudRun = auto === "cloud" && modeKey === "search";
    if (auto === modeKey || cloudRun) {
      try { localStorage.removeItem("ta_autostart"); } catch (e) {}
      setTimeout(go, 800);
    }

    // 成績用の数は10件ずつまとめて送る(1件ずつだと保存回数の無料枠を使い切るため)
    let pend = { likes: 0, skips: 0, msgs: 0 };
    function flushTally() {
      if (!pend.likes && !pend.skips && !pend.msgs) return;
      const b = pend;
      pend = { likes: 0, skips: 0, msgs: 0 };
      api("/assist/event", { kind: "batch", src: cloudRun ? "cloud" : modeKey, ...b }).catch(() => {});
    }
    window.addEventListener("pagehide", () => flushTally());
    function tally(k) {
      pend[k]++;
      if (k === "likes" && cfg.msg && modeKey !== "thanks") pend.msgs++;
      if (pend.likes + pend.skips >= 10) flushTally();
    }
    const sleep = (ms) => new Promise((r) => {
      if (stop) return r();
      const t = setTimeout(r, ms);
      waiters.push(() => { clearTimeout(t); r(); });
    });
    const jitter = (a, b) => a + Math.random() * (b - a);
    const csrf = () => (document.querySelector("meta[name=csrf-token]") || {}).content || "";
    const xhr = { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript, */*; q=0.01" };
    function post(url, data) {
      const body = new URLSearchParams(data);
      return fetch(url, {
        method: "POST",
        credentials: "include",
        headers: Object.assign({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-CSRF-Token": csrf() }, xhr),
        body: body.toString(),
      });
    }
    const idsIn = (text) => [...new Set((text.match(/profile_open\((\d+)\)/g) || []).map((s) => s.match(/\d+/)[0]))];
    const cardOf = (id) => {
      const a = document.querySelector(`[onclick^="profile_open(${id})"]`);
      return a && (a.closest(".userWrap") || a.closest("li") || a);
    };
    // JS 文字列の中の HTML を、ふつうの文字にほどく
    const plain = (t) => t
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\[nrt]/g, " ").replace(/\\(["'\/])/g, "$1")
      .replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

    function reason(text) {
      if (cfg.noPay) {
        const m = text.match(/初回デート費用\s*(\S+)/);
        if (m && m[1].includes("男性が全て支払う")) return "初回デート費用";
      }
      const words = cfg.ng.split(/[,、，\s]+/).map((w) => w.trim()).filter(Boolean);
      const hit = words.find((w) => text.includes(w));
      return hit ? "除外ワード「" + hit + "」" : "";
    }

    // いま何をしているかを見せるポップアップ
    const pop = (() => {
      const el = document.createElement("div");
      el.id = "ta-pop";
      const STEPS = ["プロフィールを開く", "条件をチェック", M.btn + "ボタンまでスクロール", M.btn + "を押す", "メッセージを送る"];
      el.innerHTML = `<div class="hd"><div class="ph"></div><div><div class="nm"></div><div class="sb"></div></div></div>
        <ol>${STEPS.map((t) => `<li><i>・</i><span>${t}</span><span class="d"></span></li>`).join("")}</ol><div class="heart">❤️</div>`;
      document.body.appendChild(el);
      const lis = () => el.querySelectorAll("li");
      const ICON = { run: "⏳", ok: "✓", skip: "✕" };
      return {
        open(id, card) {
          el.classList.remove("liked");
          lis().forEach((li) => { li.className = ""; li.querySelector("i").textContent = "・"; li.querySelector(".d").textContent = ""; });
          lis()[4].style.display = cfg.msg && modeKey !== "thanks" ? "" : "none";
          const img = card && card.querySelector("[data-original]");
          const bgEl = card && card.querySelector('[style*="url("]');
          const bgUrl = bgEl && (bgEl.getAttribute("style").match(/url\(['"]?([^'")]+)/) || [])[1];
          const src = img ? img.getAttribute("data-original") : bgUrl;
          el.querySelector(".ph").style.backgroundImage = src ? `url("${src}")` : "";
          // 写真の枚数(数字だけの行)は飛ばして「23歳 会社員」「東京都」を出す
          const label = card ? (card.innerText || "").split("\n").map((x) => x.trim()).filter((x) => x && !/^\d+$/.test(x)) : [];
          el.querySelector(".nm").textContent = label[0] || "プロフィール";
          el.querySelector(".sb").textContent = label[1] || "";
          el.classList.add("show");
        },
        fill(raw, text) {
          const ph = el.querySelector(".ph");
          if (!ph.style.backgroundImage) {
            const m = raw.match(/https:[^"'\\ )]+?_(?:500x500|300x300)\.jpg/);
            if (m) ph.style.backgroundImage = `url("${m[0]}")`;
          }
          if (el.querySelector(".nm").textContent === "プロフィール") {
            const age = (text.match(/年齢\s*(\d+歳)/) || [])[1];
            const job = (text.match(/職業\s*(\S+)/) || [])[1];
            if (age) el.querySelector(".nm").textContent = age + (job ? " " + job : "");
          }
        },
        dateText(text) {
          const m = text.match(/初回デート費用\s*(\S+)/);
          return m ? "初回デート: " + m[1] : "条件OK";
        },
        step(i, state, note) {
          const li = lis()[i];
          if (!li) return;
          li.className = state;
          li.querySelector("i").textContent = ICON[state] || "・";
          if (note) li.querySelector(".d").textContent = note;
          if (i === 3 && state === "ok") el.classList.add("liked");
        },
        close() { el.classList.remove("show"); },
      };
    })();

    async function start() {
      stop = false;
      fab.style.display = "none";
      if (msgFab) msgFab.style.display = "none";
      run.classList.add("open");
      try { wake = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null; } catch (e) { wake = null; }
      let liked = 0, skipped = 0, errors = 0, page = 1, sentMsg = 0, msgOk = true;
      finished = false;
      const queue = idsIn(document.body.innerHTML).filter((id) => !done.has(id));
      const seen = new Set(queue);
      const show = (msg) => {
        last = { liked, skipped };
        if (finished) return; // 停止・完了の表示を上書きしない
        $("ta-lkt").textContent = `${M.fab.split(" ")[0]} ${liked} / ${cfg.count}　飛ばした ${skipped}` + (cfg.msg ? `　✉️ ${sentMsg}` : "");
        $("ta-lkm").style.width = Math.min(100, (liked / cfg.count) * 100) + "%";
        if (msg !== undefined) $("ta-lkx").textContent = msg;
      };
      show("");
      while (liked < cfg.count && !stop) {
        if (!queue.length) {
          // 一覧の一番下までスクロールして、東カレ自身に次の人たちを読み込ませる
          show("下までスクロールして次の人たちを読み込み中…");
          pop.close();
          window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
          let more = [];
          for (let k = 0; k < 16 && !more.length && !stop; k++) {
            await sleep(500);
            if (k === 4) window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
            more = idsIn(document.body.innerHTML).filter((id) => !seen.has(id) && !done.has(id));
          }
          if (!more.length && !M.scroll) {
            // 読み込まれない時は裏で直接取りに行く
            for (let k = 0; k < 2 && !more.length; k++) {
              page += 1;
              const r = await post("/search/listed_users", { page });
              more = idsIn(await r.text()).filter((id) => !seen.has(id) && !done.has(id));
            }
          }
          if (!more.length) return finish(`一覧の最後まで見ました（${M.btn} ${liked}、飛ばした ${skipped}）`);
          more.forEach((id) => { seen.add(id); queue.push(id); });
          continue;
        }
        const id = queue.shift();
        try {
          // ① 一覧でその人のところまでスクロールして、枠を光らせる
          const c = cardOf(id);
          if (c) {
            c.scrollIntoView({ behavior: "smooth", block: "center" });
            c.classList.add("ta-now");
          }
          pop.open(id, c);
          pop.step(0, "run");
          // その画面のプロフィールを開く → 本当のユーザー番号(uid)で探す画面と同じプロフィールも読む
          let raw, uid = id;
          const r = await fetch(M.show + "?id=" + id, { credentials: "include", headers: xhr });
          if (!r.ok) throw new Error("プロフィール " + r.status);
          raw = await r.text();
          if (modeKey !== "search") {
            uid = (raw.match(/log_profile_open\?id=(\d+)/) || [])[1] || "";
            if (uid) {
              const r2 = await fetch("/search/show_user?id=" + uid, { credentials: "include", headers: xhr });
              if (r2.ok) { const t2 = await r2.text(); if (t2.length > 2000) raw = t2; }
            }
          }
          const text = plain(raw);
          pop.fill(raw, text);
          await sleep(jitter(500, 900));
          pop.step(0, "ok");
          // ② 条件チェック
          pop.step(1, "run");
          await sleep(jitter(400, 800));
          const can = modeKey === "thanks"
            ? !!document.querySelector(`a[href="/like/like?id=${id}"]`)
            : !!uid && raw.includes("post_like(" + uid + ")") && !done.has(uid);
          if (!can) {
            skipped++;
            pop.step(1, "skip", modeKey === "foot" ? "いいね済み/いいねできない人" : M.btn + "済みでした");
            if (c) { c.classList.remove("ta-now"); c.classList.add("ta-liked"); }
            show("");
            await sleep(600);
            continue;
          }
          let why = reason(text);
          let aiNote = "";
          if (!why && cfg.ai) {
            pop.step(1, "run", "AIが自己紹介を読んでいます…");
            try {
              const f = await api("/assist/fit", { text: text.slice(0, 3000), prefs: cfg.aiPrefs });
              aiNote = `AI ${f.score}点`;
              if (f.score < cfg.aiMin) why = `AI相性 ${f.score}点（${f.reason || "好みと違いそう"}）`;
              else aiNote += f.reason ? `・${f.reason}` : "";
            } catch (e) { aiNote = "AI判定できず"; }
          }
          if (why) {
            tally("skips");
            skipped++;
            pop.step(1, "skip", "飛ばします（" + why + "）");
            if (c) { c.classList.remove("ta-now"); c.classList.add("ta-skip"); }
            show("飛ばした: " + why);
            await sleep(jitter(900, 1400));
            continue;
          }
          pop.step(1, "ok", aiNote || pop.dateText(text));
          // ③ いいねボタンまでスクロール → 押す
          pop.step(2, "run");
          await sleep(jitter(700, 1300));
          pop.step(2, "ok");
          if (stop) break;
          pop.step(3, "run");
          let lr, lt;
          if (modeKey === "thanks") {
            // いいね返し: 画面の「ありがとう」と同じ送り先
            lr = await post("/like/like?id=" + id, {});
            lt = await lr.text();
          } else {
            lr = await post("/search/like_from_profile", { id: uid });
            lt = await lr.text();
          }
          if (!lr.ok) throw new Error(M.btn + " " + lr.status);
          const alertMsg = (lt.match(/alert\(\s*["']([^"']{1,80})/) || [])[1];
          if (alertMsg) return finish("東カレ側で止まりました: " + plain(alertMsg));
          // 押せたかを東カレの返事で確かめる(ボタンが「いいね済み」に変わる)
          if (modeKey !== "thanks" && (!/user_buttons/.test(lt) || lt.includes("post_like(" + uid + ")"))) throw new Error("いいねが反映されませんでした");
          if (modeKey === "thanks") {
            // 本当に返せたか: 一覧を読み直して、その人の「ありがとう」が消えているか確かめる
            const chk = await fetch("/like/receives", { credentials: "include" }).then((r) => r.text()).catch(() => "");
            if (chk && chk.includes(`/like/like?id=${id}"`)) throw new Error("ありがとうが反映されませんでした");
            const b = document.querySelector(`a[href="/like/like?id=${id}"]`);
            if (b) { b.textContent = "マッチ！"; b.removeAttribute("href"); }
          }
          pop.step(3, "ok", modeKey === "thanks" ? "マッチしました" : "いいねしました");
          tally("likes");
          // メッセージ付きいいね(プレミアム): 書いてあれば、いいねの後にメッセージも送る
          if (cfg.msg && msgOk && modeKey !== "thanks" && !stop) {
            pop.step(4, "run");
            await sleep(jitter(800, 1500));
            try {
              await fetch("/friend/direct_message/" + uid, { credentials: "include", headers: xhr });
              const mr = await post("/friend/send_direct_message?id=" + uid, { utf8: "✓", "message_mb4[content]": cfg.msg, commit: "送信" });
              const mt = await mr.text();
              const am = (mt.match(/alert\(\s*["']([^"']{1,80})/) || [])[1];
              if (!mr.ok || am || /プレミアム|有料会員/.test(plain(mt))) {
                msgOk = false;
                pop.step(4, "skip", am ? plain(am) : "送れませんでした（以降はいいねだけ）");
              } else {
                sentMsg++;
                pop.step(4, "ok", "送りました");
              }
            } catch (e) {
              msgOk = false;
              pop.step(4, "skip", "送れませんでした（以降はいいねだけ）");
            }
          }
          liked++;
          errors = 0;
          done.add(modeKey === "thanks" ? id : uid);
          LS(DONE_KEY, [...done].slice(-5000));
          if (c) { c.classList.remove("ta-now"); c.classList.add("ta-liked"); }
          show("");
          // 人っぽい間隔。50人ごとに少し長めに休む
          await sleep(liked % 50 === 0 ? jitter(15000, 30000) : jitter(1500, 3500));
        } catch (e) {
          errors++;
          pop.step(3, "skip", "うまくいきませんでした");
          show("うまくいかなかったので次へ（" + (e.message || e) + "）");
          if (errors >= 3) return finish("通信エラーが続いたので止めました。少し待ってからもう一度どうぞ");
          await sleep(5000);
        }
      }
      if (!stop) finish(`完了！ ${M.btn} ${liked}、飛ばした ${skipped}`);
      else {
        // 停止の直前に送り終わった分も数に入れて表示し直す
        $("ta-lkt").textContent = `${M.fab.split(" ")[0]} ${liked} / ${cfg.count}　飛ばした ${skipped}`;
        $("ta-lkx").textContent = `停止しました（${M.btn} ${liked}、飛ばした ${skipped}）`;
      }
    }

    function finish(msg) {
      flushTally();
      if (finished) return;
      finished = true;
      try { wake && wake.release(); } catch (e) {}
      pop.close();
      $("ta-lkx").textContent = msg;
      $("ta-lks2").textContent = "閉じる";
      $("ta-lks2").onclick = () => {
        run.classList.remove("open");
        fab.style.display = "";
        if (msgFab) msgFab.style.display = "";
        $("ta-lks2").textContent = "停止";
        $("ta-lks2").onclick = stopNow;
      };
    }
  }

  // ---------- トーク画面: 返信案 ----------
  const chatMatch = path.match(/^\/friend\/chat\/(\d+)/);
  if (!chatMatch) return;
  const pid = chatMatch[1];
  const box = document.getElementById("message_mb4_content");
  if (!box) return;

  function readMessages() {
    const out = [];
    let date = "";
    document.querySelectorAll("#messages > li").forEach((li) => {
      if (!(li.id || "").startsWith("message_")) {
        date = li.textContent.trim() || date;
        return;
      }
      const st = (li.getAttribute("style") || "").replace(/\s/g, "");
      let from = "them";
      if (st.includes("text-align:center")) from = "system";
      else if (st.includes("text-align:right")) from = "me";
      const body = li.querySelector('div[style*="word-break"]') || li.querySelector("div");
      const text = body ? body.innerText.trim() : "";
      out.push({ id: li.id.replace("message_", ""), from, text: text || (li.querySelector("img") ? "[画像]" : ""), date });
    });
    return out;
  }

  function partnerInfo() {
    const name = (document.querySelector(".headerBarCenter") || {}).textContent || "";
    const icon = document.querySelector(".headerBarRight a");
    const m = icon && (icon.getAttribute("style") || "").match(/url\('?([^')]+)'?\)/);
    return { name: name.trim(), photo: m ? m[1].replace("_100x100", "_300x300") : "" };
  }

  let profileText = null;
  async function loadProfile() {
    if (profileText !== null) return profileText;
    try {
      const r = await fetch("/friend/show_friend?id=" + pid, {
        headers: { "X-Requested-With": "XMLHttpRequest", Accept: "text/javascript, application/javascript" },
        credentials: "same-origin",
      });
      let s = await r.text();
      s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\"/g, '"').replace(/\\\//g, "/").replace(/\\n/g, "\n");
      const doc = new DOMParser().parseFromString(s, "text/html");
      doc.querySelectorAll("script,style").forEach((e) => e.remove());
      profileText = doc.body.innerText.replace(/\n\s*\n+/g, "\n").slice(0, 3000);
    } catch (e) {
      profileText = "";
    }
    return profileText;
  }

  // パネル
  const panel = document.createElement("div");
  panel.id = "ta-panel";
  panel.innerHTML = '<div id="ta-bar"><span id="ta-auto" class="ta-pill">AI</span><button id="ta-days">📅 候補日</button><button id="ta-again">↻ 作り直す</button><button id="ta-close">×</button></div><div id="ta-list"></div><div id="ta-mini">✨ 返信案をひらく ▲</div>';
  document.body.appendChild(panel);
  const list = panel.querySelector("#ta-list");
  const auto = panel.querySelector("#ta-auto");

  // ✨ボタンは入力欄の左に置き、入力欄をそのぶん右にずらす(メッセージには重ならない)
  const go = document.createElement("button");
  go.id = "ta-go";
  go.type = "button";
  go.textContent = "✨";
  go.setAttribute("aria-label", "返信案");
  const boxWrap = box.parentElement;
  if (boxWrap) {
    boxWrap.style.marginLeft = "44px";
    boxWrap.style.position = "relative";
    const footer = document.getElementById("footer") || boxWrap.parentElement;
    (footer || document.body).style.position = (footer && getComputedStyle(footer).position === "static") ? "relative" : "";
    (footer || document.body).appendChild(go);
  }

  // ボタンやパネルの高さぶん、メッセージの下に余白を足して一番下まで読めるようにする
  // 東カレのトークは iScroll で動いているので、ページではなく iScroll の位置で「一番下を見ているか」を判断する
  // (前はページの位置で見ていたため、いつも「一番下」と判断され、1分ごとに勝手に一番下へ戻していた)
  function nearBottom() {
    const sc = window.myScroll;
    if (sc && typeof sc.y === "number") return sc.y <= (sc.maxScrollY || 0) + 120;
    const doc = document.scrollingElement || document.documentElement;
    return doc.scrollHeight - (doc.scrollTop + window.innerHeight) < 120;
  }
  // 東カレがもともと付けている下の余白(入力欄のぶん)。これを消さないように、足すだけにする
  const ulBase = (() => { const u = document.getElementById("messages"); return u ? parseFloat(getComputedStyle(u).paddingBottom) || 0 : 0; })();
  // 入力欄(画面の下に固定)の上端。最後のメッセージがこれより下に潜ったら、その分だけ余白を足す
  function footTop() {
    const f = document.getElementById("new_message_mb4");
    let el = f;
    while (el && el !== document.body) { if (getComputedStyle(el).position === "fixed") return el.getBoundingClientRect().top; el = el.parentElement; }
    return f ? f.getBoundingClientRect().top : window.innerHeight;
  }
  let mini = false; // 案を出したまま、下に小さく畳んでいる状態
  function fitWrapper() {
    const keep = nearBottom();
    const has = list.childElementCount > 0;
    if (!has) mini = false;
    panel.classList.toggle("open", has && !mini);
    panel.classList.toggle("mini", has && mini);
    // 右下の「📝 付箋」「⚡ 今すぐ送る」が出ている間は、その高さぶん下をあけて、最新のメッセージに重ねない
    const cb = document.getElementById("ta-chatbar");
    const cbH = cb && !cb.classList.contains("hide") && cb.offsetHeight ? cb.offsetHeight + 16 : 0;
    const extra = has ? panel.offsetHeight + 12 : cbH;
    const ul = document.getElementById("messages");
    // スクロールする枠(iScroll の枠、なければ画面)のうち、下に固定された入力欄の裏に隠れている高さ。
    // 東カレの枠は入力欄の裏まで伸びていることがあり、そのままだと一番下までスクロールしても最後のメッセージが入力欄に隠れる
    const sc = window.myScroll;
    const frameBottom = sc && sc.wrapper ? sc.wrapper.getBoundingClientRect().bottom : window.innerHeight;
    const hidden = Math.max(0, Math.ceil(frameBottom - footTop()));
    const apply = (more) => {
      const need = hidden + extra + 8 + more; // 隠れる分 + 右下のボタンや返信案 + すき間
      if (ul) ul.style.paddingBottom = Math.max(ulBase, need) + "px";
      document.body.style.paddingBottom = extra ? extra + "px" : "";
      try {
        if (sc && sc.refresh) {
          sc.refresh();
          if (keep) sc.scrollTo(0, sc.maxScrollY, 0);
        } else if (keep) {
          window.scrollTo(0, (document.scrollingElement || document.documentElement).scrollHeight); // iScroll がない画面
        }
      } catch (e) { /* ignore */ }
    };
    apply(0);
    if (keep && ul) {
      // 念のため: 一番下まで動かしても最後のメッセージが入力欄や右下のボタンにかかっていたら、その分だけ足す
      const last = [...ul.children].reverse().find((x) => x.offsetHeight);
      const limit = footTop() - (cbH && !has ? cbH : 0) - 8;
      const over = last ? Math.ceil(last.getBoundingClientRect().bottom - limit) : 0;
      if (over > 0) apply(over);
    }
  }
  window.addEventListener("resize", () => setTimeout(fitWrapper, 200)); // 画面の向き・キーボード・ズームが変わったとき
  setTimeout(fitWrapper, 1500); // 東カレの画面が出そろってから、もう一度合わせる

  function paintHint() {
    return; // 🔔 返信待ちの表示はやめた
    const h = document.createElement("span");
    h.className = "ta-hint";
    h.textContent = "🔔 返信待ち";
    panel.querySelector("#ta-bar").prepend(h);
  }

  function paintAuto() {
    paintHint();
    let tm = panel.querySelector("#ta-bar .ta-timer");
    if (state.auto && state.auto[pid]) {
      if (!tm) { tm = document.createElement("span"); tm.className = "ta-timer"; tm.dataset.pid = pid; tm.dataset.long = "1"; auto.after(tm); }
    } else if (tm) tm.remove();
    const on = !!state.enabled[pid];
    auto.className = "ta-pill" + (on ? " on" : "");
    auto.textContent = on ? "AI オン" : "AI";
  }
  loadState().then(paintAuto);
  // AI が自動で送ったメッセージに小さなロボットの印(自分の画面だけ。相手には見えない)
  const ROBOT = '<svg viewBox="0 0 24 24" width="13" height="13" aria-label="AIが送信" style="vertical-align:-2px">'
    + '<line x1="12" y1="2.5" x2="12" y2="5.5" stroke="#B08D57" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="2.4" r="1.4" fill="#B08D57"/>'
    + '<rect x="4" y="6" width="16" height="13" rx="4.5" fill="#B08D57"/><circle cx="9" cy="12.3" r="1.8" fill="#fff"/><circle cx="15" cy="12.3" r="1.8" fill="#fff"/>'
    + '<rect x="2" y="10.5" width="2" height="4" rx="1" fill="#B08D57"/><rect x="20" y="10.5" width="2" height="4" rx="1" fill="#B08D57"/></svg>';
  let aiTexts = [];
  const normT = (t) => String(t || "").replace(/\s/g, "");
  function markAi() {
    if (!aiTexts.length) return;
    document.querySelectorAll("#messages > li").forEach((li) => {
      if (li.dataset.taAi || !(li.id || "").startsWith("message_")) return;
      const st = (li.getAttribute("style") || "").replace(/\s/g, "");
      if (!st.includes("text-align:right")) return;
      const body = li.querySelector('div[style*="word-break"]');
      if (!body || !aiTexts.includes(normT(body.innerText))) return;
      li.dataset.taAi = "1";
      const m = document.createElement("span");
      m.className = "ta-ai";
      m.style.cssText = "display:inline-block;margin:0 4px;opacity:.9";
      m.innerHTML = ROBOT;
      const tm = li.querySelector('[style*="font-size:9px"]'); // 時刻の横に出す
      if (tm) tm.prepend(m); else body.parentElement.insertBefore(m, body);
    });
  }
  api("/assist/autotexts?pid=" + pid).then((r) => { aiTexts = (r.texts || []).map(normT); markAi(); }).catch(() => {});
  new MutationObserver(markAi).observe(document.getElementById("messages") || document.body, { childList: true, subtree: true });

  // ---------- 付箋(その子だけへの軌道修正)と「今すぐ送る」 ----------
  // メッセージを長押し(またはバーの「📝 付箋」)で、「ここで誘うべし」などの指示を貼る。AI は次の返信からそれに従う
  const nst = document.createElement("style");
  nst.textContent = `
    #ta-chatbar{position:fixed;right:8px;bottom:calc(56px + env(safe-area-inset-bottom,0px));z-index:49;display:flex;gap:8px;align-items:center}
    #ta-chatbar.hide{display:none}
    #ta-chatbar button{min-height:40px;box-shadow:0 2px 8px rgba(0,0,0,.2);border:1px solid ${GOLD};background:#fff;color:#6d5631;border-radius:18px;padding:0 12px;font-size:13px;font-weight:bold}
    #ta-chatbar .ta-now{background:${GOLD};color:#fff}
    #ta-chatbar .ta-now[disabled]{opacity:.6}
    .ta-sticky{list-style:none;margin:0 12px 4px;text-align:right}
    .ta-sticky.them{text-align:left}
    .ta-sticky .tab{display:inline-flex;align-items:center;gap:4px;max-width:78%;min-height:26px;padding:2px 10px;border:0;border-radius:4px 4px 4px 12px;
      background:#fff6a8;color:#5c5018;font-size:11px;box-shadow:0 1px 3px rgba(0,0,0,.2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;touch-action:manipulation}
    .ta-sticky .full{display:none;text-align:left;margin-top:4px;max-width:78%;background:#fff6a8;color:#3d3510;border-radius:4px 4px 4px 14px;padding:8px 10px;
      font-size:13px;line-height:1.5;box-shadow:0 2px 6px rgba(0,0,0,.25)}
    .ta-sticky.them .full{margin-right:auto}
    .ta-sticky:not(.them) .full{margin-left:auto}
    .ta-sticky.open .full{display:block}
    .ta-sticky .del{display:block;margin:6px 0 0 auto;border:1px solid #c9b440;background:#fff;color:#6b5f20;border-radius:14px;min-height:30px;padding:0 12px;font-size:12px}
    #ta-noteedit{position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom,0px) + 8px);z-index:99996;background:#fffbe0;border:1px solid #d9c860;border-radius:14px;padding:12px;box-shadow:0 8px 30px rgba(0,0,0,.35)}
    #ta-noteedit textarea{width:100%;box-sizing:border-box;min-height:70px;font-size:16px;border:1px solid #d9c860;border-radius:10px;padding:8px}
    #ta-noteedit .row{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
    #ta-noteedit button{min-height:40px;border-radius:20px;border:1px solid #c9b440;background:#fff;padding:0 16px;font-size:14px;font-weight:bold}
    #ta-noteedit .ok{background:#e2c93c;border-color:#e2c93c;color:#3d3510}`;
  document.head.appendChild(nst);
  let notes = [];
  const liText = (li) => { const b = li && li.querySelector('div[style*="word-break"]'); return b ? b.innerText.trim() : ""; };
  const lastHerLi = () => [...document.querySelectorAll("#messages > li")].filter((li) => (li.id || "").startsWith("message_") && !(li.getAttribute("style") || "").replace(/\s/g, "").includes("text-align:right")).pop();
  function paintNotes() {
    const sc = window.myScroll;
    const atBottom = !sc || sc.y <= (sc.maxScrollY || 0) + 60; // 一番下を見ていたら、貼ったあとも一番下に戻す
    const opened = new Set([...document.querySelectorAll(".ta-sticky.open")].map((x) => x.dataset.id));
    document.querySelectorAll(".ta-sticky").forEach((x) => x.remove());
    const ul = document.getElementById("messages");
    for (const n of notes) {
      const li = n.mid && document.getElementById("message_" + n.mid);
      const st = document.createElement("li");
      const mine = li && (li.getAttribute("style") || "").replace(/\s/g, "").includes("text-align:right");
      st.className = "ta-sticky" + (li && !mine ? " them" : "");
      // ふだんは1行の小さなタブだけ(相手のメッセージを押し出さない)。押すと中身が開く
      st.dataset.id = n.id;
      if (opened.has(n.id)) st.classList.add("open");
      const short = n.text.length > 14 ? n.text.slice(0, 14) + "…" : n.text;
      st.innerHTML = `<button class="tab" aria-expanded="${opened.has(n.id)}">📝 ${esc(short)}${n.global ? " 🌐" : ""}</button>`
        + `<div class="full"><b style="font-size:11px;color:#8a7a2a;display:block">📝 付箋(AI への指示)</b>${esc(n.text)}`
        + `${n.global ? `<span style="display:block;margin-top:4px;font-size:11px;color:#6b5f20">🌐 全員に効くようナレッジにも追加: ${esc(n.rule || "")}</span>` : ""}`
        + `<button class="del">はがす</button></div>`;
      st.querySelector(".tab").addEventListener("click", () => {
        const o = st.classList.toggle("open");
        st.querySelector(".tab").setAttribute("aria-expanded", String(o));
        try { window.myScroll && window.myScroll.refresh(); } catch (e) { /* ignore */ }
      });
      st.querySelector(".del").addEventListener("click", () => {
        api("/assist/notes", { pid, del: n.id }).then((r) => { notes = r.notes || []; paintNotes(); }).catch(() => {});
      });
      if (li) li.after(st); else if (ul) ul.appendChild(st);
    }
    try {
      if (sc && sc.refresh) { sc.refresh(); if (atBottom && sc.scrollTo) sc.scrollTo(0, sc.maxScrollY, 0); }
    } catch (e) { /* ignore */ }
  }
  function editNote(li) {
    document.getElementById("ta-noteedit")?.remove();
    const q = liText(li).slice(0, 60);
    const box = document.createElement("div");
    box.id = "ta-noteedit";
    box.innerHTML = `<div style="font-size:13px;color:#6b5f20;margin-bottom:6px">📝 ${q ? `「${esc(q)}${liText(li).length > 60 ? "…" : ""}」に付箋を貼る` : "付箋を貼る"}<br><span style="font-size:11px">AI は次の返信からこの指示に従います。「この言い回しはないわ」のような全体へのダメ出しは、ナレッジにも足して全員に効かせます</span></div>`
      + `<textarea placeholder="例: ここで誘うべし / 場所は新宿じゃなくて自分の最寄りの代々木上原で"></textarea><div class="row"><button class="cancel">やめる</button><button class="ok">貼る</button></div>`;
    document.body.appendChild(box);
    const ta = box.querySelector("textarea");
    setTimeout(() => ta.focus(), 50);
    box.querySelector(".cancel").addEventListener("click", () => box.remove());
    box.querySelector(".ok").addEventListener("click", () => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      box.querySelector(".ok").disabled = true;
      api("/assist/notes", { pid, mid: li ? li.id.replace("message_", "") : "", quote: q, text })
        .then((r) => { notes = r.notes || []; paintNotes(); box.remove(); document.getElementById("ta-coach")?.remove(); try { localStorage.setItem("ta_note_coach", "9"); } catch (e) {} })
        .catch((e) => { box.querySelector(".ok").disabled = false; alert(e.message || "貼れませんでした"); });
    });
  }
  // 長押し(0.5秒)で、そのメッセージに付箋を貼る
  const msgs = document.getElementById("messages");
  if (msgs) {
    let lpT = null, lpX = 0, lpY = 0, lpLi = null;
    msgs.addEventListener("touchstart", (e) => {
      const li = e.target.closest && e.target.closest('#messages > li[id^="message_"]');
      if (!li || (e.target.closest && e.target.closest(".ta-notehint"))) return;
      lpLi = li;
      const t = e.touches[0]; lpX = t.clientX; lpY = t.clientY;
      lpT = setTimeout(() => { lpT = null; if (navigator.vibrate) navigator.vibrate(15); editNote(li); }, 500);
    }, { passive: true });
    const cancelLp = (e) => { if (!lpT) return; const t = e.touches && e.touches[0]; if (!t || Math.hypot(t.clientX - lpX, t.clientY - lpY) > 10) { clearTimeout(lpT); lpT = null; } };
    msgs.addEventListener("touchmove", cancelLp, { passive: true });
    // 軽くタップしたメッセージ(相手のでも自分のでも)の横に「📝 AIに指示」を出す
    msgs.addEventListener("touchend", () => { if (lpT) { clearTimeout(lpT); lpT = null; paintNoteHint(lpLi); } }, { passive: true });
    msgs.addEventListener("click", (e) => { const li = e.target.closest && e.target.closest('#messages > li[id^="message_"]'); if (li && !e.target.closest(".ta-notehint")) paintNoteHint(li); }); // パソコン
    msgs.addEventListener("contextmenu", (e) => { const li = e.target.closest && e.target.closest('#messages > li[id^="message_"]'); if (li) { e.preventDefault(); editNote(li); } }); // パソコンは右クリック
  }
  // 右下: 「⚡ 今すぐ送る」(自動返信を待っている相手だけ)
  const cbar = document.createElement("div");
  cbar.id = "ta-chatbar";
  cbar.innerHTML = '<button class="ta-now" hidden>⚡ 今すぐ送る</button>';
  document.body.appendChild(cbar);
  setTimeout(fitWrapper, 0); // 付箋ボタンの高さぶん、下をあける
  // 返信案のシートが開いている間は引っ込める(かぶらないように)
  new MutationObserver(() => cbar.classList.toggle("hide", panel.classList.contains("open"))).observe(panel, { attributes: true, attributeFilter: ["class"] });
  const nowBtn = cbar.querySelector(".ta-now");
  const paintNow = () => { nowBtn.hidden = !(state.enabled && state.enabled[pid] && state.auto && state.auto[pid] && state.auto[pid].at); fitWrapper(); };
  nowBtn.addEventListener("click", () => {
    nowBtn.disabled = true; nowBtn.textContent = "⚡ 作って送っています…(10秒ほど)";
    api("/assist/sendnow", { pid }).then((r) => {
      if (r.ok) { nowBtn.textContent = "✓ 送りました"; setTimeout(() => location.reload(), 1200); }
      else { nowBtn.disabled = false; nowBtn.textContent = "⚡ 今すぐ送る"; alert(r.error || "送れませんでした"); }
    }).catch((e) => { nowBtn.disabled = false; nowBtn.textContent = "⚡ 今すぐ送る"; alert(e.message || "送れませんでした"); });
  });
  loadState().then(paintNow);
  setInterval(paintNow, 60000); // 状態は上の1分ごとの取り直しで新しくなっている(二重に取りに行かない)
  // 気づいてもらう工夫: (1) 相手の最新メッセージの横に小さな「📝」 (2) 最初の数回だけ吹き出しで案内
  const nst2 = document.createElement("style");
  nst2.textContent = `
    .ta-notehint{display:inline-flex;align-items:center;gap:2px;margin:2px 0 0 6px;padding:2px 8px;min-height:26px;border:1px dashed #c9b440;border-radius:13px;
      background:#fffbe0;color:#8a7a2a;font-size:11px;vertical-align:middle;touch-action:manipulation}
    #ta-coach{position:fixed;right:8px;bottom:calc(70px + env(safe-area-inset-bottom,0px));z-index:49;max-width:250px;background:#3d3510;color:#fff;
      border-radius:12px;padding:10px 32px 10px 12px;font-size:13px;line-height:1.5;box-shadow:0 4px 14px rgba(0,0,0,.3)}
    #ta-coach button{position:absolute;right:4px;top:4px;border:0;background:none;color:#fff;font-size:18px;min-width:28px;min-height:28px}
`;
  document.head.appendChild(nst2);
  function paintNoteHint(li) {
    const was = document.querySelector(".ta-notehint");
    const same = was && li && was.dataset.for === li.id;
    document.querySelectorAll(".ta-notehint").forEach((x) => x.remove());
    if (!li || same) return; // 同じメッセージをもう一度タップしたら引っ込める
    const body = li.querySelector('div[style*="word-break"]');
    if (!body) return;
    const b = document.createElement("button");
    b.className = "ta-notehint";
    b.textContent = "📝 AIに指示";
    b.setAttribute("aria-label", "このメッセージに付箋を貼ってAIに指示する");
    b.dataset.for = li.id;
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); b.remove(); editNote(li); });
    body.after(b);
  }
  let coachN = 0; try { coachN = +localStorage.getItem("ta_note_coach") || 0; } catch (e) {}
  if (coachN < 3 && document.querySelector("#messages > li[id^='message_']")) {
    try { localStorage.setItem("ta_note_coach", String(coachN + 1)); } catch (e) {}
    const c = document.createElement("div");
    c.id = "ta-coach";
    c.innerHTML = "<b>📝 付箋でAIに指示できます</b><br>相手のでも自分のでも、メッセージをタップすると「📝 AIに指示」が出ます。「ここで誘って」「この言い方はなし」などを貼ると、AI が次の返信から従います<button aria-label=\"閉じる\">×</button>";
    const close = () => { c.remove(); try { localStorage.setItem("ta_note_coach", "9"); } catch (e) {} };
    c.querySelector("button").addEventListener("click", close);
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 12000);
  }
  api("/assist/notes?pid=" + pid).then((r) => { notes = r.notes || []; paintNotes(); }).catch(() => {});
  // 開いたトークの最後のメッセージを「本人が見た」として覚えておく(裏の処理が既読をつけないように)
  setTimeout(() => {
    const real = readMessages().filter((m) => m.from !== "system");
    if (real.length) api("/assist/seen", { pid, text: real[real.length - 1].text.slice(0, 200) }).catch(() => {});
  }, 1500);
  // AIオンなのに、まだ「AIが返信します」と伝えていないトークでは、自動返信が始まらないことを知らせる
  function disclosureHint() {
    if (!state.enabled[pid]) return;
    const told = readMessages().some((m) => m.from === "me" && /AI|ＡＩ|エーアイ/.test(m.text || ""));
    if (!told && !state.profileAi) note("自動返信は、プロフィールの自己紹介に「AI」と書くか、このトークで「AI」を含むメッセージを送ったあとに始まります");
  }
  auto.addEventListener("click", () => {
    auto.textContent = "…";
    api("/assist/toggle", { pid }).then((r) => { state.enabled[pid] = r.on; paintAuto(); disclosureHint(); }).catch(paintAuto);
  });

  panel.querySelector("#ta-close").addEventListener("click", () => {
    list.innerHTML = "";
    fitWrapper();
  });

  let queue = [];
  let choice = null; // 選んだ案の記録(送信まで持つ)
  let shown = null;  // 画面に出した案(選ばずに自分で書いた場合も学習に使う)
  function context() {
    return readMessages().filter((m) => m.from !== "system").slice(-4).map((m) => ({ from: m.from, text: m.text.slice(0, 200) }));
  }
  function sendChoice() {
    if (!choice || !choice.sent.length) return;
    api("/assist/choice", Object.assign({ pid, context: context() }, choice)).catch(() => {});
    choice = null;
    shown = null;
  }
  let total = 0;
  function put(text) {
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  }

  function note(t) {
    mini = false;
    list.innerHTML = "";
    const n = document.createElement("div");
    n.className = "ta-note";
    n.textContent = t;
    list.appendChild(n);
    fitWrapper();
  }

  // 画面を開いた瞬間に裏で案を作り始めておく(押したときにはもうできている)
  let pending = null;
  function request(fresh) {
    const info = partnerInfo();
    return loadProfile().then((profile) => api("/assist/draft", {
      pid, fresh: !!fresh,
      partner: { name: info.name },
      messages: readMessages(),
      profile,
      photo: info.photo,
    }));
  }
  function prefetch() {
    // 相手の返事待ち(最後が自分の発言)のときは先回りで作らない。押したときに作る(使わない案の費用を減らすため)
    const real = readMessages().filter((m) => m.from !== "system");
    if (real.length && real[real.length - 1].from === "me") return;
    pending = request(false);
    pending.then(() => go.classList.add("ready")).catch(() => { pending = null; });
  }
  prefetch();
  // まだ自分から1通も送っていない(新しいマッチ)なら、1通目の案を自動で開く
  if (!readMessages().some((m) => m.from === "me") && pending) {
    pending.then(() => { if (!document.getElementById("ta-panel")?.classList.contains("open")) showDrafts(false); }).catch(() => {});
  }

  async function showDrafts(fresh) {
    go.disabled = true;
    go.textContent = "…";
    go.classList.remove("ready");
    const t0 = Date.now();
    try {
      const p = fresh || !pending ? request(fresh) : pending;
      pending = null;
      const quick = await Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 150))]);
      if (!quick) note("返信案を作っています…");
      const { drafts } = await p;
      shown = drafts;
      mini = false;
      list.innerHTML = "";
      drafts.forEach((d) => {
        const ps = Array.isArray(d) ? d : [d];
        const c = document.createElement("div");
        c.className = "ta-card";
        ps.forEach((t, i) => {
          const b = document.createElement("div");
          b.textContent = t;
          if (i) b.style.cssText = "margin-top:6px;padding-top:6px;border-top:1px dashed #e6dcc8";
          c.appendChild(b);
        });
        if (ps.length > 1) {
          const tag = document.createElement("div");
          tag.className = "ta-note";
          tag.style.padding = "4px 0 0";
          tag.textContent = ps.length + "通に分けて送ります";
          c.appendChild(tag);
        }
        c.addEventListener("click", () => {
          // どの案を選んだか(と選ばなかった案)を覚えておき、送ったときに学習データとして送る
          choice = { chosen: ps, others: drafts.filter((x) => x !== d).map((x) => (Array.isArray(x) ? x : [x])), sent: [] };
          queue = ps.slice(1);
          total = ps.length;
          put(ps[0]);
          if (queue.length) note(`1/${total}通目を入れました。送信すると次が自動で入ります`);
          else { list.innerHTML = ""; fitWrapper(); }
        });
        list.appendChild(c);
      });
      const n = document.createElement("div");
      n.className = "ta-note";
      n.textContent = "タップすると入力欄に入ります。直してから送信できます ";
      list.appendChild(n);
      fitWrapper();
    } catch (e) {
      note("うまく作れませんでした: " + e.message);
    } finally {
      go.disabled = false;
      go.textContent = "✨";
    }
  }
  go.addEventListener("click", () => {
    if (panel.classList.contains("open")) { mini = true; fitWrapper(); return; } // 開いていれば畳む
    if (panel.classList.contains("mini")) { mini = false; fitWrapper(); return; } // 畳んでいれば開く
    showDrafts(false);
  });
  panel.querySelector("#ta-mini").addEventListener("click", () => { mini = false; fitWrapper(); });
  // パネルの外(メッセージ部分など)をタップしたら、案は残したまま下に畳む
  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("open")) return;
    if (panel.contains(e.target) || go.contains(e.target)) return;
    mini = true;
    fitWrapper();
  }, true);
  panel.querySelector("#ta-again").addEventListener("click", () => showDrafts(true));

  // 📅 候補日: カレンダーから10日分。チェックで候補に入れる/外す
  panel.querySelector("#ta-days").addEventListener("click", async () => {
    note("カレンダーを読み込み中…");
    try {
      await renderDays(list, () => { pending = null; go.classList.remove("ready"); });
      const done = document.createElement("div");
      done.className = "ta-note";
      const back = document.createElement("a");
      back.textContent = "→ この候補で返信案を作る";
      back.style.color = GOLD;
      back.addEventListener("click", () => showDrafts(true));
      done.appendChild(back);
      list.appendChild(done);
      fitWrapper();
    } catch (e) {
      note("読み込めませんでした。もう一度押してください");
    }
  });

  // 送ったメッセージは文体の見本として覚える
  const form = document.getElementById("new_message_mb4");
  if (form) fixSend(form, box);
  if (form) {
    form.addEventListener("submit", () => {
      const t = box.value.trim();
      if (t) api("/assist/sent", { text: t, pid }).catch(() => {});
      if (t && !choice && shown) {
        // 案は見たけど、どれも選ばず自分で書いて送った = 全部いまいちだった
        choice = { chosen: null, others: shown.map((x) => (Array.isArray(x) ? x : [x])), sent: [] };
      }
      if (t && choice) {
        choice.sent.push(t);
        if (!queue.length) setTimeout(sendChoice, 500); // 最後の1通を送ったら記録
      }
      if (queue.length) {
        // 送信が終わって入力欄が空になったら、次の1通を入れる
        const next = queue.shift();
        const n = total - queue.length;
        const wait = setInterval(() => {
          if (box.value.trim() === "" || box.value.trim() !== t) {
            clearInterval(wait);
            put(next);
            if (queue.length) note(`${n}/${total}通目を入れました。送信すると次が入ります`);
            else note(`${n}/${total}通目(最後)を入れました`);
          }
        }, 300);
        setTimeout(() => clearInterval(wait), 15000);
      }
    }, true);
  }

  fitWrapper();
})();

// ---------- 送信ボタン: 1回押したら必ず1回だけ送る ----------
// iPhone ではキーボードが出ている時に送信を押すと、指が触れた瞬間に入力欄のフォーカスが外れてキーボードが閉じ、
// 画面がずれて指を離した位置がボタンから外れる → 送られない。これが「押したのに送られない」の原因。
// 指が触れた瞬間にフォーカスを外させず(キーボードは出たまま)、指を離したら1回だけ送る。送信中は二度押しを無視する。
function fixSend(form, box) {
  const btn = form.querySelector('input[type="submit"],button[type="submit"],input[name="commit"],button:not([type="button"])');
  if (!btn || btn.dataset.taSend) return;
  btn.dataset.taSend = "1";
  btn.style.touchAction = "manipulation";
  let busy = 0, sentText = "", sx = 0, sy = 0;
  const unlock = () => { busy = 0; btn.style.opacity = ""; };
  const send = () => {
    if (busy) return;
    if (!box.value.trim()) return;
    busy = Date.now(); sentText = box.value;
    btn.style.opacity = ".5"; // 送信中のしるし
    if (form.requestSubmit) form.requestSubmit(btn); else btn.click();
  };
  btn.addEventListener("touchstart", (e) => {
    e.preventDefault(); e.stopPropagation(); // ここでキーボードを閉じさせない(画面がずれない)
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY;
  }, { passive: false, capture: true });
  btn.addEventListener("touchend", (e) => {
    e.preventDefault(); e.stopPropagation();
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - sx, t.clientY - sy) > 30) return; // ずらして離したら送らない
    send();
  }, { passive: false, capture: true });
  // 同じ文の二度送りを止める(送信中・送った直後)
  form.addEventListener("submit", (e) => {
    const same = box.value === sentText;
    if (busy && same && Date.now() - busy > 50 && Date.now() - busy < 8000) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!busy) { busy = Date.now(); sentText = box.value; btn.style.opacity = ".5"; }
  }, true);
  // 送れたら(入力欄が空になる/文が変わる)すぐ戻す。8秒たっても変わらなければ、失敗とみて押せるように戻す
  setInterval(() => { if (busy && (box.value !== sentText || Date.now() - busy > 8000)) unlock(); }, 250);
}
