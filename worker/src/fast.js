// GitHub Actions を使わずに Worker だけで済ませる速い処理。
// うまくいかなかったとき(ログイン切れなど)は false を返し、呼び出し側が GitHub Actions に任せる。
import { fetchChatList, fetchChat, fetchProfile, sendMessage, lastText, tk, sameLast } from "./toukare.js";
import { makeDrafts, cachedDrafts, makeNudge, SCHED, APPO_HINT, detectAppo } from "./assist.js";
import { draftCard, carousel } from "./cards.js";
import { trackMatches, bump as bumpStats } from "./extras.js";
import { logAuto } from "./autolog.js";

const getJSON = async (env, key, def = null) => {
  const v = await env.KV.get(key);
  return v === null ? def : JSON.parse(v);
};
// 書き込みは失敗しても止めない(無料枠の上限に達した日でも読むだけで動けるように)
const putJSON = (env, key, v) => env.KV.put(key, JSON.stringify(v)).catch(() => {});

const nowJst = () => {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

// 一覧: 最新の20人を取り直し、保存済みの残りとつなげる(1〜2秒)
export async function refreshList(env) {
  const fresh = await fetchChatList(env);
  const old = await getJSON(env, "chats", []);
  if (!fresh) return { chats: old, fresh: false };
  const ids = new Set(fresh.map((c) => c.id));
  const merged = [...fresh, ...old.filter((c) => !ids.has(c.id))].slice(0, 50);
  // 中身が変わったときだけ保存(10分ごとの定期処理で無駄に書き込まない)
  if (JSON.stringify(merged) !== JSON.stringify(old)) {
    await putJSON(env, "chats", merged);
    await putJSON(env, "chats_updated", nowJst());
  }
  return { chats: merged, fresh: true };
}

// 送信: 1通ずつ直接投稿(数秒)。失敗したら false
export async function fastSend(env, pid, parts, { learn = true } = {}) {
  for (let i = 0; i < parts.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    if (!(await sendMessage(env, pid, parts[i]))) return i === 0 ? false : "partial";
  }
  // 自分の送った文章も文体見本に(AI が自動で送った分は入れない: 自分の真似を学ばないように)
  if (!learn) return true;
  const samples = await getJSON(env, "style_samples", []);
  const s = parts.join(" ｜ ");
  if (!samples.includes(s)) await putJSON(env, "style_samples", [...samples, s].slice(-200));
  return true;
}

// 1人分の返信案を作ってカードにする。force=true なら相手の番でなくても作る
async function draftFor(env, c, force) {
  const page = await fetchChat(env, c.id);
  if (!page) return { error: "login" };
  const real = page.messages.filter((m) => m.from !== "system");
  const key = real.length ? real[real.length - 1].id : "first";
  if (!force) {
    if (real.length && real[real.length - 1].from === "me") return { skip: true };
    if ((await env.KV.get(`handled:${c.id}`)) === JSON.stringify(key)) return { skip: true };
  }
  const profile = await fetchProfile(env, c.id);
  const drafts = await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo });
  if (!drafts.length) return { skip: true };
  const job = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  await putJSON(env, `job:${job}`, { pid: c.id, name: c.name, drafts, based_on: key });
  await putJSON(env, `handled:${c.id}`, key);
  return { card: draftCard(job, c, drafts, real.slice(-6)) };
}

export async function fastDraftOne(env, pid) {
  const chats = await getJSON(env, "chats", []);
  const c = chats.find((x) => x.id === pid) || { id: pid, name: pid };
  const r = await draftFor(env, c, true);
  if (r.error) return false;
  return r.card ? [r.card] : [];
}

// 確認: オンの人のうち新着がある人だけ、並行して案を作る
const MAX_FAST = 6;
export async function fastCheck(env) {
  const { chats, fresh } = await refreshList(env);
  if (!fresh) return null;
  const enabled = await getJSON(env, "enabled", {});
  // 一覧の最終メッセージが変わった人を優先(新着の可能性が高い)
  const targets = chats.filter((c) => enabled[c.id]).slice(0, MAX_FAST);
  const results = await Promise.all(targets.map((c) => draftFor(env, c, false).catch((e) => ({ error: e.message }))));
  if (results.some((r) => r.error === "login")) return null;
  const cards = results.filter((r) => r.card).map((r) => r.card);
  const rest = Object.keys(enabled).filter((id) => enabled[id]).length - targets.length;
  return { cards, listed: chats.length, on: Object.values(enabled).filter(Boolean).length, rest };
}

export { carousel };

// ---------- AIオンの人への自動返信 ----------
// 10分ごとに確認し、相手から新着があれば 15〜60分のランダムな間をあけて返す。
// 深夜でも4時前なら返す。返す時刻が4〜9時にかかるときだけ、朝9時〜10時半ごろに回す。
// 本人が AI に返信を手伝ってもらっていると伝えている相手だけが対象:
//   自分のプロフィール(自己紹介など)に「AI」と書いてある → AIオンの全員
//   書いていなくても、そのトークで自分が「AI」を含むメッセージを送っている → その人
const AUTO_MIN = 15, AUTO_MAX = 60;   // 分
const AUTO_DAY_CAP = 12;               // 1人あたり1日の自動返信の上限(相手もボットだった時の暴走よけ)
const MSG_WORDS = /メッセ|返信|返事|やり取り|やりとり|手伝|代筆|文章|チャット/;
const DISCLOSED = /AI|ＡＩ|エーアイ/; // 大文字の AI だけ(mail などの ai に反応しないように)
const rand = (a, b) => a + Math.random() * (b - a);
function dueAt(now) {
  let t = now + rand(AUTO_MIN, AUTO_MAX) * 60e3;
  const j = new Date(t + 9 * 3600e3);
  const h = j.getUTCHours();
  if (h >= 4 && h < 9) {
    j.setUTCHours(9, 0, 0, 0);
    t = j.getTime() - 9 * 3600e3 + rand(0, 90) * 60e3;
  }
  // 確認は10分ごとなので、次の確認の時刻にそろえる(ゲージが0になった時に本当に送られるように)
  return Math.ceil(t / 600e3) * 600e3;
}
// 自分のプロフィール編集ページに「AI」と書いてあるか(最初の1回と、確かめ直しを頼まれたときだけ見る)
// プロフィールの文のうち「AI」を含むものを取り出す
export async function profileAiLines(env) {
  const r = await tk(env, "/account/edit");
  if (r.status !== 200) return null;
  const h = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\n");
  return h.split(/\n|。|！|!/).map((x) => x.trim()).filter((x) => DISCLOSED.test(x)).slice(0, 5);
}
export async function profileDisclosed(env, force = false) {
  const c = (await getJSON(env, "profile_ai", null)) || null;
  if (!force && c) return c.ok; // 定期的には見直さない(確かめ直すのは /assist/profile_check を開いたときだけ)
  try {
    const r = await tk(env, "/account/edit");
    if (r.status !== 200) return c ? c.ok : false;
    const h = (await r.text()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\n");
    // 「AI」と、メッセージ・返信のことが同じ文に書いてあること(「AI関連の仕事」だけでは伝わらないため)
    const ok = h.split(/\n|。|！|!/).some((x) => DISCLOSED.test(x) && MSG_WORDS.test(x));
    await putJSON(env, "profile_ai", { ok, at: Date.now() });
    return ok;
  } catch (e) { return c ? c.ok : false; }
}
// メッセージの日時(日本時間の ms)。日付の区切りは「12/15」「2025/12/15」「今日」「昨日」
function lastMineAt(messages, who = "me") {
  const now = new Date(Date.now() + 9 * 3600e3);
  let at = null;
  for (const m of messages) {
    if (m.from !== who) continue;
    const d = m.date || "", tm = (m.time || "").match(/(\d{1,2}):(\d{2})/);
    let y = now.getUTCFullYear(), mo = now.getUTCMonth() + 1, da = now.getUTCDate();
    const mm = d.match(/(?:(\d{4})[/年])?(\d{1,2})[/月](\d{1,2})/);
    if (/昨日/.test(d)) { const t = new Date(now.getTime() - 86400e3); y = t.getUTCFullYear(); mo = t.getUTCMonth() + 1; da = t.getUTCDate(); }
    else if (mm && !/今日/.test(d)) { y = mm[1] ? +mm[1] : y; mo = +mm[2]; da = +mm[3]; }
    let t = Date.UTC(y, mo - 1, da, tm ? +tm[1] : 0, tm ? +tm[2] : 0) - 9 * 3600e3;
    if (mm && !mm[1] && t > Date.now() + 86400e3) t = Date.UTC(y - 1, mo - 1, da, tm ? +tm[1] : 0, tm ? +tm[2] : 0) - 9 * 3600e3;
    at = t;
  }
  return at;
}
const NUDGE_AFTER_H = 72, NUDGE_UNTIL_D = 10; // 3日以上あいたら。自分の最後の送信から10日を過ぎた人には送らない
const dayKey = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// 定期実行(10分ごと): AIオンの相手に新着があれば、案を作り、時間が来たら自動で返す。
const MAX_PRE = 6;
// 導入直後の学習中か(学習中は自動送信も返信案も止める)。1時間たっても終わらなければ止まったとみなして解除
export async function learning(env) {
  const p = await getJSON(env, "learn_progress", null);
  if (!p || p.finished) return null;
  if (Date.now() - (p.start || 0) > 3600e3) return null;
  return p;
}

// アポの日の終わり(この時刻までは「アポが決まっている」とみなす)
export function appoUntil(x) {
  const m = String(x.start || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 9 * 3600e3 + 24 * 3600e3; // アポの翌日まで
  return (x.at || 0) + 14 * 86400e3;
}

// アポが決まったら記録して、自分あてにメールで知らせる(メールは GitHub 側の処理が送る)
export async function maybeAppo(env, c, real, photo = "") {
  if (real.length < 4) return;
  const done = (await getJSON(env, "appo_list", [])) || [];
  if (done.some((x) => x.pid === c.id)) return; // 1人につき1回
  const last = real[real.length - 1];
  const sig = `${real.length}:${String(last.text || "").slice(0, 40)}`;
  if ((await env.KV.get(`appo_seen:${c.id}`)) === sig) return; // 前に判定したときから新しいメッセージがない
  await env.KV.put(`appo_seen:${c.id}`, sig, { expirationTtl: 30 * 86400 });
  const recent = real.slice(-6).map((m) => m.text || "").join("\n");
  if (!APPO_HINT.test(recent)) return;
  const appo = await detectAppo(env, c, real);
  if (!appo) return;
  const item = { pid: c.id, name: c.name, date: appo.date || "", time: appo.time || "", place: appo.place || "", start: appo.start || "", realName: appo.name || "",
    summary: appo.summary || [appo.date, appo.time, appo.place].filter(Boolean).join(" "), at: Date.now(), mailed: false,
    // 決まるまでのやり取り(メールでトーク風に見せる)
    log: real.slice(-40).map((m) => ({ me: m.from === "me", t: String(m.text || "").slice(0, 300), at: m.at || 0 })), photo: photo || "" };
  const { appoHtml, offLink } = await import("./mailtext.js");
  item.html = appoHtml(item, await offLink(env, "self"));
  // お客さんは販売者のアドレス(tokare.assist.support@gmail.com)から、登録したメールに届く。Gmail の設定はいらない
  const { notifySeller } = await import("./mailtext.js");
  if (await notifySeller(env, "appo", item)) item.mailed = true;
  else if (!env.LICENSE_SERVER && (await env.KV.get("mail_off_self"))) item.mailed = true; // 持ち主が「止める」を押している
  done.push(item);
  // メール用の本文とやり取りは新しい5件だけ残す(毎分読む状態を重くしない)
  const keep = done.slice(-100).map((x, i, arr) => (i < arr.length - 5 ? { ...x, html: undefined, log: undefined } : x));
  await putJSON(env, "appo_list", keep);
  await logAuto(env, [{ pid: c.id, name: c.name, kind: "appo", parts: [`📅 アポ決定: ${done[done.length - 1].summary}`], prev: "" }]);
  if (env.GH_TOKEN && env.GH_REPO) {
    await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/mail.yml/dispatches`, {
      method: "POST", headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "toukare-bot" },
      body: JSON.stringify({ ref: "main" }),
    }).catch(() => {});
  }
}

export async function precompute(env, opts = {}) {
  const { chats, fresh } = await refreshList(env);
  if (!fresh) return 0;
  if (await learning(env)) return 0;
  // 新しいマッチを数えて、まだ送っていない人には1通目の案を先に作る
  await trackMatches(env, chats).catch(() => 0);
  const enabled = await getJSON(env, "enabled", {});
  // AIオンの人を、新着がありそうな人(一覧の最後の文が変わった人)を先に、残りは回ごとに順番を回して見る
  const onList = chats.filter((c) => enabled[c.id] && !c.official); // 公式のお知らせには返さない
  const kl = (await getJSON(env, "known_last", {})) || {};
  const plan = (await getJSON(env, "auto_reply", {})) || {};
  // 1) 送る時刻が来た人 2) 新着がありそうな人 3) 残りを回ごとに順番に
  const due = onList.filter((c) => plan[c.id] && plan[c.id].at && plan[c.id].at <= Date.now() + 60e3);
  const changed = onList.filter((c) => !due.includes(c) && !sameLast(kl[c.id], c.last));
  const rest = onList.filter((c) => !due.includes(c) && !changed.includes(c));
  const off = rest.length ? Math.floor(Date.now() / 600e3) % rest.length : 0;
  const targets = opts.only ? onList.filter((c) => c.id === opts.only) : [...due, ...changed, ...rest.slice(off), ...rest.slice(0, off)];
  const autoBefore = (await getJSON(env, "auto_reply", {})) || {};
  const auto = JSON.parse(JSON.stringify(autoBefore));
  const knownBefore = (await getJSON(env, "known_last", {})) || {};
  const known = { ...knownBefore };
  let made = 0, sent = 0;
  const logs = [];
  const herLast = (msgs) => { const t = msgs.filter((m) => m.from === "them"); return t.length ? String(t[t.length - 1].text || "").slice(0, 200) : ""; };
  const profileOk = targets.length ? await profileDisclosed(env) : false;
  const work = [];
  for (const c of targets) {
    if (work.length >= MAX_PRE) break;
    work.push((async () => {
      const page = await fetchChat(env, c.id);
      if (!page) return;
      known[c.id] = lastText(page.messages);
      const real = page.messages.filter((m) => m.from !== "system");
      await maybeAppo(env, c, real, page.photo).catch(() => {});
      if (!real.length) {
        // まだどちらも送っていない相手を AI オンにしたとき: 1通目(決まった挨拶 + プロフィールに触れた一言)を送る
        const opener = await env.KV.get("opener_text");
        if (!opener || !profileOk || (auto[c.id] && auto[c.id].opened)) return;
        const profile = await fetchProfile(env, c.id);
        const { makeOpenerLine } = await import("./assist.js");
        const line = await makeOpenerLine(env, c, profile).catch(() => "");
        const parts = line ? [opener, line] : [opener];
        if (await fastSend(env, c.id, parts, { learn: false })) {
          auto[c.id] = { opened: true };
          known[c.id] = parts[parts.length - 1];
          logs.push({ pid: c.id, name: c.name, kind: "opener", parts, prev: "" });
          sent++;
        }
        return;
      }
      if (real[real.length - 1].from === "me") {
        // 相手の返事待ち。2日以上止まっていたら、追いメッセージを1回だけ自動で送る(AIオンの人だけ)
        const prev = auto[c.id] || {};
        const lastId = real[real.length - 1].id;
        const at = lastMineAt(page.messages);
        const hours = at ? (Date.now() - at) / 3600e3 : 0;
        const ok = profileOk || real.some((m) => m.from === "me" && DISCLOSED.test(m.text || ""));
        // 決まった文面(設定があれば)を順番に、相手から返事が来るまで最大その数だけ。なければ AI の案を1回だけ
        const texts = (await getJSON(env, "nudge_texts", null)) || null;
        const nc = prev.nc || (prev.nudged ? 1 : 0);
        const maxN = texts && texts.length ? texts.length : 1;
        // アポが決まった相手には追いメッセージを送らない(アポの日を過ぎるまで。日時がわからなければ決まってから2週間)
        const appos = (await getJSON(env, "appo_list", [])) || [];
        const booked = appos.some((x) => String(x.pid) === String(c.id) && Date.now() < appoUntil(x));
        if (booked || !ok || !real.some((m) => m.from === "them") || hours < NUDGE_AFTER_H || hours > NUDGE_UNTIL_D * 24 || nc >= maxN) {
          auto[c.id] = { day: prev.day, n: prev.n, ...(nc ? { nc } : {}) };
          return;
        }
        if (prev.nudgeFor !== lastId) { auto[c.id] = { day: prev.day, n: prev.n, nc, nudgeFor: lastId, from: Date.now(), at: dueAt(Date.now()) }; return; }
        if (Date.now() < prev.at) return;
        const past = (await getJSON(env, `nudge_sent:${c.id}`, [])) || [];
        const parts = texts && texts.length ? [texts[nc]] : await makeNudge(env, c, page.messages, past);
        if (!parts || !parts.length) return;
        if (await fastSend(env, c.id, parts, { learn: false })) {
          await putJSON(env, `nudge_sent:${c.id}`, [...past, ...parts].slice(-10));
          known[c.id] = parts[parts.length - 1];
          auto[c.id] = { day: prev.day, n: prev.n, nc: nc + 1 };
          logs.push({ pid: c.id, name: c.name, kind: "nudge", parts, prev: herLast(real) });
          sent++;
        }
        return;
      }
      const key = real[real.length - 1].id;
      let drafts = await cachedDrafts(env, c.id, page.messages);
      if (!drafts) {
        const profile = await fetchProfile(env, c.id);
        drafts = await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo, auto: true });
        made++;
      }
      if (!profileOk && !real.some((m) => m.from === "me" && DISCLOSED.test(m.text || ""))) {
        auto[c.id] = { key, wait: "disclosure" }; // まだ「AIが返します」と伝えていない
        return;
      }
      let a = auto[c.id];
      // 日時・お店・待ち合わせなど会う段取りの質問は、相手のメッセージから3〜7分で返す(デートが決まりかけているので待たせない)
      const sched = SCHED.test(herLast(real));
      if (!a || a.key !== key || a.wait || (sched && !a.sched)) { // 段取りの質問だと後からわかった予定も早める
        let at;
        if (sched) {
          const herAt = lastMineAt(page.messages, "them") || Date.now();
          at = Math.max(Date.now(), herAt + rand(3, 7) * 60e3);
          const h = new Date(at + 9 * 3600e3).getUTCHours();
          if (h >= 4 && h < 9) at = dueAt(at); // 朝4〜9時は避ける
        } else at = dueAt(Date.now());
        a = auto[c.id] = { key, from: Date.now(), at, day: a && a.day, n: a && a.n, sched };
        if (!sched || at > Date.now() + 60e3) return; // 段取りの質問で時間が来ていれば、この回で送る
      }
      if (Date.now() < a.at) return;
      if (sched) { // 最新のカレンダーで作り直す
        const profile = await fetchProfile(env, c.id);
        drafts = await makeDrafts(env, { pid: c.id, partner: c, messages: page.messages, profile, photo: page.photo, auto: true, fresh: true });
        made++;
      }
      const today = dayKey();
      if (a.day !== today) { a.day = today; a.n = 0; }
      if ((a.n || 0) >= AUTO_DAY_CAP) return;
      const parts = drafts && drafts[0];
      if (!parts || !parts.length) { a.err = "返信案が空"; return; }
      const ok = await fastSend(env, c.id, parts, { learn: false });
      if (ok) {
        a.n = (a.n || 0) + 1;
        a.key = "sent:" + key;
        a.sentAt = Date.now();
        delete a.at;
        known[c.id] = parts[parts.length - 1];
        await putJSON(env, `handled:${c.id}`, key);
        logs.push({ pid: c.id, name: c.name, kind: "reply", parts, prev: herLast(real) });
        sent++;
      } else {
        a.fail = (a.fail || 0) + 1;
        if (a.fail >= 3) a.at = Date.now() + 3600e3; // 失敗が続いたら1時間おいて再挑戦
      }
    })().catch((e) => { auto[c.id] = { ...(auto[c.id] || {}), err: String(e && e.message || e).slice(0, 120), errAt: Date.now() }; }));
  }
  await Promise.all(work);
  if (JSON.stringify(auto) !== JSON.stringify(autoBefore)) await putJSON(env, "auto_reply", auto);
  if (JSON.stringify(known) !== JSON.stringify(knownBefore)) await putJSON(env, "known_last", known);
  if (sent) await bumpStats(env, { autosent: sent });
  await logAuto(env, logs);
  return made;
}

// 「今すぐ送る」: 待ち時間(15〜60分)を飛ばして、この相手にいますぐ AI の返信を送る
export async function sendNow(env, pid) {
  // 定期処理に任せず、この場で 案を作る → 送る までを直接やる(どこで止まったかを必ず返す)
  pid = String(pid);
  const enabled = (await getJSON(env, "enabled", {})) || {};
  if (!enabled[pid]) return { ok: false, error: "この相手は AI オフです" };
  const page = await fetchChat(env, pid);
  if (!page) return { ok: false, error: "トークを開けませんでした(東カレのログインが切れているかもしれません)" };
  const real = page.messages.filter((m) => m.from !== "system");
  const last = real[real.length - 1];
  if (!last || last.from !== "them") return { ok: false, error: "相手からの新しいメッセージがありません" };
  const auto = (await getJSON(env, "auto_reply", {})) || {};
  const prev = auto[pid] || {};
  if (prev.key === "sent:" + last.id) return { ok: false, error: "このメッセージにはもう返信済みです" };
  const ok = (await profileDisclosed(env)) || real.some((m) => m.from === "me" && DISCLOSED.test(m.text || ""));
  if (!ok) return { ok: false, error: "プロフィールに AI の手伝いの一文がないため、自動では送れません" };
  const chats = (await getJSON(env, "chats", [])) || [];
  const c = chats.find((x) => String(x.id) === pid) || { id: pid, name: "" };
  let drafts;
  try {
    const profile = await fetchProfile(env, pid);
    drafts = await makeDrafts(env, { pid, partner: c, messages: page.messages, profile, photo: page.photo, auto: true, fresh: true }); // 付箋など最新の指示で作る
  } catch (e) {
    return { ok: false, error: `返信を作れませんでした: ${String((e && e.message) || e).slice(0, 80)}` };
  }
  const parts = drafts && drafts[0];
  if (!parts || !parts.length) return { ok: false, error: "返信を作れませんでした(案が空でした)。もう一度押してください" };
  const sent = await fastSend(env, pid, parts, { learn: false });
  if (!sent) return { ok: false, error: "東カレに送れませんでした。少し待ってもう一度押してください" };
  const today = dayKey();
  const now = ((await getJSON(env, "auto_reply", {})) || {});
  const a = now[pid] || {};
  if (a.day !== today) { a.day = today; a.n = 0; }
  a.n = (a.n || 0) + 1;
  a.key = "sent:" + last.id;
  a.sentAt = Date.now();
  delete a.at; delete a.wait; delete a.err;
  now[pid] = a;
  await putJSON(env, "auto_reply", now);
  await putJSON(env, `handled:${pid}`, last.id);
  const known = (await getJSON(env, "known_last", {})) || {};
  known[pid] = parts[parts.length - 1];
  await putJSON(env, "known_last", known);
  await bumpStats(env, { autosent: 1 });
  await logAuto(env, [{ pid, name: c.name, kind: "reply", parts, prev: String(last.text || "").slice(0, 200) }]);
  return { ok: true, parts };
}
