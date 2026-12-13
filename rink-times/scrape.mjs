#!/usr/bin/env node
// Fetch each rink's public-skate page, extract sessions, write data/rink-times.{json,ics}.
//
//   node rink-times/scrape.mjs            # all rinks
//   node rink-times/scrape.mjs churchill  # just these ids
//
// ANTHROPIC_API_KEY is only needed for rinks whose parser is "llm". Without it those rinks
// keep their previous results (or are marked "no-key").
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToText, parseChurchill, isFreeSkate, sanitizeLlm, expand, toIcs, sha, ymd } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const DATA = join(here, 'data');
const MODEL = process.env.RINK_MODEL || 'claude-haiku-5-5';
const PROMPT_VERSION = 1;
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

const PROMPT = (today, text) => `Today is ${today}. Below is the text of a hockey rink / town recreation web page. Extract ONLY the public skating sessions (public skate, open skate, family skate, fun skate, free skate). Ignore stick & puck, hockey, lessons, leagues, camps, parties, and rentals.

Return ONLY a JSON object, no prose, with this shape:
{
 "weekly": [{"days": ["MO","TU"], "start": "13:00", "end": "14:30", "label": "Public skate", "from": "YYYY-MM-DD or null", "until": "YYYY-MM-DD or null", "price": "short text or null"}],
 "dated": [{"date": "YYYY-MM-DD", "start": "HH:MM", "end": "HH:MM", "label": "Public skate", "price": null}],
 "closed": ["YYYY-MM-DD"],
 "note": "one short sentence of caveats, e.g. times posted monthly, or empty string"
}
Rules: 24-hour HH:MM times. "weekly" is for recurring weekday patterns; "from"/"until" are the season or validity range if stated. "dated" is for one-off dates. "closed" lists dates with no skating (holidays). Do not guess: if the page has no public skate times, return empty arrays and explain in "note". Never invent times.

PAGE TEXT:
${text}`;

async function llmExtract(text, today, cache) {
  const key = sha(`${PROMPT_VERSION}|${MODEL}|${text}`);
  if (cache[key]) return { result: cache[key], cached: true, key };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 2000, messages: [{ role: 'user', content: PROMPT(today, text.slice(0, 20000)) }] }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const out = body.content?.map((c) => c.text || '').join('') || '';
  const m = out.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('model returned no JSON');
  const result = sanitizeLlm(JSON.parse(m[0]));
  cache[key] = result;
  return { result, cached: false, key };
}

async function scrapeRink(src, ctx) {
  const text = await fetchText(src.url);
  if (src.parser === 'churchill') {
    const dated = parseChurchill(text).filter((s) => isFreeSkate(s.title));
    const sessions = dated.map((s) => ({ date: s.date, start: s.start, end: s.end, title: s.title, price: null }));
    return { sessions, note: sessions.length ? '' : 'No public skate sessions found on the calendar page.' };
  }
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('ANTHROPIC_API_KEY not set'), { status: 'no-key' });
  const { result } = await llmExtract(text, ctx.today, ctx.cache);
  return { sessions: expand(result, ctx.today, WINDOW_DAYS), note: result.note };
}

async function main() {
  const only = process.argv.slice(2);
  const sources = (await readJson(join(here, 'sources.json'), [])).filter((s) => !only.length || only.includes(s.id));
  const prev = await readJson(join(DATA, 'rink-times.json'), { rinks: [] });
  const prevById = Object.fromEntries(prev.rinks.map((r) => [r.id, r]));
  const cache = await readJson(join(DATA, 'llm-cache.json'), {});
  const now = new Date();
  const nowEt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now); // YYYY-MM-DD
  const ctx = { today: nowEt, cache };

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
  await writeFile(join(DATA, 'llm-cache.json'), JSON.stringify(cache) + '\n');
  const ok = rinks.filter((r) => r.status === 'ok').length;
  console.log(`\n${ok}/${rinks.length} rinks have upcoming sessions; ${rinks.reduce((n, r) => n + r.sessions.length, 0)} sessions total.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
