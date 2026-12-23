"""The Family Hub sidebar panel and the shared hub settings."""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

FRONTEND_DIR = Path(__file__).parent / "frontend"
STATIC_URL = f"/{DOMAIN}_static"
PANEL_PATH = "family-hub"
OPT_HUB = "hub"
# Keys of the hub settings that set up the sidebar entry instead of the card.
SIDEBAR_KEYS = ("sidebar_title", "sidebar_icon")


def hub_config(hass: HomeAssistant) -> dict[str, Any]:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        return {}
    return dict(entries[0].options.get(OPT_HUB) or {})


async def async_setup_static(hass: HomeAssistant) -> None:
    """Serve the card and panel JavaScript from the integration folder."""
    websocket_api.async_register_command(hass, ws_hub_config)
    if hass.http is None:  # tests without the http component
        return
    from homeassistant.components.http import StaticPathConfig

    await hass.http.async_register_static_paths([StaticPathConfig(STATIC_URL, str(FRONTEND_DIR), False)])


def _files_stamp() -> str:
    """Changes whenever a frontend file changes, so browsers fetch the new JavaScript."""
    try:
        return str(int(max(f.stat().st_mtime for f in FRONTEND_DIR.glob("*.js"))))
    except (OSError, ValueError):
        return "0"


async def async_register(hass: HomeAssistant, entry: ConfigEntry, version: str) -> None:
    if "frontend" not in hass.config.components:
        return
    stamp = await hass.async_add_executor_job(_files_stamp)
    from homeassistant.components import frontend, panel_custom

    hub = entry.options.get(OPT_HUB) or {}
    frontend.async_remove_panel(hass, PANEL_PATH, warn_if_unknown=False)
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_PATH,
        webcomponent_name="family-hub-panel",
        sidebar_title=hub.get("sidebar_title", "Family"),
        sidebar_icon=hub.get("sidebar_icon", "mdi:home-heart"),
        module_url=f"{STATIC_URL}/family-hub-panel.js?v={version}.{stamp}",
        require_admin=False,
    )


@callback
def async_unregister(hass: HomeAssistant) -> None:
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components import frontend

    frontend.async_remove_panel(hass, PANEL_PATH, warn_if_unknown=False)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/hub_config"})
@callback
def ws_hub_config(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    cfg = {k: v for k, v in hub_config(hass).items() if k not in SIDEBAR_KEYS}
    connection.send_result(msg["id"], cfg)
