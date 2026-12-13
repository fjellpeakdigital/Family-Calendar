// Pure helpers for the rink-times scraper (no network, easy to test).
import { createHash } from 'node:crypto';

export const TZ = 'America/New_York';
const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&amp;/g, '&').replace(/&#0?39;|&#8217;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;|&ndash;/g, '–')
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// ---- time helpers --------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** Offset (ms) of TZ from UTC at the given UTC instant. */
function tzOffsetMs(utcMs) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time in America/New_York -> UTC Date. */
export function localToUtc(dateStr, hhmm) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let utc = guess - tzOffsetMs(guess);
  utc = guess - tzOffsetMs(utc);
  return new Date(utc);
}

export function to24(h, m, ap) {
  h = Number(h) % 12;
  if (/p/i.test(ap)) h += 12;
  return `${pad(h)}:${pad(Number(m || 0))}`;
}

// ---- Churchill (SportsEngine month calendar) -----------------------------

/** Parse the text of a SportsEngine month calendar into dated sessions. */
export function parseChurchill(text) {
  const lines = text.split('\n');
  const mi = lines.findIndex((l) => new RegExp(`^(${MONTHS.join('|')}) \\d{4}$`).test(l));
  if (mi < 0) return [];
  const [monthName, yearStr] = lines[mi].split(' ');
  let year = Number(yearStr);
  let month = MONTHS.indexOf(monthName) + 1;

  let i = lines.indexOf('Saturday', mi) + 1;
  const sessions = [];
  let day = null;
  let prev = null;
  let started = false;
  const timeRe = /^(?:\w+day), (\d{1,2}):(\d{2})(am|pm) \w+$/i;
  const endRe = /^(\d{1,2}):(\d{2})(am|pm) \w+$/i;

  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^\d{1,2}$/.test(l) && Number(l) <= 31) {
      const n = Number(l);
      if (prev === null && n > 7) { month -= 1; if (month < 1) { month = 12; year -= 1; } }
      else if (prev !== null && n < prev) { month += 1; if (month > 12) { month = 1; year += 1; } }
      prev = n; day = n; started = true;
      continue;
    }
    if (!started) continue;
    const t = timeRe.exec(l);
    if (t && lines[i + 1] === '-' && endRe.test(lines[i + 2] || '')) {
      const title = lines[i - 1];
      const e = endRe.exec(lines[i + 2]);
      sessions.push({
        date: ymd(year, month, day),
        start: to24(t[1], t[2], t[3]),
        end: to24(e[1], e[2], e[3]),
        title,
      });
    }
  }
  return sessions;
}

/** Keep public/free/family skates; drop stick & puck, hockey, lessons. */
export function isFreeSkate(title) {
  const s = title.toLowerCase();
  if (/stick|puck|hockey|lesson|learn|drop-?in|league|camp|program|class|figure|curling|bocce/.test(s)) return false;
  return /skat/.test(s);
}

// ---- Dover (monthly PDF, via `pdftotext -layout`) -------------------------

/** "10-11:50am" / "12-1:50pm" -> {start,end} 24h. Start's am/pm is inferred from the end. */
export function parseRange(str) {
  const m = /^(\d{1,2})(?::(\d{2}))?-(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(str);
  if (!m) return null;
  const end = to24(m[3], m[4], m[5]);
  let start = to24(m[1], m[2], m[5]);
  if (start >= end) start = to24(m[1], m[2], /pm/i.test(m[5]) ? 'am' : 'pm');
  return start < end ? { start, end } : null;
}

export function parseDoverPdfText(text) {
  const head = /^\s*([A-Za-z]+)\s+(\d{4})\s+DOVER ARENA PUBLIC SKATE SCHEDULE/im.exec(text);
  if (!head) return [];
  const month = MONTHS.findIndex((x) => x.toLowerCase() === head[1].toLowerCase()) + 1;
  const year = Number(head[2]);
  if (!month) return [];
  const sessions = [];
  let anchors = null;
  let cols = null;
  const flush = () => {
    if (!anchors) return;
    for (const [i, a] of anchors.entries()) {
      let name = null;
      for (const c of cols[i]) {
        if (/^NO\b/i.test(c)) { name = null; continue; }
        if (/(PS|Public Skate)$/i.test(c)) { name = /instruct/i.test(c) ? 'Instructional public skate' : 'Public skate'; continue; }
        const r = parseRange(c);
        if (r && name) { sessions.push({ date: ymd(year, month, a.n), ...r, title: name }); name = null; }
      }
    }
  };
  for (const raw of text.split('\n')) {
    const stripped = raw.replace(/Public Skate Fees/, (m) => ' '.repeat(m.length));
    if (/^[\s\d]+$/.test(stripped) && /\d/.test(stripped)) {
      flush();
      anchors = [...stripped.matchAll(/\d{1,2}/g)].map((m) => ({ n: Number(m[0]), pos: m.index }));
      cols = anchors.map(() => []);
      continue;
    }
    if (!anchors) continue;
    for (const m of raw.matchAll(/\S+(?: \S+)*/g)) {
      const c = m[0];
      if (!/(PS|Public Skate)$/i.test(c) && !/^\d{1,2}(:\d{2})?-\d/.test(c)) continue;
      let best = 0;
      anchors.forEach((a, i) => { if (Math.abs(a.pos - m.index) < Math.abs(anchors[best].pos - m.index)) best = i; });
      if (Math.abs(anchors[best].pos - m.index) <= 8) cols[best].push(c);
    }
  }
  flush();
  return sessions;
}

// ---- Manchester (RecDesk GetCalendarItems JSON) ---------------------------

/** Times in this feed carry a "Z" but are local wall-clock times (verified against the rink page). */
export function parseRecdesk(json, matchRe = /public skate/i) {
  return (json.Events || [])
    .filter((e) => matchRe.test(e.EventName) && !e.AllDay)
    .map((e) => {
      const [date, s] = e.StartTimeISO8601.split('T');
      const [date2, en] = e.EndTimeISO8601.split('T');
      return date === date2 ? { date, start: s.slice(0, 5), end: en.slice(0, 5), title: e.EventName.trim() } : null;
    })
    .filter(Boolean);
}

// ---- ICS feeds -------------------------------------------------------------

/** UTC instant -> {date, hhmm} in America/New_York. */
export function utcToEt(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}:${p.minute}` };
}

/**
 * instances: [{summary, start: Date, end: Date, allDay: bool}]. Keeps public-skate sessions,
 * drops games/stick/freestyle, and removes any day with an all-day "closed" entry.
 */
export function selectPublicFromInstances(instances, { include = /public\s+(skat|session)/i, exclude = /stick|freestyle|\bvs\b|hockey|lesson|learn|private|party/i } = {}) {
  const closed = new Set();
  for (const i of instances) if (i.allDay && /closed/i.test(i.summary)) closed.add(utcToEt(new Date(i.start.getTime() + 12 * 3600e3)).date);
  const out = [];
  for (const i of instances) {
    if (i.allDay || !include.test(i.summary) || exclude.test(i.summary)) continue;
    const s = utcToEt(i.start), e = utcToEt(i.end);
    if (s.date !== e.date || closed.has(s.date)) continue;
    out.push({ date: s.date, start: s.hhmm, end: e.hhmm, title: i.summary.replace(/\s+/g, ' ').trim() });
  }
  return out;
}

// ---- Exeter (published Google Sheet, one CSV per tab) ---------------------

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const MON3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Parse one tab. Returns {days, sessions}; days = length of the tab's date range (0 if it has no range title). */
export function parseExeterSheet(csv, { include = /public skate|santa skate/i, exclude = /private|coach|alumni|team|national|prep|learn/i } = {}) {
  const rows = parseCsv(csv);
  const title = rows.flat().find((c) => /\d{4}/.test(c) && /\d/.test(c)) || '';
  const m = /(\d{1,2})(?:st|nd|rd|th)\s+([A-Za-z]+)\s+(\d{4})\s*-\s*(\d{1,2})(?:st|nd|rd|th)\s+([A-Za-z]+)\s+(\d{4})/.exec(title);
  if (!m) return { days: 0, sessions: [] };
  const startMonth = MON3.indexOf(m[2].slice(0, 3).toLowerCase());
  const startYear = Number(m[3]);
  const days = Math.round((Date.UTC(m[6], MON3.indexOf(m[5].slice(0, 3).toLowerCase()), m[4]) - Date.UTC(startYear, startMonth, m[1])) / 86400e3) + 1;
  const sessions = [];
  const seen = new Set();
  for (const r of rows) {
    const d = /^\w{3}, (\w{3}) (\d{1,2})$/.exec((r[2] || '').trim());
    const t = /^(\d{1,2}):(\d{2}) (AM|PM) - (\d{1,2}):(\d{2}) (AM|PM)$/.exec((r[5] || '').trim());
    const name = (r[4] || '').trim();
    if (!d || !t || !include.test(name) || exclude.test(name) || r[6]) continue;
    const mon = MON3.indexOf(d[1].toLowerCase());
    const year = mon < startMonth ? startYear + 1 : startYear;
    const s = { date: ymd(year, mon + 1, Number(d[2])), start: to24(t[1], t[2], t[3]), end: to24(t[4], t[5], t[6]), title: name.replace(/\s+\d{1,2}(:\d{2})?\s*(a|p)m?$/i, '').trim() };
    const k = `${s.date}|${s.start}|${s.end}`;
    if (!seen.has(k)) { seen.add(k); sessions.push(s); }
  }
  return { days, sessions };
}

// ---- LLM output validation / expansion -----------------------------------

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validate whatever the model returned; drop anything malformed. */
export function sanitizeLlm(raw) {
  const out = { weekly: [], dated: [], closed: [], note: '' };
  if (!raw || typeof raw !== 'object') return out;
  for (const w of Array.isArray(raw.weekly) ? raw.weekly : []) {
    const days = (Array.isArray(w.days) ? w.days : []).filter((d) => DOW.includes(d));
    if (!days.length || !TIME_RE.test(w.start || '') || !TIME_RE.test(w.end || '')) continue;
    out.weekly.push({
      days, start: w.start, end: w.end,
      label: String(w.label || 'Public skate').slice(0, 60),
      from: DATE_RE.test(w.from || '') ? w.from : null,
      until: DATE_RE.test(w.until || '') ? w.until : null,
      price: w.price ? String(w.price).slice(0, 80) : null,
    });
  }
  for (const d of Array.isArray(raw.dated) ? raw.dated : []) {
    if (!DATE_RE.test(d.date || '') || !TIME_RE.test(d.start || '') || !TIME_RE.test(d.end || '')) continue;
    out.dated.push({ date: d.date, start: d.start, end: d.end, label: String(d.label || 'Public skate').slice(0, 60), price: d.price ? String(d.price).slice(0, 80) : null });
  }
  out.closed = (Array.isArray(raw.closed) ? raw.closed : []).filter((d) => DATE_RE.test(d));
  out.note = raw.note ? String(raw.note).slice(0, 300) : '';
  return out;
}

/** Expand weekly rules + dated entries into concrete sessions in [from, from+days). */
export function expand(llm, fromDate, days = 28) {
  const closed = new Set(llm.closed);
  const out = [];
  const [y, m, d] = fromDate.split('-').map(Number);
  for (let k = 0; k < days; k++) {
    const dt = new Date(Date.UTC(y, m - 1, d + k));
    const date = ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    if (closed.has(date)) continue;
    const dow = DOW[dt.getUTCDay()];
    for (const w of llm.weekly) {
      if (!w.days.includes(dow)) continue;
      if (w.from && date < w.from) continue;
      if (w.until && date > w.until) continue;
      out.push({ date, start: w.start, end: w.end, title: w.label, price: w.price });
    }
    for (const e of llm.dated) if (e.date === date) out.push({ date, start: e.start, end: e.end, title: e.label, price: e.price });
  }
  // de-dupe identical sessions
  const seen = new Set();
  return out.filter((s) => { const k = `${s.date}|${s.start}|${s.end}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

// ---- ICS -----------------------------------------------------------------

const icsEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const utcStamp = (dt) => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function fold(line) {
  const bytes = Buffer.from(line);
  if (bytes.length <= 74) return line;
  const parts = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (parts.length ? 73 : 74)) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

export function toIcs(rinks, generatedAt) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Calendar//Seacoast Rink Times//EN', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Seacoast Public Skate', `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT12H'];
  for (const r of rinks) {
    for (const s of r.sessions) {
      const desc = [
        s.price ? `Price: ${s.price}` : null,
        r.note || null,
        'Times are scraped automatically and can change - confirm with the rink.',
        `Source: ${r.url}`,
        `Last checked: ${r.lastChecked}`,
      ].filter(Boolean).join('\n');
      L.push('BEGIN:VEVENT',
        `UID:${r.id}-${s.date}-${s.start.replace(':', '')}@rink-times`,
        `DTSTAMP:${utcStamp(generatedAt)}`,
        `DTSTART:${utcStamp(localToUtc(s.date, s.start))}`,
        `DTEND:${utcStamp(localToUtc(s.date, s.end))}`,
        `SUMMARY:${icsEsc(`${s.title} - ${r.name}`)}`,
        `LOCATION:${icsEsc(`${r.name}, ${r.town}`)}`,
        `URL:${r.url}`,
        `DESCRIPTION:${icsEsc(desc)}`,
        'END:VEVENT');
    }
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

export { WEEKDAY_NAMES };
