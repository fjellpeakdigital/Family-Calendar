"""Family Chores: kids' chore charts with points, streaks and rewards."""
from __future__ import annotations

import json

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.typing import ConfigType

from .const import DAYS, DOMAIN, PERIODS, SIGNAL_KIDS_CHANGED, SIGNAL_UPDATED
from .data import ChoreData

PLATFORMS = [Platform.SENSOR, Platform.TODO]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

KID = vol.Required("kid")
DAYS_V = vol.All(cv.ensure_list, [vol.In(DAYS)])
PERIOD_V = vol.In(list(PERIODS))
COLOR_V = vol.Match(r"^#[0-9A-Fa-f]{6}$")

SCHEMAS = {
    "toggle_chore": vol.Schema({KID: cv.string, vol.Required("chore"): cv.string, vol.Optional("done"): cv.boolean}),
    "claim_reward": vol.Schema({KID: cv.string, vol.Required("reward"): cv.string}),
    "undo_claim": vol.Schema({vol.Optional("history_id"): cv.string}),
    "adjust_points": vol.Schema({KID: cv.string, vol.Exclusive("delta", "pts"): vol.Coerce(int),
                                 vol.Exclusive("set_to", "pts"): vol.All(vol.Coerce(int), vol.Range(min=0))}),
    "add_kid": vol.Schema({vol.Required("name"): cv.string, vol.Optional("emoji"): cv.string, vol.Optional("color"): COLOR_V}),
    "update_kid": vol.Schema({KID: cv.string, vol.Optional("name"): cv.string, vol.Optional("emoji"): cv.string,
                              vol.Optional("color"): COLOR_V}),
    "remove_kid": vol.Schema({KID: cv.string}),
    "add_chore": vol.Schema({KID: cv.string, vol.Required("task"): cv.string, vol.Optional("days"): DAYS_V,
                             vol.Optional("period"): PERIOD_V, vol.Optional("points", default=1): vol.Coerce(int)}),
    "update_chore": vol.Schema({KID: cv.string, vol.Required("chore"): cv.string, vol.Optional("task"): cv.string,
                                vol.Optional("days"): DAYS_V, vol.Optional("period"): PERIOD_V,
                                vol.Optional("points"): vol.Coerce(int)}),
    "remove_chore": vol.Schema({KID: cv.string, vol.Required("chore"): cv.string}),
    "add_reward": vol.Schema({KID: cv.string, vol.Required("name"): cv.string, vol.Required("points"): vol.Coerce(int),
                              vol.Optional("emoji"): cv.string}),
    "remove_reward": vol.Schema({KID: cv.string, vol.Required("reward"): cv.string}),
    "import_app_data": vol.Schema({vol.Required("data"): vol.Any(dict, cv.string)}),
}


def _data(hass: HomeAssistant) -> ChoreData:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise ServiceValidationError("Family Chores is not set up")
    return entries[0].runtime_data


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    @callback
    def handle(call: ServiceCall):
        d = _data(hass)
        a = call.data
        s = call.service
        if s == "toggle_chore":
            return {"done": d.set_chore_done(a["kid"], a["chore"], a.get("done"))}
        if s == "claim_reward":
            d.claim_reward(a["kid"], a["reward"])
        elif s == "undo_claim":
            d.undo_claim(a.get("history_id"))
        elif s == "adjust_points":
            d.adjust_points(a["kid"], a.get("delta"), a.get("set_to"))
        elif s == "add_kid":
            d.add_kid(a["name"], a.get("emoji"), a.get("color"))
        elif s == "update_kid":
            d.update_kid(a["kid"], a.get("name"), a.get("emoji"), a.get("color"))
        elif s == "remove_kid":
            d.remove_kid(a["kid"])
        elif s == "add_chore":
            d.add_chore(a["kid"], a["task"], a.get("days"), a.get("period"), a.get("points"))
        elif s == "update_chore":
            d.update_chore(a["kid"], a["chore"], a.get("task"), a.get("days"), a.get("period"), a.get("points"))
        elif s == "remove_chore":
            d.remove_chore(a["kid"], a["chore"])
        elif s == "add_reward":
            d.add_reward(a["kid"], a["name"], a["points"], a.get("emoji"))
        elif s == "remove_reward":
            d.remove_reward(a["kid"], a["reward"])
        elif s == "import_app_data":
            payload = a["data"]
            if isinstance(payload, str):
                try:
                    payload = json.loads(payload)
                except ValueError as err:
                    raise ServiceValidationError(f"Not valid JSON: {err}") from err
            # Values copied straight from localStorage are JSON strings themselves.
            payload = {k: (json.loads(v) if isinstance(v, str) and v[:1] in "[{" else v) for k, v in payload.items()}
            return {"kids": d.import_app_data(payload)}
        return None

    for name, schema in SCHEMAS.items():
        resp = SupportsResponse.OPTIONAL if name in ("toggle_chore", "import_app_data") else SupportsResponse.NONE
        hass.services.async_register(DOMAIN, name, handle, schema, supports_response=resp)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    data = ChoreData(hass)
    await data.async_load(seed=entry.data.get("seed", False))
    entry.runtime_data = data

    @callback
    def _midnight(_now) -> None:
        data.changed()

    entry.async_on_unload(async_track_time_change(hass, _midnight, hour=0, minute=0, second=5))

    @callback
    def _kids_changed() -> None:
        hass.async_create_task(hass.config_entries.async_reload(entry.entry_id))

    entry.async_on_unload(async_dispatcher_connect(hass, SIGNAL_KIDS_CHANGED, _kids_changed))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    data: ChoreData = entry.runtime_data
    await data._store.async_save(data.data)  # flush before reload
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
