# Seacoast rink public-skate times

Nightly job (`.github/workflows/rink-times.yml`, no API keys or paid services) that builds
`data/rink-times.json` and `data/rink-times.ics` for the 21 rinks listed on seacoastyouthsports.org/ice-times.

Each rink in `sources.json` has a `parser`:
- `churchill` - scraped live from its SportsEngine calendar (current month only).
- `static` - weekly hours I read off the rink's page and entered by hand (`rules`), with an `expires` date.
  After that date the rink shows status `stale` and no sessions, so out-of-date hours don't linger.
  Concord, Merrill Fay, Haverhill, Kennebunk, Somersworth.
- `dover-pdf` - Dover's monthly schedule PDFs (read with `pdftotext`). `recdesk` - Manchester's city RecDesk calendar API.
  `ics` - Peabody's own public Google Calendar. `gsheet` - Exeter's published master-calendar Google Sheet.
- `none` - can't be automated; `reason` says why (embedded calendars, JavaScript, 403s, a 404, no posted times).

To update a static rink, edit its `rules` and `expires` in `sources.json` (same shape as the existing ones) and
run `node rink-times/scrape.mjs`. Seasons change a few times a year, so a re-check every Sept and in the spring is enough.

## Use in Google Calendar / the dashboard
Calendar settings -> Add calendar -> From URL, paste the raw GitHub URL of `rink-times/data/rink-times.ics`
(the repo must be public for Google to fetch it). Google refreshes subscribed feeds only every several hours.

## Run locally
    node --test rink-times/lib.test.mjs
    node rink-times/scrape.mjs [rink-id ...]
