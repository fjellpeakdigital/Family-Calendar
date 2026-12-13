#!/usr/bin/env node
// Fetch each rink's public-skate page, extract sessions, write data/rink-times.{json,ics}.
//
//   node rink-times/scrape.mjs            # all rinks
//   node rink-times/scrape.mjs churchill  # just these ids
//
// Parsers (see sources.json): "churchill" = live scrape of a SportsEngine calendar,
// "static" = hand-entered weekly rules that expire, "none" = not automatable (reason is shown).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToText, parseChurchill, isFreeSkate, sanitizeLlm, expand, toIcs } from './lib.mjs';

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

async function scrapeRink(src, ctx) {
  if (src.parser === 'none') throw Object.assign(new Error(src.reason), { status: 'manual' });
  if (src.parser === 'static') {
    if (ctx.today > src.expires) throw Object.assign(new Error(`hand-entered hours expired ${src.expires}; re-check ${src.url}`), { status: 'stale' });
    return { sessions: expand(sanitizeLlm(src.rules), ctx.today, WINDOW_DAYS), note: src.rules.note || '' };
  }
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
