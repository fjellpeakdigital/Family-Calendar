from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .const import DOMAIN, SIGNAL_UPDATED
from .data import ChoreData


class ChoreEntity(Entity):
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, data: ChoreData, entry: ConfigEntry, kid: dict | None, key: str) -> None:
        self.data = data
        self.kid_id = kid["id"] if kid else None
        self._attr_unique_id = f"{entry.entry_id}_{self.kid_id or 'family'}_{key}"
        dev_id = f"{entry.entry_id}_{self.kid_id}" if kid else entry.entry_id
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, dev_id)}, name=kid["name"] if kid else "Family Chores",
            manufacturer="Family Dashboard", model="Kid" if kid else "Chore chart",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def kid(self) -> dict:
        return self.data.kid(self.kid_id)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_UPDATED, self._updated))

    @callback
    def _updated(self) -> None:
        if self.kid_id and not any(k["id"] == self.kid_id for k in self.data.data["kids"]):
            return
        self.async_write_ha_state()
