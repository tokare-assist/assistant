// Google カレンダー(非公開 iCal URL)を Worker から直接読む。日程の話のときに最新の予定で候補日を作り直すため。
// bot/calendar_slots.py の days() と同じルール(平日は19〜22時、休日は13〜22時が空いていれば候補)。
const WEEKDAY = "日月火水木金土";
const DAY = 86400e3;
const JST = 9 * 3600e3;

function unfold(text) {
  return text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
}
// "20261228T190000Z" / "20261228T190000"(日本時間とみなす) / "20261228"(終日)
function parseTime(params, v) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const allDay = !h || /VALUE=DATE(?!-)/.test(params);
  const utc = Date.UTC(+y, +mo - 1, +d, +(h || 0), +(mi || 0), +(s || 0));
  return { t: z ? utc : utc - JST, allDay };
}
const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// [start, end] の間の予定(busy)を [{s, e}] で返す
export function busyFromIcs(ics, start, end) {
  const out = [];
  let ev = null;
  for (const line of unfold(ics)) {
    if (line === "BEGIN:VEVENT") { ev = { ex: [] }; continue; }
    if (line === "END:VEVENT") {
      if (ev && ev.s && !/TRANSPARENT/i.test(ev.transp || "") && !/CANCELLED/i.test(ev.status || "")) expand(ev, start, end, out);
      ev = null;
      continue;
    }
    if (!ev) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const head = line.slice(0, i), val = line.slice(i + 1);
    const [name, ...ps] = head.split(";");
    const params = ps.join(";");
    if (name === "DTSTART") ev.s = parseTime(params, val);
    else if (name === "DTEND") ev.e = parseTime(params, val);
    else if (name === "RRULE") ev.rrule = val;
    else if (name === "EXDATE") for (const x of val.split(",")) { const p = parseTime(params, x); if (p) ev.ex.push(p.t); }
    else if (name === "TRANSP") ev.transp = val;
    else if (name === "STATUS") ev.status = val;
    else if (name === "RECURRENCE-ID") ev.recur = true;
  }
  return out;
}

function expand(ev, start, end, out) {
  const s0 = ev.s.t;
  const dur = ev.e ? ev.e.t - s0 : ev.s.allDay ? DAY : 3600e3;
  const push = (t) => { if (t < end && t + dur > start && !ev.ex.includes(t)) out.push({ s: t, e: t + dur }); };
  if (!ev.rrule) return push(s0);
  const r = Object.fromEntries(ev.rrule.split(";").map((kv) => kv.split("=")));
  const until = r.UNTIL ? (parseTime("", r.UNTIL) || {}).t : Infinity;
  const count = r.COUNT ? +r.COUNT : Infinity;
  const step = +(r.INTERVAL || 1);
  let n = 0;
  if (r.FREQ === "DAILY") {
    for (let t = s0; t <= Math.min(until, end) && n < count; t += DAY * step, n++) push(t);
  } else if (r.FREQ === "WEEKLY") {
    const days = r.BYDAY ? r.BYDAY.split(",").map((d) => BYDAY[d.slice(-2)]) : [new Date(s0 + JST).getUTCDay()];
    const wd0 = new Date(s0 + JST).getUTCDay();
    for (let w = s0 - wd0 * DAY; w <= Math.min(until, end) && n < count; w += 7 * DAY * step) {
      for (const d of days.sort()) {
        const t = w + d * DAY;
        if (t < s0) continue;
        if (t > until || n >= count) break;
        n++;
        push(t);
      }
    }
  } else if (r.FREQ === "MONTHLY" || r.FREQ === "YEARLY") {
    const d0 = new Date(s0);
    for (let k = 0; n < count; k += step) {
      const d = new Date(d0);
      if (r.FREQ === "MONTHLY") d.setUTCMonth(d0.getUTCMonth() + k); else d.setUTCFullYear(d0.getUTCFullYear() + k);
      const t = d.getTime();
      if (t > Math.min(until, end)) break;
      n++;
      push(t);
    }
  } else push(s0);
}

// 明日から n 日分の空き具合(KV の cal_days と同じ形)。読めなければ null
export async function liveCalDays(env, n = 10) {
  if (!env.GOOGLE_CALENDAR_ICS) return null;
  const r = await fetch(env.GOOGLE_CALENDAR_ICS, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const ics = await r.text();
  const today = Math.floor((Date.now() + JST) / DAY) * DAY - JST; // 今日0時(日本時間)
  const start = today + DAY, end = start + n * DAY;
  const busy = busyFromIcs(ics, start, end);
  const out = [];
  for (let i = 0; i < n; i++) {
    const d0 = start + i * DAY;
    const dj = new Date(d0 + JST);
    const wd = dj.getUTCDay();
    const holiday = wd === 0 || wd === 6;
    const [h0, h1] = holiday ? [13, 22] : [19, 22];
    const s = d0 + h0 * 3600e3, e = d0 + h1 * 3600e3;
    out.push({
      date: dj.toISOString().slice(0, 10), label: `${dj.getUTCMonth() + 1}/${dj.getUTCDate()}(${WEEKDAY[wd]})`,
      weekend: holiday, free: !busy.some((b) => b.s < e && b.e > s), slot: holiday ? "昼〜" : "19時〜",
    });
  }
  return out;
}

// 日程の話のときに呼ぶ: 最新のカレンダーで cal_days を作り直す
export async function refreshCalendar(env) {
  const days = await liveCalDays(env).catch(() => null);
  if (!days) return false;
  const before = await env.KV.get("cal_days");
  const now = JSON.stringify(days);
  if (before !== now) await env.KV.put("cal_days", now).catch(() => {});
  return true;
}
