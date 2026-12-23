/*
 * Family Chores card for Home Assistant (needs the family_chores integration).
 * Port of the Family Dashboard chore chart (github.com/fjellpeakdigital/Family-Calendar).
 *
 * type: custom:family-chores-card
 * kids: [Colette, Theo]     # optional, default all kids in order
 * mode: full                # full | compact (progress strip only)
 * show_rewards: true
 * celebrate: true           # confetti + "All done" overlay
 */
const FCH_VERSION = "0.4.0";
const a_icon = (a) => a.icon || "🔔";
/** Alert is on when its entity is in `state` (string or list). */
const alertOn = (hass, a) => {
  const st = hass?.states[a.entity]?.state;
  return st != null && [].concat(a.state ?? "on").map(String).includes(st);
};
const runAlertAction = (hass, act) => {
  const [domain, service] = String(act.service || act.action).split(".");
  return hass.callService(domain, service, act.data || {}, act.target);
};
const PERIODS = {
  morning: { label: "Morning", emoji: "🌅" },
  afternoon: { label: "Afternoon", emoji: "☀️" },
  evening: { label: "Evening", emoji: "🌙" },
  anytime: { label: "Anytime", emoji: "✨" },
};
const escH = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

class FamilyChoresCard extends HTMLElement {
  static getStubConfig() { return { mode: "full" }; }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._sig = null;
    this._toast = null;
    this._celebrated = new Set();
    this._confettiFor = null;
  }

  setConfig(config) {
    this._config = { mode: "full", show_rewards: true, celebrate: true, summary_entity: "sensor.family_chores", ...config };
    this._sig = null;
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const ents = this._kidEntities();
    const sig = [hass.states[this._config.summary_entity]?.last_updated, ...ents.map((e) => hass.states[e]?.last_updated), this._toast?.id,
      ...(this._config.alerts || []).map((a) => hass.states[a.entity]?.state)].join("|");
    if (sig === this._sig) return;
    this._sig = sig;
    this._render();
  }

  /** A household alert that is on now and belongs to this chore (e.g. dishwasher clean -> Empty Dishwasher). */
  _alertFor(task) {
    const t = String(task).toLowerCase();
    return (this._config.alerts || []).find((a) => a.chore && [].concat(a.chore).some((c) => String(c).toLowerCase() === t)
      && alertOn(this._hass, a));
  }

  _kidEntities() {
    if (!this._hass) return [];
    const byKid = {};
    for (const [id, st] of Object.entries(this._hass.states)) {
      if (id.startsWith("sensor.") && st.attributes.kid_id && Array.isArray(st.attributes.chores)) byKid[st.attributes.kid_id] = id;
    }
    const summary = this._hass.states[this._config.summary_entity];
    let kids = summary?.attributes.kids || [];
    if (this._config.kids) {
      const want = this._config.kids.map((k) => String(k).toLowerCase());
      kids = want.map((w) => kids.find((k) => k.name.toLowerCase() === w || k.id === w)).filter(Boolean);
    }
    return kids.map((k) => byKid[k.id]).filter(Boolean);
  }

  _call(service, data) {
    return this._hass.callService("family_chores", service, data).catch((e) => {
      this._showToast(e.message || String(e));
    });
  }

  _callResp(service, data) {
    return this._hass.callWS({ type: "call_service", domain: "family_chores", service, service_data: data, return_response: true })
      .then((r) => r.response)
      .catch((e) => { this._showToast(e.message || String(e)); return null; });
  }

  _showToast(text, undo) {
    clearTimeout(this._toastTimer);
    this._toast = { id: Date.now(), text, undo };
    this._toastTimer = setTimeout(() => { this._toast = null; this._sig = null; this._render(); }, 5000);
    this._sig = null;
    this._render();
  }

  _render() {
    if (!this._config || !this._hass) return;
    const ents = this._kidEntities();
    const summary = this._hass.states[this._config.summary_entity];
    if (!summary) {
      this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card><div class="empty">Family Chores isn't set up yet. Add it under Settings › Devices &amp; services.</div></ha-card>`;
      return;
    }
    const kids = ents.map((e) => this._hass.states[e]);
    const compact = this._config.mode === "compact";
    let html = `<style>${CSS}</style><ha-card class="${compact ? "compact" : ""}">`;
    if (this._config.title) html += `<div class="title">${escH(this._config.title)}</div>`;
    if (!kids.length) html += `<div class="empty">No kids set up yet. Use the family_chores.add_kid action.</div>`;
    else if (compact) html += `<div class="strip">${kids.map((k) => this._compactKid(k)).join("")}</div>`;
    else html += `<div class="cols"${this._config.min_column_width ? ` style="--min-col:${Number(this._config.min_column_width)}px"` : ""}>${kids.map((k) => this._kidCol(k, summary.attributes.current_period)).join("")}</div>`;
    if (this._toast) {
      html += `<div class="toast"><span>${escH(this._toast.text)}</span>${this._toast.undo ? `<button class="undo">Undo</button>` : ""}</div>`;
    }
    html += `</ha-card>`;
    this.shadowRoot.innerHTML = html;
    this._bind(kids);
    if (this._confettiFor) {
      const col = this.shadowRoot.querySelector(`[data-kidcol="${this._confettiFor}"]`);
      if (col) this._confetti(col);
      this._confettiFor = null;
    }
  }

  _compactKid(st) {
    const a = st.attributes;
    if (!a.total) return "";
    return `<div class="sk ${a.all_done ? "alldone" : ""}">
      <div class="skn" style="color:${escH(a.color)}">${escH(a.emoji)} ${escH(a.kid_name)}</div>
      <div class="skp"><span class="skc">${st.state}/${a.total}${a.all_done ? " ✓" : ""}</span>
      <div class="pb"><div style="width:${a.percent}%;background:${escH(a.color)}"></div></div></div>
      <div class="skpts">⭐ ${a.points}</div></div>`;
  }

  _kidCol(st, activePeriod) {
    const a = st.attributes;
    let html = `<div class="kid ${a.all_done ? "alldone" : ""}" data-kidcol="${escH(a.kid_id)}" style="--kc:${escH(a.color)}">
      <div class="kh">
        <div class="kav" style="--p:${a.percent}"><span>${escH(a.emoji)}</span></div>
        <div class="kmeta"><div class="kn">${escH(a.kid_name)}</div>
          <div class="prog">${a.all_done ? "All done today!" : `${a.remaining} to go · ${st.state} of ${a.total} done`}</div></div>
        <div class="pts">⭐ ${a.points - (a.held_points || 0)}</div>
      </div><div class="list">`;
    if (!a.total) html += `<div class="none">No chores today!</div>`;
    let last = null;
    // Label "Anytime" only when the list also has timed sections.
    const timed = a.chores.some((c) => (c.period || "anytime") !== "anytime");
    for (const c of a.chores) {
      const p = c.period || "anytime";
      if ((p !== "anytime" || timed) && p !== last) {
        last = p;
        html += `<div class="div ${p === activePeriod ? "active" : ""}"><span>${PERIODS[p].emoji} ${PERIODS[p].label}</span></div>`;
      }
      const al = !c.done ? this._alertFor(c.task) : null;
      const dim = p !== "anytime" && p !== activePeriod && !c.done && !c.pending && !al;
      html += `<button class="chore ${c.done ? "done" : ""} ${c.pending ? "pending" : ""} ${al ? "alert" : ""} ${dim ? "dim" : ""}" data-kid="${escH(a.kid_id)}" data-chore="${escH(c.id)}"
          data-name="${escH(a.kid_name)}" data-task="${escH(c.task)}" data-pts="${c.points}" data-done="${c.done}"
          data-pending="${!!c.pending}" data-approval="${!!c.approval}">
        <span class="cb">${c.done ? "✓" : c.pending ? "⏳" : ""}</span>
        <span class="ct">${escH(c.task)}${c.pending ? `<span class="wait">Waiting for a parent</span>` : al ? `<span class="ready">${escH(a_icon(al))} ${escH(al.chore_label || "Ready now")}</span>` : ""}</span>
        ${c.streak >= 2 ? `<span class="streak" title="${c.streak}-day streak">🔥 ${c.streak}</span>` : ""}
        ${c.points > 0 ? `<span class="cp ${c.done ? "earned" : ""}">⭐ ${c.points}</span>` : ""}</button>`;
    }
    html += `</div>`;
    if (this._config.show_rewards && a.rewards?.length) {
      html += `<div class="rewards"><div class="rt">🏆 Rewards</div>`;
      const spendable = a.points - (a.held_points || 0);
      for (const r of a.rewards) {
        const waiting = (a.pending_claims || []).find((pc) => pc.reward_id === r.id);
        if (waiting) {
          html += `<div class="rw"><span class="re">${escH(r.emoji || "🎁")}</span>
            <div class="ri"><span class="rn">${escH(r.name)}</span><span class="rc">⭐ ${r.points} pts set aside</span></div>
            <span class="claim waiting">⏳ Asked</span></div>`;
          continue;
        }
        const can = spendable >= r.points;
        html += `<div class="rw ${can ? "can" : ""}"><span class="re">${escH(r.emoji || "🎁")}</span>
          <div class="ri"><span class="rn">${escH(r.name)}</span><span class="rc">⭐ ${r.points} pts</span></div>
          <button class="claim" ${can ? "" : "disabled"} data-kid="${escH(a.kid_id)}" data-reward="${escH(r.id)}" data-rname="${escH(r.name)}"
            data-remoji="${escH(r.emoji || "🎁")}" data-rpts="${r.points}" data-name="${escH(a.kid_name)}">${can ? "Claim!" : `${r.points - spendable} more`}</button></div>`;
      }
      html += `</div>`;
    }
    if (a.all_done && this._config.celebrate) {
      html += `<div class="party"><div class="pt">🎉 Amazing, ${escH(a.kid_name)}!</div><div class="ps">All done for today!</div></div>`;
    }
    return html + `</div>`;
  }

  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll(".chore").forEach((b) => b.addEventListener("click", async () => {
      const { kid, chore, name, task, pts, done, pending, approval } = b.dataset;
      const wasDone = done === "true";
      const al = !wasDone && pending !== "true" ? this._alertFor(task) : null;
      if (al?.clear_on_chore !== false && al?.action) runAlertAction(this._hass, al.action);
      if (pending === "true" || (approval === "true" && !wasDone)) {
        // Needs a parent: tapping asks for approval, tapping again withdraws the ask.
        const asking = pending !== "true";
        b.classList.toggle("pending", asking);
        b.querySelector(".cb").textContent = asking ? "⏳" : "";
        await this._call("toggle_chore", { kid, chore, done: asking });
        this._showToast(asking ? `⏳ ${name} · ${task}: sent to a parent to check` : `Took back: ${name} · ${task}`,
          () => this._call("toggle_chore", { kid, chore, done: !asking }));
        return;
      }
      b.classList.toggle("done", !wasDone);
      b.querySelector(".cb").textContent = wasDone ? "" : "✓";
      const before = this._hass.states[this._kidEntities().find((e) => this._hass.states[e].attributes.kid_id === kid)];
      const remainingBefore = before?.attributes.remaining;
      await this._call("toggle_chore", { kid, chore, done: !wasDone });
      if (!wasDone && remainingBefore === 1) this._confettiFor = kid;
      const p = Number(pts);
      this._showToast(`${wasDone ? "Unchecked" : "Checked"}: ${name} · ${task}${p ? ` (${wasDone ? "-" : "+"}${p} pts)` : ""}`,
        () => this._call("toggle_chore", { kid, chore, done: wasDone }));
    }));
    root.querySelectorAll(".claim:not([disabled])").forEach((b) => b.addEventListener("click", async () => {
      const { kid, reward, rname, remoji, rpts, name } = b.dataset;
      const res = await this._callResp("claim_reward", { kid, reward });
      if (!res) return;
      this._showToast(`${remoji} ${name} asked for ${rname} (${rpts} pts). A parent will OK it.`,
        () => this._call("undo_claim", { history_id: res.request }));
    }));
    const undo = root.querySelector(".toast .undo");
    if (undo) undo.addEventListener("click", () => {
      const fn = this._toast?.undo;
      this._toast = null;
      clearTimeout(this._toastTimer);
      fn?.();
    });
  }

  _confetti(container) {
    const colors = ["#58A6FF", "#FF7EB3", "#3FB950", "#D29922", "#F85149", "#ffffff"];
    const wrap = document.createElement("div");
    wrap.className = "confetti";
    for (let i = 0; i < 24; i++) {
      const p = document.createElement("span");
      const s = 6 + Math.random() * 8;
      p.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};width:${s}px;height:${s}px;
        animation-duration:${1.2 + Math.random() * 1.4}s;animation-delay:${Math.random() * 0.5}s;border-radius:${Math.random() > 0.5 ? "50%" : "2px"}`;
      wrap.appendChild(p);
    }
    container.appendChild(wrap);
    setTimeout(() => wrap.remove(), 3200);
  }

  getCardSize() { return this._config?.mode === "compact" ? 2 : 8; }
  getGridOptions() { return this._config?.mode === "compact" ? { columns: 12, rows: 2, min_columns: 4 } : { columns: 12, min_columns: 6, rows: "auto" }; }
}

const CSS = `
  :host { display: block; }
  ha-card { padding: 12px; position: relative; overflow: hidden; }
  .title { font-size: 18px; font-weight: 600; margin: 0 0 10px 2px; color: var(--primary-text-color); }
  .empty, .none { color: var(--secondary-text-color); padding: 16px; text-align: center; font-size: 14px; }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(var(--min-col, 170px), 1fr)); gap: 10px; }
  .kid { position: relative; border-radius: 20px; background: color-mix(in srgb, var(--kc) 6%, var(--card-background-color, transparent)); border: 1px solid var(--divider-color, rgba(127,127,127,.18)); padding: 12px; overflow: hidden; display: flex; flex-direction: column; gap: 8px; }
  .kh { display: flex; align-items: center; gap: 12px; padding: 2px 2px 6px; }
  .kav { width: 58px; height: 58px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
    background: conic-gradient(var(--kc) calc(var(--p) * 1%), rgba(127,127,127,.18) 0); transition: background .4s; }
  .kav span { width: 48px; height: 48px; border-radius: 50%; background: var(--card-background-color, #fff); display: flex; align-items: center; justify-content: center; font-size: 26px; }
  .kmeta { flex: 1; min-width: 0; }
  .kn { font-size: 22px; font-weight: 800; color: var(--kc); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.1; }
  .prog { font-size: 13px; font-weight: 600; color: var(--secondary-text-color); margin-top: 2px; }
  .pts { font-size: 15px; font-weight: 800; background: rgba(210,153,34,.16); color: #C08A12; padding: 6px 12px; border-radius: 999px; white-space: nowrap; }
  .pb { height: 8px; border-radius: 999px; background: rgba(127,127,127,.18); overflow: hidden; }
  .pb > div { height: 100%; border-radius: 999px; background: var(--kc); transition: width .3s; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .div { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--secondary-text-color); margin-top: 4px; display: flex; align-items: center; gap: 8px; }
  .div::after { content: ""; flex: 1; height: 1px; background: var(--divider-color, rgba(127,127,127,.2)); }
  .div.active { color: var(--kc); }
  .chore { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 1px solid var(--divider-color, rgba(127,127,127,.18));
    background: var(--card-background-color, transparent); border-radius: 12px; padding: 8px 10px; font: inherit; color: var(--primary-text-color); cursor: pointer;
    min-height: 54px; transition: transform .08s, opacity .2s; -webkit-tap-highlight-color: transparent; }
  .chore:active { transform: scale(.98); }
  .chore.dim { opacity: .55; }
  .chore.pending { border-style: dashed; border-color: var(--kc); background: color-mix(in srgb, var(--kc) 8%, var(--card-background-color, transparent)); }
  .chore.pending .cb { background: color-mix(in srgb, var(--kc) 22%, transparent); font-size: 14px; }
  .chore.alert { border-color: #E0A100; background: color-mix(in srgb, #F5B800 12%, var(--card-background-color, transparent)); }
  .ready { display: block; font-size: 12px; font-weight: 800; color: #B07A00; margin-top: 2px; }
  .wait { display: block; font-size: 12px; font-weight: 700; color: var(--kc); margin-top: 2px; }
  .claim.waiting { border-style: dashed; color: var(--kc); cursor: default; }
  .cb { width: 30px; height: 30px; border-radius: 50%; border: 2px solid var(--kc); display: flex; align-items: center; justify-content: center; font-weight: 800; color: #fff; flex-shrink: 0; font-size: 15px; }
  .chore.done .cb { background: var(--kc); }
  .ct { flex: 1; font-size: 16px; font-weight: 700; line-height: 1.2; }
  .chore.done .ct { text-decoration: line-through; color: var(--secondary-text-color); }
  .streak { font-size: 12px; font-weight: 700; color: #F0883E; }
  .cp { font-size: 12px; font-weight: 700; color: var(--secondary-text-color); }
  .cp.earned { color: #D29922; }
  .rewards { border-top: 1px dashed var(--divider-color, rgba(127,127,127,.25)); padding-top: 8px; display: flex; flex-direction: column; gap: 6px; }
  .rt { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--secondary-text-color); }
  .rw { display: flex; align-items: center; gap: 8px; }
  .re { font-size: 20px; } .ri { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .rn { font-size: 14px; font-weight: 600; color: var(--primary-text-color); } .rc { font-size: 11px; color: var(--secondary-text-color); }
  .claim { font: inherit; font-size: 12px; font-weight: 700; border-radius: 999px; padding: 6px 12px; border: 1px solid var(--divider-color, rgba(127,127,127,.3)); background: none; color: var(--secondary-text-color); }
  .rw.can .claim { background: var(--kc); color: #fff; border-color: var(--kc); cursor: pointer; }
  .party { position: absolute; inset: 0; background: color-mix(in srgb, var(--card-background-color, #000) 72%, transparent); display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; pointer-events: none; animation: fade .4s; }
  .pt { font-size: 24px; font-weight: 800; color: var(--kc); } .ps { font-size: 15px; color: var(--secondary-text-color); }
  @keyframes fade { from { opacity: 0; } }
  .confetti { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 5; }
  .confetti span { position: absolute; top: -12px; animation: fall linear forwards; }
  @keyframes fall { to { transform: translateY(110vh) rotate(720deg); opacity: .2; } }
  .toast { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); background: #24292F; color: #fff; border-radius: 12px; padding: 8px 8px 8px 14px; display: flex; align-items: center; gap: 12px; font-size: 13px; box-shadow: 0 6px 20px rgba(0,0,0,.35); z-index: 6; max-width: 90%; }
  .undo { font: inherit; font-weight: 700; background: none; border: none; color: #58A6FF; cursor: pointer; padding: 4px 8px; }
  /* compact */
  .strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
  .sk { border-radius: 12px; background: rgba(127,127,127,.06); border: 1px solid var(--divider-color, rgba(127,127,127,.18)); padding: 8px 10px; display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; align-items: center; }
  .skn { font-weight: 700; font-size: 15px; } .skpts { font-size: 12px; font-weight: 700; color: #D29922; }
  .skp { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; } .skc { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; }
  .skp .pb { flex: 1; } .sk.alldone { border-color: #3FB950; }
`;

if (!customElements.get("family-chores-card")) customElements.define("family-chores-card", FamilyChoresCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "family-chores-card")) {
  window.customCards.push({ type: "family-chores-card", name: "Family Chores", description: "Kids' chore chart with points, streaks, rewards and undo.", preview: false });
}
console.info(`%c FAMILY-CHORES-CARD %c v${FCH_VERSION} `, "background:#3FB950;color:#0D1117;font-weight:700", "");
