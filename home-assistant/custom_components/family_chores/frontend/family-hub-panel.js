/*
 * Family Hub sidebar panel. Registered by the Family Chores integration at /family-hub.
 * It shows the family-hub-card full screen, using the hub settings saved in the integration
 * (family_chores.set_hub_config), so the panel and any dashboard card share one setup.
 */
const v = new URL(import.meta.url).search;
await Promise.all([import(`./family-chores-card.js${v}`), import(`./family-hub-card.js${v}`)]);

class FamilyHubPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<style>
      :host { display: block; height: 100%; background: #F6F3EE; }
      family-hub-card { display: block; height: 100%; }
    </style>`;
  }

  set hass(hass) {
    this._hass = hass;
    this._ensure();
    this._card.hass = hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    if (this._card) this._card.narrow = narrow;
  }

  set panel(panel) { this._panel = panel; }

  _ensure() {
    if (this._card) return;
    this._card = document.createElement("family-hub-card");
    this._card.setConfig({ panel: true, height: "100dvh" });
    this._card.narrow = this._narrow;
    this.shadowRoot.appendChild(this._card);
  }
}

if (!customElements.get("family-hub-panel")) customElements.define("family-hub-panel", FamilyHubPanel);
