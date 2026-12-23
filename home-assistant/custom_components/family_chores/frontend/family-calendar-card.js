/*
 * Family Calendar card for Home Assistant
 * Port of the Family Dashboard calendar (github.com/fjellpeakdigital/Family-Calendar)
 * Reads events from HA calendar entities (e.g. the Google Calendar integration).
 *
 * type: custom:family-calendar-card
 * view: week            # week | 4day | month | agenda
 * height: 620           # px, card body height for week/4day
 * start_hour: 6         # time grid start (0-23)
 * end_hour: 21          # time grid end   (1-24)
 * days: 7               # agenda: how many days ahead
 * people:
 *   - name: Chris
 *     color: "#58A6FF"
 *     calendars: [calendar.chris_s_main_calendar]
 *   - name: Kayla
 *     color: "#FF7EB3"
 *     calendars: [calendar.jones_b_kayla_gmail_com]
 */
const FC_VERSION = "0.1.1";
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PALETTE = ["#58A6FF", "#FF7EB3", "#3FB950", "#F59E0B", "#A371F7", "#39C5CF", "#F85149", "#D29922"];
const CACHE_MS = 5 * 60_000;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const startOfDay = (d) => { const r = new Date(d); r.setHours(0, 0, 0, 0); return r; };
const weekStart = (d) => addDays(startOfDay(d), -d.getDay());
const sameDay = (a, b) => ymd(a) === ymd(b);
const parseDateOnly = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
function rgba(hex, a) {
  const h = hex.replace("#", "");
  const f = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return `rgba(${parseInt(f.slice(0, 2), 16)},${parseInt(f.slice(2, 4), 16)},${parseInt(f.slice(4, 6), 16)},${a})`;
}

class FamilyCalendarCard extends HTMLElement {
  static getStubConfig(hass) {
    const cals = Object.keys(hass?.states || {}).filter((e) => e.startsWith("calendar.")).slice(0, 2);
    return { view: "week", people: cals.map((c, i) => ({ name: hass.states[c].attributes.friendly_name || c, color: PALETTE[i], calendars: [c] })) };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._events = [];
    this._range = null;
    this._fetchedAt = 0;
    this._hidden = new Set();
    this._detail = null;
    this._loading = false;
    this._error = null;
  }

  setConfig(config) {
    if (!config.people && !config.calendars && !config.entities) {
      throw new Error("Add people: (name, color, calendars) or entities: [calendar.x]");
    }
    let people = config.people;
    if (!people) {
      people = (config.entities || config.calendars).map((e, i) => {
        const id = typeof e === "string" ? e : e.entity;
        return { name: (typeof e === "object" && e.name) || null, color: (typeof e === "object" && e.color) || PALETTE[i % PALETTE.length], calendars: [id], _auto: true };
      });
    }
    this._people = people.map((p, i) => ({
      id: `p${i}`, name: p.name, color: p.color || PALETTE[i % PALETTE.length],
      calendars: [].concat(p.calendars || p.calendar || p.entity || []), _auto: p._auto,
    }));
    this._config = {
      start_hour: 6, end_hour: 21, height: 620, days: 7, show_owner: true, ...config,
    };
    this._view = this._config.view || "week";
    this._date = new Date();
    this._fetchedAt = 0;
    if (this._hass) this._refresh();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this.toggleAttribute("dark", !!hass.themes?.darkMode);
    if (first) {
      this._render();
      this._refresh();
      this._timer = setInterval(() => this._tick(), 60_000);
    } else if (Date.now() - this._fetchedAt > CACHE_MS && !this._loading) {
      this._refresh();
    }
  }

  connectedCallback() {
    if (this._hass && !this._timer) this._timer = setInterval(() => this._tick(), 60_000);
  }
  disconnectedCallback() { clearInterval(this._timer); this._timer = null; }

  _tick() {
    // Roll to a new day at midnight when looking at the current period, and move the now-line.
    if (Date.now() - this._fetchedAt > CACHE_MS) this._refresh();
    else this._render();
  }

  // ---------------------------------------------------------------- data
  _visibleRange() {
    const d = this._date;
    if (this._view === "month") {
      const first = new Date(d.getFullYear(), d.getMonth(), 1);
      const start = addDays(first, -first.getDay());
      return [start, addDays(start, 42)];
    }
    if (this._view === "4day") { const s = startOfDay(d); return [s, addDays(s, 4)]; }
    if (this._view === "agenda") { const s = startOfDay(d); return [s, addDays(s, this._config.days)]; }
    const s = weekStart(d);
    return [s, addDays(s, 7)];
  }

  async _refresh() {
    if (!this._hass) return;
    const [start, end] = this._visibleRange();
    // Fetch a padded window so paging within it is instant.
    const fStart = addDays(start, -7), fEnd = addDays(end, 14);
    this._loading = true;
    const key = `${ymd(fStart)}_${ymd(fEnd)}`;
    const jobs = [];
    for (const p of this._people) {
      for (const cal of p.calendars) {
        const path = `calendars/${cal}?start=${encodeURIComponent(fStart.toISOString())}&end=${encodeURIComponent(fEnd.toISOString())}`;
        jobs.push(this._hass.callApi("GET", path).then(
          (evs) => evs.map((e) => this._normalize(e, p, cal)),
          (err) => { console.warn("family-calendar-card:", cal, err); this._error = `Couldn't load ${cal}`; return []; },
        ));
      }
    }
    this._error = null;
    const results = await Promise.all(jobs);
    // De-duplicate events that show up on more than one calendar (shared invites, a kid's
    // calendar plus their team calendar), keeping the first person listed.
    const seen = new Set();
    this._events = results.flat().filter((e) => {
      const keys = [`u|${e.uid}|${+e.start}`, `t|${e.title.trim().toLowerCase()}|${+e.start}|${+e.end}`];
      if (keys.some((k) => seen.has(k))) return false;
      keys.forEach((k) => seen.add(k));
      return true;
    });
    this._range = key;
    this._fetchedAt = Date.now();
    this._fetchedSpan = [fStart, fEnd];
    this._loading = false;
    this._render();
  }

  _normalize(e, person, cal) {
    const allDay = !!e.start.date && !e.start.dateTime;
    const start = allDay ? parseDateOnly(e.start.date) : new Date(e.start.dateTime);
    const end = allDay ? parseDateOnly(e.end.date) : new Date(e.end?.dateTime || e.start.dateTime);
    const owner = person.name || (person._auto ? this._hass.states[cal]?.attributes.friendly_name : "") || "";
    return {
      uid: e.uid || `${e.summary}-${start.getTime()}`, title: e.summary || "(No title)", allDay, start, end,
      description: e.description || "", location: e.location || "", color: person.color,
      owner, personId: person.id, showOwner: !person._auto && this._config.show_owner,
    };
  }

  _eventsOn(day) {
    const s = startOfDay(day), e = addDays(s, 1);
    return this._events
      .filter((ev) => !this._hidden.has(ev.personId))
      .filter((ev) => ev.start < e && (ev.end > s || (+ev.end === +ev.start && ev.start >= s)))
      .sort((a, b) => (a.allDay === b.allDay ? a.start - b.start : a.allDay ? -1 : 1));
  }

  // ---------------------------------------------------------------- formatting
  _fmtTime(d) {
    if (this._config.time_format_24h) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    let h = d.getHours(); const m = d.getMinutes(); const ap = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return m === 0 ? `${h} ${ap}` : `${h}:${String(m).padStart(2, "0")} ${ap}`;
  }
  _fmtHour(h) {
    if (this._config.time_format_24h) return `${String(h).padStart(2, "0")}:00`;
    if (h === 0 || h === 24) return "12 AM";
    if (h === 12) return "12 PM";
    return h < 12 ? `${h} AM` : `${h - 12} PM`;
  }
  _label(ev) { return ev.showOwner && ev.owner ? `<b>${esc(ev.owner)}</b> – ${esc(ev.title)}` : esc(ev.title); }

  _title() {
    const [s, eEx] = this._visibleRange();
    const e = addDays(eEx, -1);
    if (this._view === "month") return `${MONTH_FULL[this._date.getMonth()]} ${this._date.getFullYear()}`;
    if (s.getMonth() === e.getMonth()) return `${MONTH_FULL[s.getMonth()]} ${s.getDate()} – ${e.getDate()}, ${s.getFullYear()}`;
    return `${MONTH_FULL[s.getMonth()].slice(0, 3)} ${s.getDate()} – ${MONTH_FULL[e.getMonth()].slice(0, 3)} ${e.getDate()}, ${e.getFullYear()}`;
  }

  // ---------------------------------------------------------------- render
  _render() {
    if (!this._config) return;
    const views = this._config.views || ["week", "4day", "month", "agenda"];
    const viewNames = { week: "Week", "4day": "4 Day", month: "Month", agenda: "Agenda" };
    const hideToolbar = this._config.show_toolbar === false;
    const people = this._people.filter((p) => p.name);
    let body = "";
    if (this._view === "month") body = this._renderMonth();
    else if (this._view === "agenda") body = this._renderAgenda();
    else body = this._renderGrid(this._view === "4day" ? 4 : 7);

    this.shadowRoot.innerHTML = `<style>${CSS}</style>
      <ha-card>
        ${hideToolbar ? "" : `<div class="bar">
          <div class="nav">
            <button class="ib" data-act="prev" aria-label="Previous"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
            <button class="today-btn" data-act="today">Today</button>
            <button class="ib" data-act="next" aria-label="Next"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
            <div class="title">${esc(this._config.title || this._title())}</div>
            ${this._loading ? `<div class="spin"></div>` : ""}
          </div>
          ${views.length > 1 ? `<div class="seg">${views.map((v) => `<button data-view="${v}" class="${v === this._view ? "on" : ""}">${viewNames[v] || v}</button>`).join("")}</div>` : ""}
        </div>
        ${people.length > 1 && this._config.show_filter !== false ? `<div class="people">${people.map((p) => `
          <button class="chip ${this._hidden.has(p.id) ? "off" : ""}" data-person="${p.id}" style="--c:${p.color}">
            <span class="dot"></span>${esc(p.name)}</button>`).join("")}</div>` : ""}`}
        ${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}
        ${body}
        ${this._detail ? this._renderDetail() : ""}
      </ha-card>`;
    this._bind();
  }

  _renderGrid(n) {
    const [start] = this._visibleRange();
    const days = Array.from({ length: n }, (_, i) => addDays(start, i));
    const { start_hour: sh, end_hour: eh } = this._config;
    const hours = eh - sh;
    const now = new Date();
    const allDay = days.map((d) => this._eventsOn(d).filter((e) => e.allDay));
    const hasAllDay = allDay.some((a) => a.length);
    const cols = `56px repeat(${n}, minmax(0, 1fr))`;

    let html = `<div class="tg" style="--rows:${hours}">
      <div class="tg-head" style="grid-template-columns:${cols}"><div></div>${days.map((d) => `
        <div class="dh ${sameDay(d, now) ? "today" : ""}"><span class="dn">${DAY_SHORT[d.getDay()]}</span><span class="dd">${d.getDate()}</span></div>`).join("")}</div>`;
    if (hasAllDay) {
      html += `<div class="tg-allday" style="grid-template-columns:${cols}"><div class="gut">all day</div>${allDay.map((evs) => `
        <div class="adc">${evs.map((ev) => `<div class="adchip" data-ev="${esc(ev.uid)}|${+ev.start}" style="background:${rgba(ev.color, 0.22)};border-left-color:${ev.color}">${this._label(ev)}</div>`).join("")}</div>`).join("")}</div>`;
    }
    html += `<div class="tg-body" style="height:${this._config.height}px"><div class="tg-inner" style="grid-template-columns:${cols}">
      <div class="axis">${Array.from({ length: hours }, (_, i) => `<div class="hl"><span>${i === 0 ? "" : this._fmtHour(sh + i)}</span></div>`).join("")}</div>`;
    for (const d of days) {
      const isToday = sameDay(d, now);
      const timed = this._layout(this._eventsOn(d).filter((e) => !e.allDay), d);
      html += `<div class="col ${isToday ? "today" : ""}">`;
      for (const { ev, col, total, top, height } of timed) {
        const pct = 100 / total;
        html += `<div class="ev" data-ev="${esc(ev.uid)}|${+ev.start}" style="top:calc(${top} * var(--hp));height:max(22px, calc(${height} * var(--hp)));left:calc(${col * pct}% + 2px);width:calc(${pct}% - 4px);background:${rgba(ev.color, 0.22)};border-left-color:${ev.color}">
          <div class="et">${this._label(ev)}</div><div class="tm">${this._fmtTime(ev.start)} – ${this._fmtTime(ev.end)}</div></div>`;
      }
      if (isToday) {
        const nh = now.getHours() + now.getMinutes() / 60;
        if (nh >= sh && nh <= eh) html += `<div class="now" style="top:calc(${nh - sh} * var(--hp))"></div>`;
      }
      html += `</div>`;
    }
    return html + `</div></div></div>`;
  }

  _layout(events, day) {
    const { start_hour: sh, end_hour: eh } = this._config;
    const dayStart = startOfDay(day).getTime();
    const items = events.map((ev) => {
      const s = Math.max(ev.start.getTime(), dayStart + sh * 3600e3);
      const e = Math.min(Math.max(ev.end.getTime(), ev.start.getTime() + 15 * 60e3), dayStart + eh * 3600e3);
      return { ev, s, e };
    }).filter((x) => x.e > x.s || x.ev.start.getTime() >= dayStart + eh * 3600e3 ? x.e > x.s : true)
      .filter((x) => x.e > x.s).sort((a, b) => a.s - b.s);
    const colEnds = [];
    for (const it of items) {
      let c = colEnds.findIndex((end) => end <= it.s);
      if (c === -1) { c = colEnds.length; colEnds.push(it.e); } else colEnds[c] = it.e;
      it.col = c;
    }
    return items.map((it) => {
      const overl = items.filter((o) => o !== it && o.s < it.e && o.e > it.s);
      const total = overl.length ? Math.max(it.col, ...overl.map((o) => o.col)) + 1 : 1;
      return { ev: it.ev, col: it.col, total, top: (it.s - dayStart) / 3600e3 - sh, height: (it.e - it.s) / 3600e3 };
    });
  }

  _renderMonth() {
    const y = this._date.getFullYear(), m = this._date.getMonth();
    const first = new Date(y, m, 1);
    const start = addDays(first, -first.getDay());
    const cellsN = Math.ceil((first.getDay() + new Date(y, m + 1, 0).getDate()) / 7) * 7;
    const max = this._config.month_max_events || 3;
    const now = new Date();
    let html = `<div class="mg">${DAY_SHORT.map((d) => `<div class="dow">${d}</div>`).join("")}`;
    for (let i = 0; i < cellsN; i++) {
      const d = addDays(start, i);
      const evs = this._eventsOn(d);
      html += `<div class="mc ${d.getMonth() !== m ? "other" : ""} ${sameDay(d, now) ? "today" : ""}" data-day="${ymd(d)}">
        <div class="md">${d.getDate()}</div>
        ${evs.slice(0, max).map((ev) => `<div class="me" data-ev="${esc(ev.uid)}|${+ev.start}" style="background:${rgba(ev.color, 0.25)};border-left-color:${ev.color}">${ev.allDay ? "" : `<span class="mt">${this._fmtTime(ev.start)}</span> `}${this._label(ev)}</div>`).join("")}
        ${evs.length > max ? `<div class="more">+${evs.length - max} more</div>` : ""}</div>`;
    }
    return html + `</div>`;
  }

  _renderAgenda() {
    const [start] = this._visibleRange();
    const now = new Date();
    let html = `<div class="ag">`;
    let any = false;
    for (let i = 0; i < this._config.days; i++) {
      const d = addDays(start, i);
      const evs = this._eventsOn(d);
      if (!evs.length && !sameDay(d, now)) continue;
      any = true;
      const label = sameDay(d, now) ? "Today" : sameDay(d, addDays(now, 1)) ? "Tomorrow" : DAY_FULL[d.getDay()];
      html += `<div class="agd"><div class="agh ${sameDay(d, now) ? "today" : ""}"><span>${label}</span><span class="muted">${MONTH_FULL[d.getMonth()].slice(0, 3)} ${d.getDate()}</span></div>`;
      if (!evs.length) html += `<div class="muted agnone">Nothing scheduled</div>`;
      for (const ev of evs) {
        const past = !ev.allDay && ev.end < now;
        html += `<div class="agi ${past ? "past" : ""}" data-ev="${esc(ev.uid)}|${+ev.start}">
          <div class="agt">${ev.allDay ? "All day" : this._fmtTime(ev.start)}</div>
          <div class="agbar" style="background:${ev.color}"></div>
          <div class="agx"><div class="agn">${esc(ev.title)}</div>
          <div class="muted ags">${[ev.owner, ev.allDay ? "" : `until ${this._fmtTime(ev.end)}`, ev.location].filter(Boolean).map(esc).join(" · ")}</div></div></div>`;
      }
      html += `</div>`;
    }
    if (!any) html += `<div class="muted agnone">Nothing in the next ${this._config.days} days</div>`;
    return html + `</div>`;
  }

  _renderDetail() {
    const ev = this._detail;
    let when;
    if (ev.allDay) {
      const last = addDays(ev.end, -1);
      when = `${DAY_FULL[ev.start.getDay()]}, ${MONTH_FULL[ev.start.getMonth()]} ${ev.start.getDate()}` +
        (sameDay(ev.start, last) || last < ev.start ? "" : ` – ${MONTH_FULL[last.getMonth()]} ${last.getDate()}`);
    } else {
      when = `${DAY_FULL[ev.start.getDay()]}, ${MONTH_FULL[ev.start.getMonth()]} ${ev.start.getDate()} · ${this._fmtTime(ev.start)} – ${this._fmtTime(ev.end)}`;
    }
    const desc = esc(ev.description.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/\n/g, "<br>");
    return `<div class="ov" data-act="close"><div class="dlg" role="dialog">
      <div class="dlh"><span class="cb" style="background:${ev.color}"></span><div class="dlt">${esc(ev.title)}</div>
      <button class="ib" data-act="close" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div class="row"><ha-icon icon="mdi:calendar"></ha-icon><span>${esc(when)}</span></div>
      ${ev.owner ? `<div class="row"><span class="dot" style="background:${ev.color}"></span><span>${esc(ev.owner)}'s calendar</span></div>` : ""}
      ${ev.location ? `<div class="row"><ha-icon icon="mdi:map-marker"></ha-icon><span>${esc(ev.location)}</span></div>` : ""}
      ${desc ? `<div class="desc">${desc}</div>` : ""}
    </div></div>`;
  }

  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", (e) => {
      const act = b.dataset.act;
      if (act === "close") { if (e.target === b || b.tagName === "BUTTON") { this._detail = null; this._render(); } return; }
      e.stopPropagation();
      this._move(act);
    }));
    root.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
      this._view = b.dataset.view; this._afterMove();
    }));
    root.querySelectorAll("[data-person]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.person;
      this._hidden.has(id) ? this._hidden.delete(id) : this._hidden.add(id);
      this._render();
    }));
    root.querySelectorAll("[data-ev]").forEach((el) => el.addEventListener("click", (e) => {
      e.stopPropagation();
      const [uid, t] = el.dataset.ev.split("|");
      this._detail = this._events.find((x) => x.uid === uid && +x.start === +t) || null;
      this._render();
    }));
    root.querySelectorAll("[data-day]").forEach((el) => el.addEventListener("click", () => {
      this._date = parseDateOnly(el.dataset.day); this._view = this._config.month_click_view || "agenda"; this._afterMove();
    }));
    const body = root.querySelector(".tg-body");
    if (body) {
      const hp = body.querySelector(".axis .hl")?.getBoundingClientRect().height || 48;
      if (this._scrollTop != null) body.scrollTop = this._scrollTop;
      else body.scrollTop = Math.max(0, (Math.max(new Date().getHours() - 1, 8) - this._config.start_hour) * hp - 10);
      body.addEventListener("scroll", () => { this._scrollTop = body.scrollTop; }, { passive: true });
    }
  }

  _move(act) {
    const step = { week: 7, "4day": 4, agenda: this._config.days };
    if (act === "today") this._date = new Date();
    else if (this._view === "month") this._date = new Date(this._date.getFullYear(), this._date.getMonth() + (act === "next" ? 1 : -1), 1);
    else this._date = addDays(this._date, (act === "next" ? 1 : -1) * step[this._view]);
    this._afterMove();
  }

  _afterMove() {
    const [s, e] = this._visibleRange();
    const span = this._fetchedSpan;
    if (!span || s < span[0] || e > span[1]) this._refresh();
    this._render();
  }

  getCardSize() { return this._view === "agenda" ? 6 : 12; }
  getGridOptions() { return { columns: 12, min_columns: 6, rows: "auto" }; }
}

const CSS = `
  :host { --fc-accent: #58A6FF; --fc-line: var(--divider-color, rgba(127,127,127,.18)); --hp: 48px; display: block; }
  ha-card { padding: 10px 12px 12px; position: relative; overflow: hidden; }
  .muted { color: var(--secondary-text-color); }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .nav { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .title { font-size: 18px; font-weight: 600; margin-left: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--primary-text-color); }
  button { font: inherit; color: inherit; cursor: pointer; }
  .ib { background: none; border: none; width: 34px; height: 34px; border-radius: 10px; display: flex; align-items: center; justify-content: center; color: var(--primary-text-color); }
  .ib:hover { background: var(--secondary-background-color); }
  .today-btn { border: 1px solid var(--fc-line); background: none; border-radius: 10px; padding: 5px 12px; font-size: 13px; font-weight: 600; color: var(--primary-text-color); }
  .seg { display: flex; background: var(--secondary-background-color); border-radius: 10px; padding: 3px; }
  .seg button { border: none; background: none; padding: 5px 11px; border-radius: 8px; font-size: 12px; font-weight: 600; color: var(--secondary-text-color); }
  .seg button.on { background: var(--card-background-color, #fff); color: var(--primary-text-color); box-shadow: 0 1px 3px rgba(0,0,0,.15); }
  .people { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--fc-line); background: ${"rgba(127,127,127,.06)"}; border-radius: 999px; padding: 4px 11px; font-size: 12px; font-weight: 600; color: var(--primary-text-color); }
  .chip .dot, .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--c); display: inline-block; flex-shrink: 0; }
  .chip.off { opacity: .4; } .chip.off .dot { background: transparent; border: 2px solid var(--c); width: 5px; height: 5px; }
  .spin { width: 14px; height: 14px; border: 2px solid var(--fc-line); border-top-color: var(--fc-accent); border-radius: 50%; animation: s 1s linear infinite; margin-left: 8px; }
  @keyframes s { to { transform: rotate(360deg); } }
  .err { font-size: 12px; color: var(--error-color, #F85149); margin-bottom: 6px; }

  /* time grid */
  .tg-head, .tg-allday, .tg-inner { display: grid; }
  .dh { text-align: center; padding: 4px 0 6px; }
  .dh .dn { display: block; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: var(--secondary-text-color); }
  .dh .dd { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%; font-size: 17px; font-weight: 600; color: var(--primary-text-color); }
  .dh.today .dn { color: var(--fc-accent); } .dh.today .dd { background: var(--fc-accent); color: #fff; }
  .tg-allday { border-top: 1px solid var(--fc-line); padding: 3px 0; }
  .gut { font-size: 10px; color: var(--secondary-text-color); text-align: right; padding: 4px 6px 0 0; }
  .adc { display: flex; flex-direction: column; gap: 2px; padding: 0 2px; min-width: 0; }
  .adchip, .me { font-size: 11px; font-weight: 500; border-left: 3px solid; border-radius: 6px; padding: 2px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; color: var(--primary-text-color); }
  .tg-body { overflow-y: auto; border-top: 1px solid var(--fc-line); position: relative; overscroll-behavior: contain; }
  .tg-inner { position: relative; }
  .axis .hl { height: var(--hp); position: relative; }
  .axis .hl span { position: absolute; top: -7px; right: 6px; font-size: 10px; color: var(--secondary-text-color); white-space: nowrap; }
  .col { position: relative; border-left: 1px solid var(--fc-line); height: calc(var(--rows) * var(--hp));
    background-image: linear-gradient(var(--fc-line) 1px, transparent 1px), linear-gradient(rgba(127,127,127,.07) 1px, transparent 1px);
    background-size: 100% var(--hp), 100% calc(var(--hp) / 2); }
  .col.today { background-color: rgba(88,166,255,.05); }
  .ev { position: absolute; border-left: 3px solid; border-radius: 8px; padding: 3px 6px; box-sizing: border-box; overflow: hidden; cursor: pointer; z-index: 2; }
  .ev:hover { filter: brightness(1.1); z-index: 5; }
  .et { font-size: 12px; font-weight: 600; line-height: 1.25; color: var(--primary-text-color); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
  .tm { font-size: 10px; color: var(--secondary-text-color); margin-top: 1px; white-space: nowrap; }
  .now { position: absolute; left: 0; right: 0; height: 2px; background: #F85149; z-index: 4; }
  .now::before { content: ""; position: absolute; left: -5px; top: -4px; width: 10px; height: 10px; border-radius: 50%; background: #F85149; }

  /* month */
  .mg { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
  .dow { text-align: center; font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--secondary-text-color); padding-bottom: 2px; }
  .mc { min-height: 92px; border: 1px solid var(--fc-line); border-radius: 10px; padding: 4px; display: flex; flex-direction: column; gap: 2px; min-width: 0; cursor: pointer; }
  .mc.other { opacity: .45; }
  .mc.today { border-color: var(--fc-accent); box-shadow: inset 0 0 0 1px var(--fc-accent); }
  .md { font-size: 13px; font-weight: 600; color: var(--primary-text-color); }
  .mc.today .md { color: var(--fc-accent); }
  .mt { opacity: .75; }
  .more { font-size: 10px; color: var(--secondary-text-color); padding-left: 4px; }

  /* agenda */
  .ag { display: flex; flex-direction: column; gap: 10px; }
  .agh { display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--primary-text-color); padding-bottom: 4px; border-bottom: 1px solid var(--fc-line); margin-bottom: 4px; }
  .agh.today span:first-child { color: var(--fc-accent); }
  .agi { display: flex; gap: 10px; align-items: stretch; padding: 6px 2px; cursor: pointer; border-radius: 8px; }
  .agi:hover { background: var(--secondary-background-color); }
  .agi.past { opacity: .5; }
  .agt { width: 64px; flex-shrink: 0; font-size: 13px; font-weight: 600; color: var(--primary-text-color); padding-top: 1px; }
  .agbar { width: 4px; border-radius: 4px; flex-shrink: 0; }
  .agx { min-width: 0; } .agn { font-size: 15px; font-weight: 600; color: var(--primary-text-color); }
  .ags { font-size: 12px; } .agnone { font-size: 13px; padding: 4px 2px; }

  /* detail */
  .ov { position: absolute; inset: 0; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; z-index: 10; padding: 16px; }
  .dlg { background: var(--card-background-color, #fff); border-radius: 16px; padding: 16px; width: min(420px, 100%); max-height: 90%; overflow: auto; box-shadow: 0 10px 40px rgba(0,0,0,.4); }
  .dlh { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 10px; }
  .cb { width: 5px; align-self: stretch; border-radius: 4px; flex-shrink: 0; }
  .dlt { flex: 1; font-size: 18px; font-weight: 700; color: var(--primary-text-color); }
  .row { display: flex; align-items: center; gap: 10px; font-size: 14px; padding: 4px 0; color: var(--primary-text-color); }
  .row ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .desc { font-size: 13px; color: var(--secondary-text-color); margin-top: 8px; white-space: normal; word-break: break-word; }
`;

if (!customElements.get("family-calendar-card")) customElements.define("family-calendar-card", FamilyCalendarCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "family-calendar-card")) {
  window.customCards.push({ type: "family-calendar-card", name: "Family Calendar", description: "Week, 4-day, month and agenda views across family calendars, color-coded by person.", preview: false });
}
console.info(`%c FAMILY-CALENDAR-CARD %c v${FC_VERSION} `, "background:#58A6FF;color:#0D1117;font-weight:700", "");
