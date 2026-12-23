from __future__ import annotations

import copy

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import PERIODS
from .data import ChoreData
from .entity import ChoreEntity


def current_period() -> str | None:
    h = dt_util.now().hour
    for k, p in PERIODS.items():
        if k != "anytime" and p["start"] <= h < p["end"]:
            return k
    return None


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    data: ChoreData = entry.runtime_data
    ents: list = [FamilySensor(data, entry, None, "summary"), ApprovalsSensor(data, entry, None, "approvals")]
    for kid in data.data["kids"]:
        ents += [KidChoresSensor(data, entry, kid, "chores"), KidPointsSensor(data, entry, kid, "points")]
    add(ents)


class FamilySensor(ChoreEntity, SensorEntity):
    """State: chores left today across all kids. Attributes: the kid list, for the card."""
    _attr_name = None
    _attr_icon = "mdi:broom"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _unrecorded_attributes = frozenset({"kids", "history"})

    @property
    def native_value(self):
        return sum(sum(1 for c in self.data.today_chores(k) if not c["done"]) for k in self.data.data["kids"])

    @property
    def extra_state_attributes(self):
        kids = []
        for k in self.data.data["kids"]:
            chores = self.data.today_chores(k)
            kids.append({"id": k["id"], "name": k["name"], "emoji": k["emoji"], "color": k["color"],
                         "done": sum(1 for c in chores if c["done"]), "total": len(chores),
                         "points": self.data.points(k["id"])})
        return {"kids": kids, "current_period": current_period(), "history": copy.deepcopy(self.data.data["history"][:10])}


class KidChoresSensor(ChoreEntity, SensorEntity):
    """State: chores done today. Attributes: today's chores, points, rewards."""
    _attr_translation_key = "chores"
    _attr_icon = "mdi:checkbox-marked-circle-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _unrecorded_attributes = frozenset({"chores", "rewards", "all_chores"})

    @property
    def native_value(self):
        return sum(1 for c in self.data.today_chores(self.kid) if c["done"])

    @property
    def extra_state_attributes(self):
        k = self.kid
        chores = self.data.today_chores(k)
        total = len(chores)
        done = sum(1 for c in chores if c["done"])
        return {
            "kid_id": k["id"], "kid_name": k["name"], "emoji": k["emoji"], "color": k["color"],
            "total": total, "remaining": total - done, "all_done": total > 0 and done == total,
            "percent": round(done / total * 100) if total else 0,
            "points": self.data.points(k["id"]), "current_period": current_period(),
            # Points set aside for reward claims a parent hasn't approved yet.
            "held_points": self.data.held_points(k["id"]),
            "pending_claims": [p for p in self.data.pending_items() if p["type"] == "claim" and p["kid_id"] == k["id"]],
            # Deep copies: HA compares old and new attributes to decide whether to fire a
            # state change, so handing it our live lists would hide in-place edits.
            "chores": chores, "rewards": copy.deepcopy(k["rewards"]),
            "all_chores": copy.deepcopy(k["chores"]),
        }


class ApprovalsSensor(ChoreEntity, SensorEntity):
    """State: chores and reward claims waiting for a parent. Attributes: the requests."""
    _attr_translation_key = "approvals"
    _attr_icon = "mdi:account-check"
    _unrecorded_attributes = frozenset({"requests"})

    @property
    def native_value(self):
        return len(self.data.pending_items())

    @property
    def extra_state_attributes(self):
        return {"requests": self.data.pending_items()}


class KidPointsSensor(ChoreEntity, SensorEntity):
    _attr_translation_key = "points"
    _attr_icon = "mdi:star"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "pts"

    @property
    def native_value(self):
        return self.data.points(self.kid_id)
