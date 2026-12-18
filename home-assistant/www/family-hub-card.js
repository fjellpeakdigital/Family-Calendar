/*
 * Family Hub card for Home Assistant
 * A full-screen family wall display: calendar, chores and lists in one touch-first card.
 * Part of github.com/fjellpeakdigital/Family-Calendar (home-assistant/).
 *
 * Best on a panel view:
 *   views:
 *     - title: Family
 *       type: panel
 *       cards:
 *         - type: custom:family-hub-card
 *           weather: weather.forecast_home
 *           theme: light            # light | dark | auto
 *           start_hour: 7
 *           end_hour: 21
 *           people:
 *             - name: Chris
 *               color: "#4F7DF3"
 *               avatar: "🧔"        # emoji or 1-2 letters, optional
 *               calendars: [calendar.chris_s_main_calendar]
 *           lists: [todo.shopping_list]   # optional, default: every to-do list except chore lists
 *
 * Needs family-chores-card.js loaded for the Chores tab.
 */
const HUB_VERSION = "0.2.1";

const D_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const D_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const M_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PALETTE = ["#4F7DF3", "#EC5B9B", "#2FAE6B", "#F29A2E", "#8A63E8", "#1FA9B8", "#E5534B", "#C9A227"];
const WEATHER = {
  "clear-night": "🌙", cloudy: "☁️", exceptional: "⚠️", fog: "🌫️", hail: "🌨️", lightning: "🌩️",
  "lightning-rainy": "⛈️", partlycloudy: "⛅", pouring: "🌧️", rainy: "🌦️", snowy: "❄️",
  "snowy-rainy": "🌨️", sunny: "☀️", windy: "💨", "windy-variant": "💨",
};
const COND_LABEL = {
  "clear-night": "Clear", cloudy: "Cloudy", fog: "Fog", hail: "Hail", lightning: "Storms", "lightning-rainy": "Storms",
  partlycloudy: "Partly cloudy", pouring: "Heavy rain", rainy: "Rain", snowy: "Snow", "snowy-rainy": "Sleet",
  sunny: "Sunny", windy: "Windy", "windy-variant": "Windy", exceptional: "Alert",
};

const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const sod = (d) => { const r = new Date(d); r.setHours(0, 0, 0, 0); return r; };
const weekStart = (d, first = 0) => addDays(sod(d), -((d.getDay() - first + 7) % 7));
const same = (a, b) => ymd(a) === ymd(b);
const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
function tint(hex, a) {
  const x = hex.replace("#", "");
  const f = x.length === 3 ? x.split("").map((c) => c + c).join("") : x;
  return `rgba(${parseInt(f.slice(0, 2), 16)},${parseInt(f.slice(2, 4), 16)},${parseInt(f.slice(4, 6), 16)},${a})`;
}
const isEmoji = (s) => !!s && /\p{Extended_Pictographic}/u.test(s);
const avCls = (p) => (isEmoji(p.avatar) ? "av emoji" : "av");
const initials = (name) => (name || "?").split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

function ensureFont() {
  if (document.getElementById("family-hub-font")) return;
  const l = document.createElement("link");
  l.id = "family-hub-font";
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap";
  document.head.appendChild(l);
}

class FamilyHubCard extends HTMLElement {
  static getStubConfig(hass) {
    const cals = Object.keys(hass?.states || {}).filter((e) => e.startsWith("calendar.")).slice(0, 3);
    return { people: cals.map((c, i) => ({ name: hass.states[c].attributes.friendly_name || c, color: PALETTE[i], calendars: [c] })) };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tab = "calendar";
    this._view = "week";
    this._date = new Date();
    this._events = [];
    this._span = null;
    this._fetchedAt = 0;
    this._hidden = new Set();
    this._forecast = null;
    this._lists = {};
    this._listUnsubs = {};
    this._activeList = null;
    this._sheet = null;
    this._built = false;
  }

  setConfig(config) {
    if (!config.people?.length) throw new Error("Add people: name, color and calendars for each person");
    this._config = { start_hour: 7, end_hour: 21, theme: "light", first_day: 0, schedule_days: 14, tabs: ["calendar", "chores", "lists"], ...config };
    this._people = config.people.map((p, i) => ({
      id: `p${i}`, name: p.name, color: p.color || PALETTE[i % PALETTE.length], avatar: p.avatar || null,
      calendars: [].concat(p.calendars || p.calendar || []),
    }));
    this._view = config.view || this._view;
    this._fetchedAt = 0;
    this._built = false;
    ensureFont();
    if (this._hass) this._build();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (first || !this._built) this._build();
    this._applyTheme();
    const chores = this.shadowRoot.querySelector("family-chores-card");
    if (chores) chores.hass = hass;
    const w = hass.states[this._config.weather];
    if (w && w.last_updated !== this._wSeen) { this._wSeen = w.last_updated; this._renderHeader(); }
    if (Date.now() - this._fetchedAt > 5 * 60_000 && !this._loading) this._refresh();
  }

  connectedCallback() {
    if (this._hass && this._built) this._startTimers();
  }

  disconnectedCallback() {
    clearInterval(this._clock);
    this._clock = null;
    this._unsubForecast?.then?.((u) => u());
    this._unsubForecast = null;
    Object.values(this._listUnsubs).forEach((p) => p.then?.((u) => u()));
    this._listUnsubs = {};
  }

  _startTimers() {
    if (!this._clock) {
      this._clock = setInterval(() => {
        this._renderHeader();
        const today = ymd(new Date());
        if (today !== this._lastDay) { this._lastDay = today; this._date = new Date(); this._refresh(); }
        else if (this._tab === "calendar") this._renderNowLine();
      }, 20_000);
      this._lastDay = ymd(new Date());
    }
    if (!this._unsubForecast && this._config.weather && this._hass.connection) {
      this._unsubForecast = this._hass.connection.subscribeMessage((m) => { this._forecast = m.forecast; this._renderHeader(); },
        { type: "weather/subscribe_forecast", forecast_type: "daily", entity_id: this._config.weather }).catch(() => null);
    }
  }

  _applyTheme() {
    const t = this._config.theme === "auto" ? (this._hass.themes?.darkMode ? "dark" : "light") : this._config.theme;
    if (this.getAttribute("theme") !== t) this.setAttribute("theme", t);
  }

  // ------------------------------------------------------------------ skeleton
  _build() {
    this._built = true;
    const tabs = { calendar: ["mdi:calendar-month", "Calendar"], chores: ["mdi:star-circle-outline", "Chores"], lists: ["mdi:format-list-checks", "Lists"] };
    this.shadowRoot.innerHTML = `<style>${HUB_CSS}</style>
      <div class="hub" style="${this._config.height ? `height:${h(this._config.height)}` : ""}">
        <header class="top"></header>
        <div class="body">
          <nav class="rail">${this._config.tabs.map((t) => `
            <button class="tab" data-tab="${t}"><ha-icon icon="${tabs[t][0]}"></ha-icon><span>${tabs[t][1]}</span></button>`).join("")}
            <div class="grow"></div>
            <button class="add" data-act="add" aria-label="Add event"><ha-icon icon="mdi:plus"></ha-icon></button>
          </nav>
          <main class="content"></main>
        </div>
        <div class="sheet-host"></div>
        <div class="toast-host"></div>
      </div>`;
    this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => this._setTab(b.dataset.tab)));
    this.shadowRoot.querySelector("[data-act=add]").addEventListener("click", () => this._openForm());
    this._applyTheme();
    this._renderHeader();
    this._setTab(this._tab);
    this._startTimers();
    this._refresh();
  }

  _setTab(tab) {
    this._tab = tab;
    this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    this._renderContent();
  }

  // ------------------------------------------------------------------ header
  _renderHeader() {
    const el = this.shadowRoot.querySelector(".top");
    if (!el) return;
    const now = new Date();
    const time = this._hass.locale?.time_format === "24"
      ? hm(now)
      : `${now.getHours() % 12 || 12}:${String(now.getMinutes()).padStart(2, "0")}`;
    const ampm = this._hass.locale?.time_format === "24" ? "" : (now.getHours() >= 12 ? "PM" : "AM");
    const w = this._hass.states[this._config.weather];
    let weather = "";
    if (w) {
      const unit = w.attributes.temperature_unit || "°";
      const today = this._forecast?.[0];
      weather = `<div class="wx">
        <div class="wx-now"><span class="wx-ico">${WEATHER[w.state] || "🌡️"}</span>
          <div><div class="wx-t">${Math.round(w.attributes.temperature)}°</div>
          <div class="wx-c">${h(COND_LABEL[w.state] || w.state)}${today ? ` · ${Math.round(today.temperature)}° / ${Math.round(today.templow)}°` : ""}</div></div></div>
        ${this._forecast ? `<div class="wx-days">${this._forecast.slice(1, 5).map((f) => {
          const d = new Date(f.datetime);
          return `<div class="wx-d"><span>${D_SHORT[d.getDay()]}</span><span class="wx-di">${WEATHER[f.condition] || ""}</span><b>${Math.round(f.temperature)}°</b><i>${Math.round(f.templow)}°</i></div>`;
        }).join("")}</div>` : ""}
      </div>`;
      void unit;
    }
    el.innerHTML = `
      <div class="clock"><div class="time">${time}<span class="ampm">${ampm}</span></div>
        <div class="date">${D_LONG[now.getDay()]}, ${M_LONG[now.getMonth()]} ${now.getDate()}</div></div>
      ${weather}
      <div class="people">${this._people.map((p) => `
        <button class="person ${this._hidden.has(p.id) ? "off" : ""}" data-person="${p.id}" style="--pc:${p.color}" aria-pressed="${!this._hidden.has(p.id)}">
          <span class="${avCls(p)}">${h(p.avatar || initials(p.name))}</span><span class="pn">${h(p.name)}</span></button>`).join("")}</div>`;
    el.querySelectorAll("[data-person]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.person;
      this._hidden.has(id) ? this._hidden.delete(id) : this._hidden.add(id);
      this._renderHeader();
      if (this._tab === "calendar") this._renderContent();
    }));
  }

  // ------------------------------------------------------------------ calendar data
  _range() {
    const d = this._date;
    if (this._view === "month") {
      const first = new Date(d.getFullYear(), d.getMonth(), 1);
      const s = weekStart(first, this._config.first_day);
      return [s, addDays(s, 42)];
    }
    if (this._view === "day") { const s = sod(d); return [s, addDays(s, 1)]; }
    if (this._view === "schedule") { const s = sod(d); return [s, addDays(s, this._config.schedule_days)]; }
    const s = weekStart(d, this._config.first_day);
    return [s, addDays(s, 7)];
  }

  async _refresh() {
    if (!this._hass) return;
    const [s, e] = this._range();
    const fs = addDays(s, -7), fe = addDays(e, 21);
    this._loading = true;
    this._setLoading(true);
    const jobs = [];
    for (const p of this._people) for (const cal of p.calendars) {
      const path = `calendars/${cal}?start=${encodeURIComponent(fs.toISOString())}&end=${encodeURIComponent(fe.toISOString())}`;
      jobs.push(this._hass.callApi("GET", path).then((evs) => evs.map((ev) => this._norm(ev, p, cal)), () => []));
    }
    const all = (await Promise.all(jobs)).flat();
    const seen = new Set();
    this._events = all.filter((ev) => {
      const keys = [`u|${ev.uid}|${+ev.start}`, `t|${ev.title.trim().toLowerCase()}|${+ev.start}|${+ev.end}`];
      if (keys.some((k) => seen.has(k))) return false;
      keys.forEach((k) => seen.add(k));
      return true;
    });
    this._span = [fs, fe];
    this._fetchedAt = Date.now();
    this._loading = false;
    this._setLoading(false);
    if (this._tab === "calendar") this._renderContent();
  }

  _norm(e, p, cal) {
    const allDay = !!e.start.date && !e.start.dateTime;
    const start = allDay ? parseDay(e.start.date) : new Date(e.start.dateTime);
    const end = allDay ? parseDay(e.end.date) : new Date(e.end?.dateTime || e.start.dateTime);
    return { uid: e.uid, recurrence_id: e.recurrence_id || null, rrule: e.rrule || null, title: e.summary || "(No title)",
      allDay, start, end, description: e.description || "", location: e.location || "", person: p, cal };
  }

  _on(day) {
    const s = sod(day), e = addDays(s, 1);
    return this._events
      .filter((ev) => !this._hidden.has(ev.person.id))
      .filter((ev) => ev.start < e && (ev.end > s || (+ev.end === +ev.start && ev.start >= s)))
      .sort((a, b) => (a.allDay === b.allDay ? a.start - b.start : a.allDay ? -1 : 1));
  }

  _fmt(d) {
    if (this._hass.locale?.time_format === "24") return hm(d);
    let hr = d.getHours(); const m = d.getMinutes(); const ap = hr >= 12 ? "pm" : "am";
    hr = hr % 12 || 12;
    return m ? `${hr}:${String(m).padStart(2, "0")}${ap}` : `${hr}${ap}`;
  }
  _hourLabel(hr) {
    if (this._hass.locale?.time_format === "24") return `${String(hr).padStart(2, "0")}:00`;
    return `${hr % 12 || 12} ${hr >= 12 && hr < 24 ? "PM" : "AM"}`;
  }

  _setLoading(on) {
    this.shadowRoot.querySelector(".cal-title")?.classList.toggle("loading", on);
  }

  // ------------------------------------------------------------------ content
  _renderContent() {
    const main = this.shadowRoot.querySelector(".content");
    if (!main) return;
    if (this._tab === "chores") return this._renderChores(main);
    if (this._tab === "lists") return this._renderLists(main);
    this._renderCalendar(main);
  }

  _calTitle() {
    const [s, eEx] = this._range();
    const e = addDays(eEx, -1);
    if (this._view === "month") return `${M_LONG[this._date.getMonth()]} <span>${this._date.getFullYear()}</span>`;
    if (this._view === "day") {
      const d = this._date;
      const rel = same(d, new Date()) ? "Today" : same(d, addDays(new Date(), 1)) ? "Tomorrow" : D_LONG[d.getDay()];
      return `${rel} <span>${M_LONG[d.getMonth()]} ${d.getDate()}</span>`;
    }
    if (s.getMonth() === e.getMonth()) return `${M_LONG[s.getMonth()]} <span>${s.getDate()} – ${e.getDate()}</span>`;
    return `${M_LONG[s.getMonth()].slice(0, 3)} ${s.getDate()} <span>– ${M_LONG[e.getMonth()].slice(0, 3)} ${e.getDate()}</span>`;
  }

  _renderCalendar(main) {
    const views = { day: "Day", week: "Week", month: "Month", schedule: "Schedule" };
    let body;
    if (this._view === "month") body = this._month();
    else if (this._view === "schedule") body = this._schedule();
    else body = this._grid(this._view === "day" ? 1 : 7);
    main.innerHTML = `
      <div class="cal-bar">
        <div class="cal-nav">
          <button class="round" data-nav="prev" aria-label="Previous"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
          <button class="round" data-nav="next" aria-label="Next"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
          <h1 class="cal-title ${this._loading ? "loading" : ""}">${this._calTitle()}</h1>
          ${!this._isCurrent() ? `<button class="pill" data-nav="today">Today</button>` : ""}
        </div>
        <div class="seg">${Object.entries(views).map(([k, v]) => `<button data-view="${k}" class="${k === this._view ? "on" : ""}">${v}</button>`).join("")}</div>
      </div>
      <div class="cal-body ${this._slide || ""}">${body}</div>`;
    this._slide = "";
    main.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => this._nav(b.dataset.nav)));
    main.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { this._view = b.dataset.view; this._afterNav(); }));
    main.querySelectorAll("[data-ev]").forEach((el) => el.addEventListener("click", (e) => {
      e.stopPropagation();
      const ev = this._events[Number(el.dataset.ev)];
      if (ev) this._openEvent(ev);
    }));
    main.querySelectorAll(".col[data-day]").forEach((col) => col.addEventListener("click", (e) => {
      if (this._swiped) return;
      const r = col.getBoundingClientRect();
      const { start_hour: sh, end_hour: eh } = this._config;
      const hrs = sh + ((e.clientY - r.top) / r.height) * (eh - sh);
      const mins = Math.floor(hrs * 2) * 30;
      const d = parseDay(col.dataset.day);
      d.setHours(Math.floor(mins / 60), mins % 60);
      this._openForm({ start: d });
    }));
    main.querySelectorAll(".mc[data-day]").forEach((c) => c.addEventListener("click", () => {
      if (this._swiped) return;
      this._date = parseDay(c.dataset.day); this._view = "day"; this._afterNav();
    }));
    main.querySelectorAll("[data-addday]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const d = parseDay(b.dataset.addday); d.setHours(9, 0);
      this._openForm({ start: d });
    }));
    this._bindSwipe(main.querySelector(".cal-body"));
    const sc = main.querySelector(".sched");
    if (sc) sc.scrollTop = 0;
  }

  _isCurrent() {
    const [s, e] = this._range();
    const now = new Date();
    return now >= s && now < e && (this._view !== "day" || same(this._date, now));
  }

  _evIndex(ev) { return this._events.indexOf(ev); }

  _grid(n) {
    const [start] = this._range();
    const days = Array.from({ length: n }, (_, i) => addDays(start, i));
    const { start_hour: sh, end_hour: eh } = this._config;
    const rows = eh - sh;
    const now = new Date();
    const allDay = days.map((d) => this._on(d).filter((e) => e.allDay));
    const cols = `64px repeat(${n}, minmax(0,1fr))`;
    let html = `<div class="grid ${n === 1 ? "single" : ""}">
      <div class="g-head" style="grid-template-columns:${cols}"><div></div>${days.map((d) => `
        <div class="dh ${same(d, now) ? "today" : ""} ${d.getDay() === 0 || d.getDay() === 6 ? "wknd" : ""}">
          <span class="dn">${n === 1 ? D_LONG[d.getDay()] : D_SHORT[d.getDay()]}</span><span class="dd">${d.getDate()}</span></div>`).join("")}</div>`;
    if (allDay.some((a) => a.length)) {
      html += `<div class="g-all" style="grid-template-columns:${cols}"><div class="g-lbl">All day</div>${allDay.map((evs) => `
        <div class="ad">${evs.slice(0, 3).map((ev) => `<div class="chip" data-ev="${this._evIndex(ev)}" style="--pc:${ev.person.color}"><i></i>${h(ev.title)}</div>`).join("")}
        ${evs.length > 3 ? `<div class="more">+${evs.length - 3} more</div>` : ""}</div>`).join("")}</div>`;
    }
    html += `<div class="g-body" style="grid-template-columns:${cols};--rows:${rows}">
      <div class="axis">${Array.from({ length: rows }, (_, i) => `<div><span>${i ? this._hourLabel(sh + i) : ""}</span></div>`).join("")}</div>`;
    for (const d of days) {
      const today = same(d, now);
      html += `<div class="col ${today ? "today" : ""}" data-day="${ymd(d)}">`;
      for (const it of this._layout(this._on(d).filter((e) => !e.allDay), d)) {
        const w = 100 / it.total;
        const short = it.dur < 0.75;
        html += `<div class="ev ${short ? "short" : ""} ${it.ev.end < now ? "past" : ""}" data-ev="${this._evIndex(it.ev)}"
          style="--pc:${it.ev.person.color};top:${(it.top / rows) * 100}%;height:calc(${(it.dur / rows) * 100}% - 2px);left:calc(${it.col * w}% + 3px);width:calc(${w}% - 6px)">
          <div class="ev-t">${h(it.ev.title)}</div>
          ${short ? "" : `<div class="ev-m">${this._fmt(it.ev.start)} – ${this._fmt(it.ev.end)}${n === 1 && it.ev.location ? ` · ${h(it.ev.location)}` : ""}</div>`}
          ${!short && it.total === 1 && it.dur >= 1 && this._people.length > 1 ? `<span class="ev-av">${h(initials(it.ev.person.name))}</span>` : ""}
        </div>`;
      }
      html += `</div>`;
    }
    return html + `<div class="nowline"></div></div></div>`;
  }

  _renderNowLine() {
    const line = this.shadowRoot.querySelector(".nowline");
    const col = this.shadowRoot.querySelector(".col.today");
    if (!line) return;
    const { start_hour: sh, end_hour: eh } = this._config;
    const now = new Date();
    const hr = now.getHours() + now.getMinutes() / 60;
    if (!col || hr < sh || hr > eh) { line.style.display = "none"; return; }
    const body = col.parentElement.getBoundingClientRect();
    const c = col.getBoundingClientRect();
    line.style.cssText = `display:block;top:${((hr - sh) / (eh - sh)) * 100}%;left:${c.left - body.left}px;width:${c.width}px`;
  }

  _layout(evs, day) {
    const { start_hour: sh, end_hour: eh } = this._config;
    const d0 = sod(day).getTime();
    const lo = d0 + sh * 3600e3, hi = d0 + eh * 3600e3;
    const items = evs.map((ev) => {
      const s = Math.min(Math.max(ev.start.getTime(), lo), hi - 30 * 60e3);
      const e = Math.min(Math.max(ev.end.getTime(), s + 30 * 60e3), hi);
      return { ev, s, e };
    }).sort((a, b) => a.s - b.s || b.e - a.e);
    const ends = [];
    for (const it of items) {
      let c = ends.findIndex((x) => x <= it.s);
      if (c === -1) { c = ends.length; ends.push(it.e); } else ends[c] = it.e;
      it.col = c;
    }
    return items.map((it) => {
      const ov = items.filter((o) => o !== it && o.s < it.e && o.e > it.s);
      return { ev: it.ev, col: it.col, total: ov.length ? Math.max(it.col, ...ov.map((o) => o.col)) + 1 : 1,
        top: (it.s - lo) / 3600e3, dur: (it.e - it.s) / 3600e3 };
    });
  }

  _month() {
    const y = this._date.getFullYear(), m = this._date.getMonth();
    const [s] = this._range();
    const first = new Date(y, m, 1);
    const weeks = Math.ceil((((first.getDay() - this._config.first_day + 7) % 7) + new Date(y, m + 1, 0).getDate()) / 7);
    const now = new Date();
    const dows = Array.from({ length: 7 }, (_, i) => D_SHORT[(i + this._config.first_day) % 7]);
    let html = `<div class="month" style="--weeks:${weeks}">${dows.map((d) => `<div class="mdow">${d}</div>`).join("")}`;
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(s, i);
      const evs = this._on(d);
      html += `<div class="mc ${d.getMonth() !== m ? "other" : ""} ${same(d, now) ? "today" : ""}" data-day="${ymd(d)}">
        <div class="mdn"><span>${d.getDate()}</span></div>
        <div class="mevs">${evs.slice(0, 3).map((ev) => `<div class="mev ${ev.allDay ? "all" : ""}" data-ev="${this._evIndex(ev)}" style="--pc:${ev.person.color}">
          ${ev.allDay ? "" : `<b>${this._fmt(ev.start)}</b> `}${h(ev.title)}</div>`).join("")}
        ${evs.length > 3 ? `<div class="more">+${evs.length - 3} more</div>` : ""}</div></div>`;
    }
    return html + `</div>`;
  }

  _schedule() {
    const [s] = this._range();
    const now = new Date();
    let html = `<div class="sched">`;
    for (let i = 0; i < this._config.schedule_days; i++) {
      const d = addDays(s, i);
      const evs = this._on(d);
      const today = same(d, now);
      if (!evs.length && !today) continue;
      html += `<section class="sd ${today ? "today" : ""}">
        <div class="sd-date"><span class="sd-dn">${D_SHORT[d.getDay()]}</span><span class="sd-dd">${d.getDate()}</span><span class="sd-m">${M_LONG[d.getMonth()].slice(0, 3)}</span></div>
        <div class="sd-list">${evs.length ? evs.map((ev) => `
          <div class="sd-ev ${!ev.allDay && ev.end < now ? "past" : ""}" data-ev="${this._evIndex(ev)}" style="--pc:${ev.person.color}">
            <span class="${avCls(ev.person)} sm">${h(ev.person.avatar || initials(ev.person.name))}</span>
            <div class="sd-x"><div class="sd-t">${h(ev.title)}</div>
            <div class="sd-s">${ev.allDay ? "All day" : `${this._fmt(ev.start)} – ${this._fmt(ev.end)}`}${ev.location ? ` · ${h(ev.location)}` : ""}</div></div>
          </div>`).join("") : `<div class="sd-none">Nothing planned <button class="linkbtn" data-addday="${ymd(d)}">Add something</button></div>`}</div>
      </section>`;
    }
    return html + `</div>`;
  }

  _nav(dir) {
    if (dir === "today") { this._date = new Date(); this._slide = ""; return this._afterNav(); }
    const sign = dir === "next" ? 1 : -1;
    if (this._view === "month") this._date = new Date(this._date.getFullYear(), this._date.getMonth() + sign, 1);
    else if (this._view === "day") this._date = addDays(this._date, sign);
    else if (this._view === "schedule") this._date = addDays(this._date, sign * 7);
    else this._date = addDays(this._date, sign * 7);
    this._slide = sign > 0 ? "in-right" : "in-left";
    this._afterNav();
  }

  _afterNav() {
    const [s, e] = this._range();
    if (!this._span || s < this._span[0] || e > this._span[1]) this._refresh();
    this._renderContent();
    requestAnimationFrame(() => this._renderNowLine());
  }

  _bindSwipe(el) {
    if (!el) return;
    let x0 = null, y0 = null;
    el.addEventListener("pointerdown", (e) => { x0 = e.clientX; y0 = e.clientY; this._swiped = false; });
    el.addEventListener("pointerup", (e) => {
      if (x0 == null) return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        this._swiped = true;
        setTimeout(() => { this._swiped = false; }, 50);
        this._nav(dx < 0 ? "next" : "prev");
      }
    });
    requestAnimationFrame(() => this._renderNowLine());
  }

  // ------------------------------------------------------------------ event sheets
  _writable(person) {
    return person.calendars.find((c) => (this._hass.states[c]?.attributes.supported_features || 0) & 1);
  }
  _deletable(cal) { return ((this._hass.states[cal]?.attributes.supported_features || 0) & 2) === 2; }

  _openSheet(html, bind) {
    const host = this.shadowRoot.querySelector(".sheet-host");
    host.innerHTML = `<div class="scrim"></div><div class="sheet" role="dialog">${html}</div>`;
    requestAnimationFrame(() => host.classList.add("open"));
    host.querySelector(".scrim").addEventListener("click", () => this._closeSheet());
    host.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => this._closeSheet()));
    bind?.(host.querySelector(".sheet"));
  }

  _closeSheet() {
    const host = this.shadowRoot.querySelector(".sheet-host");
    host.classList.remove("open");
    setTimeout(() => { if (!host.classList.contains("open")) host.innerHTML = ""; }, 220);
  }

  _toast(msg, err) {
    const host = this.shadowRoot.querySelector(".toast-host");
    host.innerHTML = `<div class="toast ${err ? "err" : ""}">${h(msg)}</div>`;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { host.innerHTML = ""; }, 3500);
  }

  _openEvent(ev) {
    const p = ev.person;
    const canDel = this._deletable(ev.cal);
    const canEdit = canDel && !ev.rrule && !ev.recurrence_id && !!this._writable(p);
    const last = ev.allDay ? addDays(ev.end, -1) : ev.end;
    let when = `${D_LONG[ev.start.getDay()]}, ${M_LONG[ev.start.getMonth()]} ${ev.start.getDate()}`;
    if (ev.allDay) when += same(ev.start, last) || last < ev.start ? " · All day" : ` – ${M_LONG[last.getMonth()]} ${last.getDate()}`;
    else when += ` · ${this._fmt(ev.start)} – ${this._fmt(ev.end)}`;
    const desc = h(ev.description.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/\n/g, "<br>");
    this._openSheet(`
      <div class="sh-head" style="--pc:${p.color}">
        <span class="${avCls(p)} lg">${h(p.avatar || initials(p.name))}</span>
        <div class="sh-ht"><div class="sh-who">${h(p.name)}</div><h2>${h(ev.title)}</h2></div>
        <button class="round" data-close aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button>
      </div>
      <div class="sh-row"><ha-icon icon="mdi:clock-outline"></ha-icon><span>${when}</span></div>
      ${ev.rrule || ev.recurrence_id ? `<div class="sh-row"><ha-icon icon="mdi:repeat"></ha-icon><span>Repeating event</span></div>` : ""}
      ${ev.location ? `<div class="sh-row"><ha-icon icon="mdi:map-marker-outline"></ha-icon><span>${h(ev.location)}</span></div>` : ""}
      ${desc ? `<div class="sh-desc">${desc}</div>` : ""}
      ${canDel ? `<div class="sh-actions">
        ${canEdit ? `<button class="btn ghost" data-a="edit"><ha-icon icon="mdi:pencil"></ha-icon>Edit</button>` : ""}
        <button class="btn danger" data-a="del"><ha-icon icon="mdi:trash-can-outline"></ha-icon>${ev.rrule || ev.recurrence_id ? "Delete this one" : "Delete"}</button>
      </div>` : ""}`, (sh) => {
      sh.querySelector("[data-a=edit]")?.addEventListener("click", () => this._openForm({ edit: ev }));
      sh.querySelector("[data-a=del]")?.addEventListener("click", (e) => {
        const b = e.currentTarget;
        if (!b.classList.contains("confirm")) { b.classList.add("confirm"); b.lastChild.textContent = "Tap again to delete"; return; }
        this._deleteEvent(ev);
      });
    });
  }

  async _deleteEvent(ev, quiet) {
    try {
      await this._hass.callWS({ type: "calendar/event/delete", entity_id: ev.cal, uid: ev.uid,
        ...(ev.recurrence_id ? { recurrence_id: ev.recurrence_id } : {}) });
      this._events = this._events.filter((x) => x !== ev);
      if (!quiet) { this._closeSheet(); this._toast("Event deleted"); this._renderContent(); }
      setTimeout(() => this._refresh(), 1500);
      return true;
    } catch (e) {
      this._toast(`Couldn't delete: ${e.message || e.code || e}`, true);
      return false;
    }
  }

  _openForm({ start, edit } = {}) {
    const writable = this._people.filter((p) => this._writable(p));
    if (!writable.length) { this._toast("None of these calendars allow adding events", true); return; }
    let who = edit ? edit.person : writable.find((p) => !this._hidden.has(p.id)) || writable[0];
    if (!this._writable(who)) who = writable[0];
    const s = edit ? edit.start : start || (() => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); if (this._view !== "month" || !start) { /* keep */ } return d; })();
    const e = edit ? (edit.allDay ? addDays(edit.end, -1) : edit.end) : new Date(s.getTime() + 60 * 60e3);
    const allDay = edit ? edit.allDay : false;
    this._openSheet(`
      <div class="sh-head"><h2>${edit ? "Edit event" : "New event"}</h2>
        <button class="round" data-close aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <form class="form" autocomplete="off">
        <input class="big" name="title" placeholder="What's happening?" value="${h(edit?.title || "")}" required>
        <div class="f-lbl">Whose calendar</div>
        <div class="who">${writable.map((p) => `<button type="button" class="person ${p === who ? "sel" : ""}" data-who="${p.id}" style="--pc:${p.color}">
          <span class="${avCls(p)}">${h(p.avatar || initials(p.name))}</span><span class="pn">${h(p.name)}</span></button>`).join("")}</div>
        <label class="tog"><input type="checkbox" name="allday" ${allDay ? "checked" : ""}><span class="sw"></span>All day</label>
        <div class="f-row">
          <label>Starts<input type="date" name="sd" value="${ymd(s)}" required></label>
          <label class="tm">&nbsp;<input type="time" name="st" value="${hm(s)}" step="300"></label>
        </div>
        <div class="f-row">
          <label>Ends<input type="date" name="ed" value="${ymd(e)}" required></label>
          <label class="tm">&nbsp;<input type="time" name="et" value="${hm(e)}" step="300"></label>
        </div>
        <input name="location" placeholder="Location (optional)" value="${h(edit?.location || "")}">
        <textarea name="notes" rows="2" placeholder="Notes (optional)">${h(edit?.description || "")}</textarea>
        <div class="sh-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn primary">${edit ? "Save" : "Add event"}</button></div>
      </form>`, (sh) => {
      const form = sh.querySelector("form");
      let sel = who;
      const syncAllDay = () => form.classList.toggle("allday", form.allday.checked);
      syncAllDay();
      form.allday.addEventListener("change", syncAllDay);
      form.sd.addEventListener("change", () => { if (form.ed.value < form.sd.value) form.ed.value = form.sd.value; });
      form.st.addEventListener("change", () => {
        if (form.sd.value === form.ed.value && form.et.value <= form.st.value) {
          const [hh, mm] = form.st.value.split(":").map(Number);
          const t = new Date(2000, 0, 1, hh, mm + 60);
          form.et.value = hm(t);
          if (t.getDate() !== 1) form.ed.value = ymd(addDays(parseDay(form.sd.value), 1));
        }
      });
      sh.querySelectorAll("[data-who]").forEach((b) => b.addEventListener("click", () => {
        sel = this._people.find((p) => p.id === b.dataset.who);
        sh.querySelectorAll("[data-who]").forEach((x) => x.classList.toggle("sel", x === b));
      }));
      if (!edit) setTimeout(() => form.title.focus(), 250);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const title = form.title.value.trim();
        if (!title) return;
        const event = { summary: title };
        if (form.allday.checked) {
          event.dtstart = form.sd.value;
          event.dtend = ymd(addDays(parseDay(form.ed.value), 1));
        } else {
          event.dtstart = `${form.sd.value}T${form.st.value}:00`;
          event.dtend = `${form.ed.value}T${form.et.value}:00`;
          if (event.dtend <= event.dtstart) { this._toast("End time must be after the start", true); return; }
        }
        if (form.location.value.trim()) event.location = form.location.value.trim();
        if (form.notes.value.trim()) event.description = form.notes.value.trim();
        const btn = form.querySelector("[type=submit]");
        btn.disabled = true; btn.textContent = "Saving…";
        try {
          await this._hass.callWS({ type: "calendar/event/create", entity_id: this._writable(sel), event });
          if (edit) await this._deleteEvent(edit, true);
          this._closeSheet();
          this._toast(edit ? "Event updated" : `Added to ${sel.name}'s calendar`);
          const d = parseDay(form.sd.value);
          if (d < this._range()[0] || d >= this._range()[1]) this._date = d;
          this._fetchedAt = 0;
          setTimeout(() => this._refresh(), 800);
        } catch (e) {
          btn.disabled = false; btn.textContent = edit ? "Save" : "Add event";
          this._toast(`Couldn't save: ${e.message || e.code || e}`, true);
        }
      });
    });
  }

  // ------------------------------------------------------------------ chores
  _renderChores(main) {
    main.innerHTML = `<div class="pane-title"><h1>Chores</h1><div class="sub">${D_LONG[new Date().getDay()]}</div></div><div class="chores-wrap"></div>`;
    if (!customElements.get("family-chores-card")) {
      main.querySelector(".chores-wrap").innerHTML = `<div class="empty">Load family-chores-card.js as a dashboard resource to see chores here.</div>`;
      return;
    }
    const el = document.createElement("family-chores-card");
    el.setConfig({ mode: "full", min_column_width: 240, embedded: true, ...(this._config.chores || {}) });
    el.hass = this._hass;
    main.querySelector(".chores-wrap").appendChild(el);
  }

  // ------------------------------------------------------------------ lists
  _listIds() {
    if (this._config.lists) return this._config.lists;
    return Object.keys(this._hass.states).filter((e) => e.startsWith("todo.") && !/_chores$/.test(e));
  }

  _renderLists(main) {
    const ids = this._listIds();
    if (!ids.length) { main.innerHTML = `<div class="empty">No to-do lists in Home Assistant yet.</div>`; return; }
    if (!this._activeList || !ids.includes(this._activeList)) this._activeList = ids[0];
    for (const id of ids) {
      if (!this._listUnsubs[id]) {
        this._listUnsubs[id] = this._hass.connection.subscribeMessage((m) => {
          this._lists[id] = m.items || [];
          if (this._tab === "lists") this._renderListItems();
        }, { type: "todo/item/subscribe", entity_id: id }).catch(() => null);
      }
    }
    const name = (id) => this._hass.states[id]?.attributes.friendly_name || id;
    main.innerHTML = `
      <div class="pane-title"><h1>Lists</h1></div>
      <div class="lists">
        <div class="list-tabs">${ids.map((id) => `<button class="lt ${id === this._activeList ? "on" : ""}" data-list="${id}">
          <ha-icon icon="mdi:${/shop|grocer/i.test(id) ? "cart-outline" : "format-list-bulleted"}"></ha-icon><span>${h(name(id))}</span>
          <b class="cnt" data-cnt="${id}"></b></button>`).join("")}</div>
        <div class="list-main">
          <form class="add-item"><input name="item" placeholder="Add to ${h(name(this._activeList))}…" autocomplete="off"><button class="btn primary" type="submit"><ha-icon icon="mdi:plus"></ha-icon></button></form>
          <div class="items"></div>
        </div>
      </div>`;
    main.querySelectorAll("[data-list]").forEach((b) => b.addEventListener("click", () => { this._activeList = b.dataset.list; this._renderLists(main); }));
    main.querySelector(".add-item").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = e.target.item.value.trim();
      if (!v) return;
      e.target.item.value = "";
      try { await this._hass.callService("todo", "add_item", { item: v }, { entity_id: this._activeList }); }
      catch (err) { this._toast(`Couldn't add: ${err.message || err}`, true); }
    });
    this._renderListItems();
  }

  _renderListItems() {
    const box = this.shadowRoot.querySelector(".items");
    if (!box) return;
    for (const [id, items] of Object.entries(this._lists)) {
      const c = this.shadowRoot.querySelector(`[data-cnt="${id}"]`);
      if (c) c.textContent = items.filter((i) => i.status === "needs_action").length || "";
    }
    const items = this._lists[this._activeList];
    if (!items) { box.innerHTML = `<div class="empty">Loading…</div>`; return; }
    const open = items.filter((i) => i.status === "needs_action");
    const done = items.filter((i) => i.status === "completed");
    const row = (i) => `<div class="item ${i.status === "completed" ? "done" : ""}">
      <button class="ck" data-toggle="${h(i.uid)}" data-status="${i.status}" aria-label="Toggle"><ha-icon icon="mdi:check"></ha-icon></button>
      <span class="it">${h(i.summary)}</span>
      ${i.status === "completed" ? `<button class="x" data-remove="${h(i.uid)}" aria-label="Remove"><ha-icon icon="mdi:close"></ha-icon></button>` : ""}</div>`;
    box.innerHTML = (open.length ? open.map(row).join("") : `<div class="empty">All clear ✨</div>`)
      + (done.length ? `<div class="done-hdr"><span>Done (${done.length})</span><button class="linkbtn" data-clear>Clear done</button></div>${done.map(row).join("")}` : "");
    const ent = { entity_id: this._activeList };
    box.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      b.closest(".item").classList.toggle("done");
      this._hass.callService("todo", "update_item", { item: b.dataset.toggle, status: b.dataset.status === "completed" ? "needs_action" : "completed" }, ent);
    }));
    box.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", () =>
      this._hass.callService("todo", "remove_item", { item: [b.dataset.remove] }, ent)));
    box.querySelector("[data-clear]")?.addEventListener("click", () =>
      this._hass.callService("todo", "remove_completed_items", {}, ent));
  }

  getCardSize() { return 14; }
  getGridOptions() { return { columns: "full", rows: "auto" }; }
}

const HUB_CSS = `
  :host { display: block; --r: 18px; font-family: Nunito, "Segoe UI", system-ui, sans-serif;
    --bg: #F6F3EE; --surface: #FFFFFF; --surface2: #FBF9F6; --ink: #22252B; --mute: #7A7F88; --line: #ECE7DF; --line2: #F3EFE9;
    --accent: #3D6FE0; --today: #3D6FE0; --danger: #D9483B; --shadow: 0 1px 2px rgba(34,37,43,.04), 0 6px 18px rgba(34,37,43,.06); }
  :host([theme=dark]) { --bg: #12151A; --surface: #1B2027; --surface2: #171B21; --ink: #EEF0F3; --mute: #9098A3; --line: #2A313A; --line2: #222830;
    --accent: #6E97F2; --today: #6E97F2; --shadow: 0 1px 2px rgba(0,0,0,.3), 0 8px 24px rgba(0,0,0,.25); }
  * { box-sizing: border-box; }
  button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  ha-icon { --mdc-icon-size: 22px; }
  .hub { position: relative; display: flex; flex-direction: column; gap: 14px; height: calc(100vh - var(--header-height, 56px) - 16px);
    min-height: 620px; background: var(--bg); color: var(--ink); border-radius: var(--r); padding: 16px 18px 18px; overflow: hidden; }

  /* header */
  .top { display: flex; align-items: center; gap: 28px; flex-shrink: 0; }
  .clock .time { font-size: 54px; font-weight: 800; letter-spacing: -1.5px; line-height: .95; }
  .clock .ampm { font-size: 18px; font-weight: 700; color: var(--mute); margin-left: 5px; letter-spacing: 0; }
  .clock .date { font-size: 17px; font-weight: 600; color: var(--mute); margin-top: 4px; }
  .wx { display: flex; align-items: center; gap: 18px; padding-left: 26px; border-left: 2px solid var(--line); }
  .wx-now { display: flex; align-items: center; gap: 10px; }
  .wx-ico { font-size: 40px; line-height: 1; }
  .wx-t { font-size: 34px; font-weight: 800; line-height: 1; }
  .wx-c { font-size: 13px; font-weight: 600; color: var(--mute); margin-top: 3px; }
  .wx-days { display: flex; gap: 6px; }
  .wx-d { display: flex; flex-direction: column; align-items: center; gap: 1px; font-size: 12px; font-weight: 700; color: var(--mute); padding: 4px 8px; border-radius: 12px; }
  .wx-d .wx-di { font-size: 20px; } .wx-d b { color: var(--ink); font-size: 14px; } .wx-d i { font-style: normal; font-size: 12px; }
  .people { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .person { display: flex; flex-direction: column; align-items: center; gap: 4px; background: none; border: none; padding: 4px 2px; width: 64px; transition: opacity .2s, transform .15s; }
  .person:active { transform: scale(.94); }
  .person .av { width: 46px; height: 46px; font-size: 19px; box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px var(--pc); }
  .person .pn { font-size: 12px; font-weight: 700; max-width: 64px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .person.off { opacity: .35; } .person.off .av { box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px var(--line); filter: grayscale(1); }
  .av.emoji { font-size: 26px; background: color-mix(in srgb, var(--pc) 22%, var(--surface)); }
  .av.sm.emoji { font-size: 17px; } .av.lg.emoji { font-size: 30px; }
  .av { display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; background: var(--pc); color: #fff; font-weight: 800; flex-shrink: 0; line-height: 1; }
  .av.sm { width: 30px; height: 30px; font-size: 13px; } .av.lg { width: 52px; height: 52px; font-size: 22px; }

  /* layout */
  .body { flex: 1; display: flex; gap: 14px; min-height: 0; }
  .rail { display: flex; flex-direction: column; gap: 8px; width: 84px; flex-shrink: 0; }
  .tab { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 12px 4px; border: none; border-radius: 16px; background: transparent; color: var(--mute); font-size: 12px; font-weight: 700; transition: background .2s, color .2s; }
  .tab ha-icon { --mdc-icon-size: 28px; }
  .tab.on { background: var(--surface); color: var(--accent); box-shadow: var(--shadow); }
  .grow { flex: 1; }
  .add { width: 68px; height: 68px; margin: 0 auto; border-radius: 22px; border: none; background: var(--accent); color: #fff; box-shadow: 0 8px 20px rgba(61,111,224,.35); transition: transform .15s; }
  .add ha-icon { --mdc-icon-size: 34px; } .add:active { transform: scale(.92); }
  .content { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--surface); border-radius: 22px; box-shadow: var(--shadow); padding: 14px 16px 16px; overflow: hidden; }

  /* calendar toolbar */
  .cal-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; flex-shrink: 0; }
  .cal-nav { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .cal-title { font-size: 28px; font-weight: 800; margin: 0 6px 0 8px; white-space: nowrap; letter-spacing: -.5px; }
  .cal-title span { color: var(--mute); font-weight: 700; }
  .cal-title.loading::after { content: ""; display: inline-block; width: 14px; height: 14px; margin-left: 10px; border: 2.5px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin .8s linear infinite; vertical-align: middle; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .round { width: 44px; height: 44px; border-radius: 50%; border: 1px solid var(--line); background: var(--surface); display: inline-flex; align-items: center; justify-content: center; color: var(--ink); flex-shrink: 0; }
  .round:active { background: var(--line2); }
  .pill { border: none; background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--accent); font-weight: 800; border-radius: 999px; padding: 10px 18px; font-size: 14px; }
  .seg { display: flex; background: var(--line2); border-radius: 14px; padding: 4px; flex-shrink: 0; }
  .seg button { border: none; background: none; padding: 9px 16px; border-radius: 11px; font-weight: 700; font-size: 14px; color: var(--mute); }
  .seg button.on { background: var(--surface); color: var(--ink); box-shadow: 0 1px 4px rgba(0,0,0,.1); }
  .cal-body { flex: 1; min-height: 0; display: flex; flex-direction: column; touch-action: pan-y; }
  .cal-body.in-right { animation: inR .28s ease; } .cal-body.in-left { animation: inL .28s ease; }
  @keyframes inR { from { opacity: .2; transform: translateX(40px); } } @keyframes inL { from { opacity: .2; transform: translateX(-40px); } }

  /* week / day grid */
  .grid { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .g-head, .g-all, .g-body { display: grid; }
  .dh { display: flex; flex-direction: column; align-items: center; padding-bottom: 8px; }
  .dh .dn { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; color: var(--mute); }
  .dh .dd { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 21px; font-weight: 800; margin-top: 2px; }
  .dh.wknd .dn { color: color-mix(in srgb, var(--mute) 70%, var(--accent)); }
  .dh.today .dn { color: var(--today); } .dh.today .dd { background: var(--today); color: #fff; }
  .single .dh { flex-direction: row; gap: 10px; justify-content: flex-start; padding-left: 8px; }
  .g-all { border-top: 1px solid var(--line); padding: 6px 0; }
  .g-lbl { font-size: 11px; font-weight: 700; color: var(--mute); text-align: right; padding: 6px 10px 0 0; }
  .ad { display: flex; flex-direction: column; gap: 3px; padding: 0 3px; min-width: 0; }
  .chip { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; padding: 5px 9px; border-radius: 10px; background: color-mix(in srgb, var(--pc) 16%, var(--surface)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
  .chip i { width: 8px; height: 8px; border-radius: 50%; background: var(--pc); flex-shrink: 0; }
  .more { font-size: 11px; font-weight: 700; color: var(--mute); padding: 1px 6px; }
  .g-body { flex: 1; min-height: 0; position: relative; border-top: 1px solid var(--line); }
  .axis { display: grid; grid-template-rows: repeat(var(--rows), 1fr); }
  .axis div { position: relative; } .axis span { position: absolute; top: -8px; right: 10px; font-size: 11px; font-weight: 700; color: var(--mute); white-space: nowrap; }
  .col { position: relative; border-left: 1px solid var(--line2); cursor: copy;
    background-image: linear-gradient(to bottom, var(--line2) 1px, transparent 1px); background-size: 100% calc(100% / var(--rows)); }
  .col.today { background-color: color-mix(in srgb, var(--today) 5%, transparent); }
  .ev { position: absolute; border-radius: 12px; padding: 6px 8px; overflow: hidden; cursor: pointer; z-index: 2;
    background: color-mix(in srgb, var(--pc) 17%, var(--surface)); border-left: 4px solid var(--pc); transition: transform .12s, box-shadow .12s; }
  .ev:active { transform: scale(.97); }
  .ev:hover { box-shadow: 0 4px 14px rgba(0,0,0,.12); z-index: 4; }
  .ev.past { opacity: .55; }
  .ev-t { font-size: 14px; font-weight: 800; line-height: 1.2; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; color: var(--ink); }
  .ev.short { padding: 2px 8px; display: flex; align-items: center; } .ev.short .ev-t { -webkit-line-clamp: 1; font-size: 12px; }
  .ev-m { font-size: 12px; font-weight: 600; color: var(--mute); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ev-av { position: absolute; right: 5px; bottom: 5px; width: 22px; height: 22px; border-radius: 50%; background: var(--pc); color: #fff; font-size: 10px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .nowline { position: absolute; height: 2px; background: var(--danger); z-index: 5; display: none; pointer-events: none; }
  .nowline::before { content: ""; position: absolute; left: -6px; top: -5px; width: 12px; height: 12px; border-radius: 50%; background: var(--danger); }

  /* month */
  .month { flex: 1; display: grid; grid-template-columns: repeat(7, minmax(0,1fr)); grid-template-rows: auto repeat(var(--weeks), minmax(0,1fr)); gap: 6px; min-height: 0; }
  .mdow { text-align: center; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; color: var(--mute); }
  .mc { border-radius: 14px; background: var(--surface2); border: 1px solid var(--line2); padding: 6px; display: flex; flex-direction: column; gap: 3px; min-height: 0; overflow: hidden; cursor: pointer; transition: background .15s; }
  .mc:active { background: var(--line2); }
  .mc.other { opacity: .45; }
  .mdn span { display: inline-flex; width: 28px; height: 28px; align-items: center; justify-content: center; border-radius: 50%; font-weight: 800; font-size: 15px; }
  .mc.today { border-color: var(--today); } .mc.today .mdn span { background: var(--today); color: #fff; }
  .mevs { display: flex; flex-direction: column; gap: 2px; min-height: 0; }
  .mev { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 2px 6px; border-radius: 7px; border-left: 3px solid var(--pc); }
  .mev b { font-weight: 800; color: var(--mute); }
  .mev.all { background: color-mix(in srgb, var(--pc) 18%, var(--surface)); border-left: none; font-weight: 700; }

  /* schedule */
  .sched { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding-right: 4px; }
  .sd { display: flex; gap: 18px; padding: 12px 6px; border-bottom: 1px solid var(--line2); }
  .sd-date { width: 62px; flex-shrink: 0; display: flex; flex-direction: column; align-items: center; }
  .sd-dn { font-size: 12px; font-weight: 800; text-transform: uppercase; color: var(--mute); letter-spacing: .08em; }
  .sd-dd { font-size: 30px; font-weight: 800; line-height: 1.1; } .sd-m { font-size: 12px; font-weight: 700; color: var(--mute); }
  .sd.today .sd-dn, .sd.today .sd-dd { color: var(--today); }
  .sd-list { flex: 1; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .sd-ev { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 14px; background: color-mix(in srgb, var(--pc) 11%, var(--surface)); cursor: pointer; }
  .sd-ev.past { opacity: .5; }
  .sd-x { min-width: 0; } .sd-t { font-size: 17px; font-weight: 800; } .sd-s { font-size: 13px; font-weight: 600; color: var(--mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sd-none { color: var(--mute); font-weight: 600; padding: 8px 2px; }
  .linkbtn { border: none; background: none; color: var(--accent); font-weight: 800; padding: 4px 6px; }

  /* sheets */
  .sheet-host { position: absolute; inset: 0; pointer-events: none; z-index: 20; }
  .sheet-host.open { pointer-events: auto; }
  .scrim { position: absolute; inset: 0; background: rgba(20,22,26,.38); opacity: 0; transition: opacity .2s; }
  .sheet { position: absolute; top: 50%; left: 50%; width: min(560px, calc(100% - 32px)); max-height: calc(100% - 32px); overflow-y: auto;
    background: var(--surface); border-radius: 26px; padding: 22px; box-shadow: 0 30px 80px rgba(0,0,0,.3); transform: translate(-50%, -46%) scale(.97); opacity: 0; transition: transform .22s ease, opacity .2s; }
  .open .scrim { opacity: 1; } .open .sheet { transform: translate(-50%, -50%); opacity: 1; }
  .sh-head { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
  .sh-head h2 { margin: 0; font-size: 24px; font-weight: 800; line-height: 1.2; flex: 1; }
  .sh-ht { flex: 1; min-width: 0; } .sh-ht h2 { font-size: 22px; } .sh-who { font-size: 13px; font-weight: 800; color: var(--pc); text-transform: uppercase; letter-spacing: .06em; }
  .sh-row { display: flex; align-items: center; gap: 12px; font-size: 16px; font-weight: 600; padding: 7px 2px; }
  .sh-row ha-icon { color: var(--mute); }
  .sh-desc { font-size: 14px; color: var(--mute); background: var(--surface2); border-radius: 14px; padding: 12px 14px; margin-top: 8px; word-break: break-word; max-height: 180px; overflow-y: auto; }
  .sh-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; }
  .btn { display: inline-flex; align-items: center; gap: 8px; border: none; border-radius: 14px; padding: 13px 20px; font-weight: 800; font-size: 15px; }
  .btn ha-icon { --mdc-icon-size: 20px; }
  .btn.primary { background: var(--accent); color: #fff; } .btn.primary:disabled { opacity: .6; }
  .btn.ghost { background: var(--line2); color: var(--ink); }
  .btn.danger { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger); }
  .btn.danger.confirm { background: var(--danger); color: #fff; }
  .form { display: flex; flex-direction: column; gap: 12px; }
  .form input, .form textarea { font: inherit; font-size: 16px; font-weight: 600; color: var(--ink); background: var(--surface2); border: 1.5px solid var(--line); border-radius: 14px; padding: 12px 14px; width: 100%; outline: none; }
  .form input:focus, .form textarea:focus { border-color: var(--accent); }
  .form input.big { font-size: 22px; font-weight: 800; padding: 14px 16px; }
  .form textarea { resize: none; }
  .f-lbl { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; color: var(--mute); margin-bottom: -4px; }
  .who { display: flex; gap: 4px; flex-wrap: wrap; }
  .who .person { width: 66px; } .who .person:not(.sel) { opacity: .45; } .who .person:not(.sel) .av { box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px transparent; }
  .who .person.sel .av { box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--pc); }
  .f-row { display: grid; grid-template-columns: 1fr 140px; gap: 10px; }
  .f-row label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 800; color: var(--mute); text-transform: uppercase; letter-spacing: .07em; }
  .form.allday .tm { visibility: hidden; }
  .tog { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 16px; cursor: pointer; user-select: none; }
  .tog input { display: none; }
  .sw { width: 50px; height: 30px; border-radius: 999px; background: var(--line); position: relative; transition: background .2s; }
  .sw::after { content: ""; position: absolute; left: 3px; top: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .2s; }
  .tog input:checked + .sw { background: var(--accent); } .tog input:checked + .sw::after { transform: translateX(20px); }

  /* toast */
  .toast-host { position: absolute; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 30; pointer-events: none; }
  .toast { background: var(--ink); color: var(--surface); padding: 12px 20px; border-radius: 14px; font-weight: 700; box-shadow: 0 10px 30px rgba(0,0,0,.25); animation: up .25s ease; white-space: nowrap; }
  .toast.err { background: var(--danger); color: #fff; }
  @keyframes up { from { opacity: 0; transform: translateY(10px); } }

  /* panes */
  .pane-title { display: flex; align-items: baseline; gap: 12px; margin: 2px 4px 12px; flex-shrink: 0; }
  .pane-title h1 { margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -.5px; } .pane-title .sub { color: var(--mute); font-weight: 700; font-size: 18px; }
  .chores-wrap { flex: 1; overflow-y: auto; min-height: 0;
    --primary-text-color: var(--ink); --secondary-text-color: var(--mute); --card-background-color: var(--surface);
    --divider-color: var(--line); --ha-card-background: transparent; --ha-card-box-shadow: none; --ha-card-border-width: 0; --secondary-background-color: var(--line2); }
  .empty { color: var(--mute); font-weight: 600; text-align: center; padding: 30px; }

  /* lists */
  .lists { flex: 1; display: flex; gap: 16px; min-height: 0; }
  .list-tabs { width: 220px; display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; }
  .lt { display: flex; align-items: center; gap: 10px; border: none; background: none; padding: 14px; border-radius: 14px; font-weight: 700; font-size: 16px; text-align: left; color: var(--mute); }
  .lt span { flex: 1; } .lt.on { background: color-mix(in srgb, var(--accent) 11%, transparent); color: var(--accent); }
  .cnt { font-size: 13px; background: var(--line2); color: var(--ink); border-radius: 999px; padding: 1px 9px; } .cnt:empty { display: none; }
  .list-main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .add-item { display: flex; gap: 10px; margin-bottom: 10px; }
  .add-item input { flex: 1; font: inherit; font-size: 18px; font-weight: 600; padding: 14px 16px; border-radius: 16px; border: 1.5px solid var(--line); background: var(--surface2); color: var(--ink); outline: none; }
  .add-item input:focus { border-color: var(--accent); }
  .add-item .btn { padding: 0 18px; }
  .items { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
  .item { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border-radius: 14px; background: var(--surface2); }
  .ck { width: 34px; height: 34px; border-radius: 50%; border: 2.5px solid var(--line); background: none; display: flex; align-items: center; justify-content: center; color: transparent; flex-shrink: 0; transition: all .15s; }
  .item.done .ck { background: #2FAE6B; border-color: #2FAE6B; color: #fff; }
  .it { flex: 1; font-size: 18px; font-weight: 700; } .item.done .it { color: var(--mute); text-decoration: line-through; }
  .x { border: none; background: none; color: var(--mute); padding: 6px; }
  .done-hdr { display: flex; justify-content: space-between; align-items: center; color: var(--mute); font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; padding: 14px 4px 4px; }

  @media (max-width: 1100px) {
    .wx-days { display: none; } .clock .time { font-size: 44px; } .person { width: 56px; } .person .av { width: 40px; height: 40px; }
    .rail { width: 70px; } .seg button { padding: 8px 11px; } .cal-title { font-size: 22px; }
  }
`;

if (!customElements.get("family-hub-card")) customElements.define("family-hub-card", FamilyHubCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "family-hub-card")) {
  window.customCards.push({ type: "family-hub-card", name: "Family Hub", description: "Full-screen family wall display: calendar, chores and lists, with tap-to-add events.", preview: false });
}
console.info(`%c FAMILY-HUB-CARD %c v${HUB_VERSION} `, "background:#3D6FE0;color:#fff;font-weight:700", "");
