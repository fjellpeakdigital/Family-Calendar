/*
 * Family Hub sidebar panel. Registered by the Family Chores integration at /family-hub.
 * It shows the family-hub-card full screen, using the hub settings saved in the integration
 * (family_chores.set_hub_config), so the panel and any dashboard card share one setup.
 */
const v = new URL(import.meta.url).search;
const cardsLoaded = Promise.all([import(`./family-chores-card.js${v}`), import(`./family-hub-card.js${v}`)]);

class FamilyHubPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<style>
      :host { display: block; height: 100%; }
      family-hub-card { display: block; height: 100%; }
    </style>`;
  }

  connectedCallback() {
    // HA may set these before this element is upgraded; re-run them through the setters.
    for (const k of ["hass", "narrow", "panel", "route"]) {
      if (Object.prototype.hasOwnProperty.call(this, k)) {
        const val = this[k];
        delete this[k];
        this[k] = val;
      }
    }
  }

  set hass(hass) {
    this._hass = hass;
    if (this._card) this._card.hass = hass;
    else this._ensure();
  }

  set narrow(narrow) {
    this._narrow = narrow;
    if (this._card) this._card.narrow = narrow;
  }

  set panel(panel) { this._panel = panel; }

  set route(route) { this._route = route; }

  async _ensure() {
    if (this._creating) return;
    this._creating = true;
    await cardsLoaded;
    const card = document.createElement("family-hub-card");
    card.setConfig({ panel: true, height: "100dvh" });
    card.narrow = this._narrow;
    card.hass = this._hass;
    this._card = card;
    this.shadowRoot.appendChild(card);
  }
}

if (!customElements.get("family-hub-panel")) customElements.define("family-hub-panel", FamilyHubPanel);
