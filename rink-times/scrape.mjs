#!/usr/bin/env node
// Fetch each rink's public-skate page, extract sessions, write data/rink-times.{json,ics}.
//
//   node rink-times/scrape.mjs            # all rinks
//   node rink-times/scrape.mjs churchill  # just these ids
//
// Parsers (see sources.json): "churchill" = live scrape of a SportsEngine calendar,
// "static" = hand-entered weekly rules that expire, "none" = not automatable (reason is shown).
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ical from 'node-ical';
import { htmlToText, parseChurchill, isFreeSkate, sanitizeLlm, expand, toIcs, parseDoverPdfText, parseRecdesk, parseExeterSheet, selectPublicFromInstances } from './lib.mjs';

const run = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
const DATA = join(here, 'data');
const UA = 'Mozilla/5.0 (compatible; FamilyCalendarRinkBot/1.0)';
const WINDOW_DAYS = 28;

const readJson = async (p, fallback) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fallback; } };

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || '';
  if (!/html|text/.test(ct)) throw new Error(`non-HTML content (${ct.split(';')[0]})`);
  const html = await res.text();
  if (/<title>\s*Just a moment/i.test(html)) throw new Error('blocked by bot challenge');
  return htmlToText(html);
}

const withPrice = (arr, price) => arr.map((s) => ({ ...s, price: s.price ?? price ?? null }));

async function scrapeDover(src) {
  const res = await fetch(src.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const links = [...new Set([...html.matchAll(/href="([^"]*\/ice-arena\/[^"]+\.pdf)"/gi)].map((m) => new URL(m[1], src.url).href))];
  if (!links.length) throw new Error('no schedule PDFs linked on the page');
  const dir = await mkdtemp(join(tmpdir(), 'dover-'));
  const all = [];
  for (const [i, link] of links.entries()) {
    const r = await fetch(link, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) continue;
    const f = join(dir, `${i}.pdf`);
    await writeFile(f, Buffer.from(await r.arrayBuffer()));
    const { stdout } = await run('pdftotext', ['-layout', f, '-']);
    all.push(...parseDoverPdfText(stdout));
  }
  await rm(dir, { recursive: true, force: true });
  if (!all.length) throw new Error('could not read any sessions from the PDFs (layout changed?)');
  return withPrice(all, 'Resident adult $9, youth/senior $7; non-resident $12/$9; 3 & under free');
}

async function scrapeRecdesk(src, ctx) {
  const base = new URL(src.url).origin;
  const page = await fetch(src.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!page.ok) throw new Error(`HTTP ${page.status}`);
  const cookie = (page.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const mdy = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
  const from = new Date(`${ctx.today}T00:00:00Z`);
  const to = new Date(from.getTime() + 60 * 86400e3);
  const res = await fetch(`${base}/Community/Calendar/GetCalendarItems`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-requested-with': 'XMLHttpRequest', cookie, 'user-agent': UA },
    body: JSON.stringify({ facilityId: src.facilityId, startDate: mdy(from), endDate: mdy(to), getChildren: 'false', SelectedView: 'month', SelectedMonth: String(from.getUTCMonth() + 1), SelectedYear: String(from.getUTCFullYear()) }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`calendar API HTTP ${res.status}`);
  return withPrice(parseRecdesk(await res.json()), src.price);
}

async function scrapeIcs(src, ctx) {
  const res = await fetch(src.icsUrl, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`ICS HTTP ${res.status}`);
  const data = await ical.async.parseICS(await res.text());
  const from = new Date(`${ctx.today}T00:00:00-05:00`);
  const to = new Date(from.getTime() + (WINDOW_DAYS + 1) * 86400e3);
  const instances = [];
  for (const ev of Object.values(data)) {
    if (ev.type !== 'VEVENT') continue;
    for (const o of ical.expandRecurringEvent(ev, { from, to, includeOverrides: true, excludeExdates: true })) {
      instances.push({ summary: String(o.summary?.val ?? o.summary ?? ''), start: o.start, end: o.end, allDay: o.isFullDay || o.event?.datetype === 'date' });
    }
  }
  return withPrice(selectPublicFromInstances(instances), src.price);
}

async function scrapeSheet(src) {
  const html = await (await fetch(src.sheetUrl + '/pubhtml', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })).text();
  const gids = [...new Set([...html.matchAll(/gid=(\d+)/g)].map((m) => m[1]))];
  if (!gids.length) throw new Error('no sheet tabs found');
  let best = { days: 0, sessions: [] };
  for (const gid of gids) {
    const r = await fetch(`${src.sheetUrl}?gid=${gid}&single=true&output=csv`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) continue;
    const parsed = parseExeterSheet(await r.text());
    if (parsed.days > best.days) best = parsed;
  }
  if (!best.days) throw new Error('no dated tab found in the sheet (layout changed?)');
  return withPrice(best.sessions, src.price);
}

async function scrapeRink(src, ctx) {
  if (src.parser === 'none') throw Object.assign(new Error(src.reason), { status: 'manual' });
  if (src.parser === 'static') {
    if (ctx.today > src.expires) throw Object.assign(new Error(`hand-entered hours expired ${src.expires}; re-check ${src.url}`), { status: 'stale' });
    return { sessions: expand(sanitizeLlm(src.rules), ctx.today, WINDOW_DAYS), note: src.rules.note || '' };
  }
  if (src.parser === 'dover-pdf') return { sessions: await scrapeDover(src), note: 'Read from the monthly schedule PDFs. Public skate only (no stick/puck).' };
  if (src.parser === 'recdesk') return { sessions: await scrapeRecdesk(src, ctx), note: src.note || '' };
  if (src.parser === 'gsheet') return { sessions: await scrapeSheet(src), note: src.note || '' };
  if (src.parser === 'ics') return { sessions: await scrapeIcs(src, ctx), note: src.note || '' };
  const text = await fetchText(src.url);
  const dated = parseChurchill(text).filter((s) => isFreeSkate(s.title));
  const sessions = dated.map((s) => ({ date: s.date, start: s.start, end: s.end, title: s.title, price: null }));
  return { sessions, note: sessions.length ? 'Current month only.' : 'No public skate sessions found on the calendar page.' };
}

async function main() {
  const only = process.argv.slice(2);
  const sources = (await readJson(join(here, 'sources.json'), [])).filter((s) => !only.length || only.includes(s.id));
  const prev = await readJson(join(DATA, 'rink-times.json'), { rinks: [] });
  const prevById = Object.fromEntries(prev.rinks.map((r) => [r.id, r]));
  const now = new Date();
  const nowEt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now); // YYYY-MM-DD
  const ctx = { today: nowEt };

  const rinks = [];
  for (const src of sources) {
    const old = prevById[src.id];
    const base = { id: src.id, name: src.name, town: src.town, url: src.url };
    try {
      const { sessions, note } = await scrapeRink(src, ctx);
      const fresh = sessions.filter((s) => s.date >= nowEt);
      rinks.push({ ...base, status: fresh.length ? 'ok' : 'no-data', note, lastChecked: now.toISOString(), lastSuccess: fresh.length ? now.toISOString() : old?.lastSuccess || null, sessions: fresh });
      console.log(`${src.id.padEnd(16)} ${fresh.length ? 'ok' : 'no-data'}  ${fresh.length} sessions`);
    } catch (e) {
      // Keep last good sessions (minus past ones) so a transient failure doesn't blank the calendar.
      const kept = (old?.sessions || []).filter((s) => s.date >= nowEt);
      rinks.push({ ...base, status: e.status || 'failed', note: `Last check failed: ${e.message}`, lastChecked: now.toISOString(), lastSuccess: old?.lastSuccess || null, sessions: kept });
      console.log(`${src.id.padEnd(16)} ${e.status || 'FAILED'}  ${e.message}  (kept ${kept.length})`);
    }
  }
  // Rinks not re-scraped this run (when ids were passed) are carried over unchanged.
  for (const r of prev.rinks) if (!rinks.some((x) => x.id === r.id) && only.length) rinks.push(r);

  await mkdir(DATA, { recursive: true });
  const out = { generatedAt: now.toISOString(), rinks };
  await writeFile(join(DATA, 'rink-times.json'), JSON.stringify(out, null, 1) + '\n');
  await writeFile(join(DATA, 'rink-times.ics'), toIcs(rinks, now));
  const ok = rinks.filter((r) => r.status === 'ok').length;
  console.log(`\n${ok}/${rinks.length} rinks have upcoming sessions; ${rinks.reduce((n, r) => n + r.sessions.length, 0)} sessions total.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
