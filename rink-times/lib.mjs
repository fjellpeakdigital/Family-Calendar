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
