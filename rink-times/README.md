# Seacoast rink public-skate times

Nightly scraper (`.github/workflows/rink-times.yml`) that reads the 21 rinks listed on
seacoastyouthsports.org/ice-times and writes `data/rink-times.json` and `data/rink-times.ics`.

- `churchill` is parsed deterministically from its SportsEngine month calendar.
- All other rinks go through an LLM extractor (needs the `ANTHROPIC_API_KEY` repo secret). Results are
  cached by page-text hash in `data/llm-cache.json`, so the API is only called when a page changes.
- If a rink fails, its last good sessions are kept and `status`/`note` in the JSON say what happened.

## Use in Google Calendar / the dashboard
Calendar settings -> Add calendar -> From URL, paste the raw GitHub URL of `rink-times/data/rink-times.ics`
(the repo must be public for Google to fetch it). It then appears in the dashboard like any other calendar.
Google refreshes subscribed feeds only every several hours.

## Run locally
    node --test rink-times/lib.test.mjs
    ANTHROPIC_API_KEY=... node rink-times/scrape.mjs [rink-id ...]

Known gaps: Wolfeboro's link 404s on the Seacoast page; Rochester, Scarborough, Newburyport and Somersworth
returned 403 to scripts; some rinks render times with JavaScript and will come back "no-data".
