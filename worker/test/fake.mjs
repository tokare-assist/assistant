// テスト用の偽物: KV(メモリ)と、東カレ・Claude の偽サーバー(fetch を差し替える)
export function makeEnv(init = {}) {
  const store = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return {
    store,
    KV: {
      async get(k) { return store.has(k) ? store.get(k) : null; },
      async put(k, v) { store.set(k, String(v)); },
      async delete(k) { store.delete(k); },
    },
    ANTHROPIC_API_KEY: "test",
  };
}
export const kv = (env, k) => { const v = env.store.get(k); return v == null ? null : JSON.parse(v); };

const p2 = (n) => String(n).padStart(2, "0");
// 偽の東カレ。chats: { id: { name, messages: [{ from: "me"|"them", text, at(ms) }] } }
export function fakeServer({ chats, now, drafts = [["了解です！"]] }) {
  const log = { opened: [], posted: [], claude: 0 };
  const jst = (ms) => new Date(ms + 9 * 3600e3);
  const chatHtml = (id) => {
    const c = chats[id];
    let html = '<meta name="csrf-token" content="x"><ul id="messages">';
    let lastDate = "";
    c.messages.forEach((m, i) => {
      const d = jst(m.at);
      const ds = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
      if (ds !== lastDate) { html += `<li>${ds}</li>`; lastDate = ds; }
      const style = m.from === "me" ? "text-align:right" : "text-align:left";
      html += `<li id="message_${id}${i}" style="${style}"><div style="word-break:break-all">${m.text}</div><span style="font-size:9px">${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}</span></li>`;
    });
    html += '</ul><form id="new_message_mb4"><input type="hidden" name="authenticity_token" value="x"></form>';
    return html;
  };
  const listHtml = () => Object.entries(chats).map(([id, c]) => {
    const last = c.messages.length ? c.messages[c.messages.length - 1].text : "メッセージ交換を始めましょう";
    // 本物と同じ形の1行。未読があるときだけ赤い数字の札を付ける(本物の札の形は推定)
    const badge = c.unread ? `<p class="radius100 alert_badge" style="position:absolute;right:0;">${c.unread}</p>` : "";
    return `<li style="margin:0 10px;" id="li_friend_${id}"><div style="overflow:hidden;position:relative;"><div style="width:70px;float:left;"><a href="/friend/chat/${id}" class="radius100" style="display:block;background:url('i.jpg') center;">${badge}</a></div>`
      + `<a href="/friend/chat/${id}" style="display:block;margin-left:70px;"><div style="margin:10px 0 5px;position:relative;"><span style="font-size:16px;">${c.name} 25歳</span><span style="font-size:11px;">会社員</span></div>`
      + `<div style="position:absolute;top:5px;right:0;"><span style="font-size:11px;">今日</span></div><div style="position:relative;margin:0 25px 10px 0;">${last}</div></a></div></li>`;
  }).join("");
  const fetch = async (url, opts = {}) => {
    const u = new URL(typeof url === "string" ? url : url.url);
    const ok = (body, type = "text/html") => new Response(body, { status: 200, headers: { "Content-Type": type } });
    if (u.hostname === "api.anthropic.com") {
      log.claude++;
      const body = JSON.parse(opts.body || "{}");
      const isRule = (body.tools || []).some((t) => t.name === "submit_rule");
      const isAppo = (body.tools || []).some((t) => t.name === "submit_appo");
      const hist = JSON.stringify(body.messages || []);
      const input = isRule ? { section: "dating", rule: "昼のアポは組まない" }
        : isAppo ? (/決まり|楽しみにしてます/.test(hist) ? { booked: true, date: "12/29(火)", time: "19:30", place: "渋谷", start: "2026-12-29T19:30", summary: "12/29(火)19:30 渋谷" } : { booked: false })
        : { drafts };
      return ok(JSON.stringify({ content: [{ type: "tool_use", input }], usage: { input_tokens: 100, output_tokens: 20 } }), "application/json");
    }
    if (u.hostname === "tokyo-calendar-date.jp") {
      if (u.pathname === "/friend/index") return ok(listHtml());
      const m = u.pathname.match(/^\/friend\/chat\/(\d+)/);
      if (m) { log.opened.push(m[1]); return ok(chatHtml(m[1])); }
      if (u.pathname === "/friend/post_message") {
        const f = new URLSearchParams(opts.body);
        const id = (opts.headers.Referer || "").match(/chat\/(\d+)/)[1];
        const text = f.get("message_mb4[content]");
        chats[id].messages.push({ from: "me", text, at: now() });
        log.posted.push({ id, text });
        return ok("ok", "text/javascript");
      }
      if (u.pathname.startsWith("/friend/show_friend")) return ok("プロフィール: カフェが好き");
      if (u.pathname === "/account/edit") return ok("<textarea>メッセージの返信はAIに手伝ってもらっています</textarea>");
      return ok("");
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch, log };
}
