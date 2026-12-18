"""Chore state: kids, chores, rewards, points, streaks, daily completions."""
from __future__ import annotations

from datetime import date, timedelta
import uuid

from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DAYS, KEEP_DAYS, PERIOD_ORDER, PERIODS, SEED_KIDS, SIGNAL_KIDS_CHANGED,
    SIGNAL_UPDATED, STORAGE_KEY, STORAGE_VERSION,
)


def _id() -> str:
    return uuid.uuid4().hex[:8]


def day_name(d: date) -> str:
    return DAYS[d.weekday()]


def prev_scheduled_day(days: list[str], frm: date) -> date | None:
    for i in range(1, 8):
        d = frm - timedelta(days=i)
        if day_name(d) in days:
            return d
    return None


class ChoreData:
    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self.data: dict = {"kids": [], "points": {}, "streaks": {}, "done": {}, "history": []}

    async def async_load(self, seed: bool) -> None:
        stored = await self._store.async_load()
        if stored:
            self.data.update(stored)
        elif seed:
            for k in SEED_KIDS:
                kid = self._new_kid(k["name"], k["emoji"], k["color"])
                for c in k["chores"]:
                    kid["chores"].append(self._new_chore(c["task"], c["days"], "anytime", 1))
            self._save()

    # ---- helpers ---------------------------------------------------------
    @staticmethod
    def today() -> date:
        return dt_util.now().date()

    def _save(self) -> None:
        self._store.async_delay_save(lambda: self.data, 1)

    @callback
    def changed(self, kids_changed: bool = False) -> None:
        self._prune()
        self._save()
        if kids_changed:
            async_dispatcher_send(self.hass, SIGNAL_KIDS_CHANGED)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    def _prune(self) -> None:
        cutoff = (self.today() - timedelta(days=KEEP_DAYS)).isoformat()
        self.data["done"] = {d: v for d, v in self.data["done"].items() if d >= cutoff}
        self.data["history"] = self.data["history"][:300]

    def kid(self, kid_id: str) -> dict:
        for k in self.data["kids"]:
            if k["id"] == kid_id or k["name"].lower() == str(kid_id).lower():
                return k
        raise ServiceValidationError(f"No kid named or with id {kid_id}")

    def chore(self, kid: dict, chore_id: str) -> dict:
        for c in kid["chores"]:
            if c["id"] == chore_id or c["task"].lower() == str(chore_id).lower():
                return c
        raise ServiceValidationError(f"{kid['name']} has no chore {chore_id}")

    def reward(self, kid: dict, reward_id: str) -> dict:
        for r in kid["rewards"]:
            if r["id"] == reward_id or r["name"].lower() == str(reward_id).lower():
                return r
        raise ServiceValidationError(f"{kid['name']} has no reward {reward_id}")

    @staticmethod
    def _new_chore(task, days, period, points) -> dict:
        days = [d for d in DAYS if d in (days or DAYS)]
        return {"id": _id(), "task": task, "days": days, "period": period or "anytime", "points": int(points or 0)}

    def _new_kid(self, name, emoji, color) -> dict:
        kid = {"id": _id(), "name": name, "emoji": emoji or "🧒", "color": color or "#58A6FF",
               "chores": [], "rewards": []}
        self.data["kids"].append(kid)
        return kid

    # ---- queries ---------------------------------------------------------
    def is_done(self, kid_id: str, chore_id: str, d: date | None = None) -> bool:
        d = d or self.today()
        return bool(self.data["done"].get(d.isoformat(), {}).get(f"{kid_id}__{chore_id}"))

    def streak(self, kid_id: str, chore: dict) -> int:
        e = self.data["streaks"].get(f"{kid_id}__{chore['id']}")
        if not e or not e.get("count"):
            return 0
        today = self.today()
        if e["last"] == today.isoformat():
            return e["count"]
        prev = prev_scheduled_day(chore["days"], today)
        if prev and e["last"] == prev.isoformat():
            return e["count"]
        return 0

    def today_chores(self, kid: dict) -> list[dict]:
        today = self.today()
        dn = day_name(today)
        out = []
        for c in kid["chores"]:
            if dn not in c["days"]:
                continue
            out.append({
                "id": c["id"], "task": c["task"], "period": c.get("period", "anytime"),
                "points": c.get("points", 0), "done": self.is_done(kid["id"], c["id"], today),
                "streak": self.streak(kid["id"], c),
            })
        out.sort(key=lambda c: PERIOD_ORDER.index(c["period"]) if c["period"] in PERIOD_ORDER else 9)
        return out

    def points(self, kid_id: str) -> int:
        return int(self.data["points"].get(kid_id, 0))

    # ---- mutations: daily use -------------------------------------------
    def set_chore_done(self, kid_id: str, chore_id: str, done: bool | None = None) -> bool:
        kid = self.kid(kid_id)
        chore = self.chore(kid, chore_id)
        today = self.today()
        key = f"{kid['id']}__{chore['id']}"
        day = self.data["done"].setdefault(today.isoformat(), {})
        was = bool(day.get(key))
        new = (not was) if done is None else done
        if new == was:
            return new
        if new:
            day[key] = True
        else:
            day.pop(key, None)
        pts = chore.get("points", 0)
        if pts:
            cur = self.points(kid["id"])
            self.data["points"][kid["id"]] = max(0, cur + (pts if new else -pts))
        self._streak_update(kid["id"], chore, new, today)
        self.changed()
        return new

    def _streak_update(self, kid_id: str, chore: dict, done: bool, today: date) -> None:
        key = f"{kid_id}__{chore['id']}"
        e = self.data["streaks"].get(key) or {"count": 0, "last": ""}
        prev = prev_scheduled_day(chore["days"], today)
        prev_s = prev.isoformat() if prev else ""
        if done:
            if e["last"] == today.isoformat():
                return
            e = {"count": e["count"] + 1 if e["last"] == prev_s else 1, "last": today.isoformat()}
            self.data["streaks"][key] = e
        elif e["last"] == today.isoformat():
            n = max(0, e["count"] - 1)
            if n == 0:
                self.data["streaks"].pop(key, None)
            else:
                self.data["streaks"][key] = {"count": n, "last": prev_s}

    def claim_reward(self, kid_id: str, reward_id: str) -> None:
        kid = self.kid(kid_id)
        r = self.reward(kid, reward_id)
        cur = self.points(kid["id"])
        if cur < r["points"]:
            raise ServiceValidationError(f"{kid['name']} needs {r['points'] - cur} more points for {r['name']}")
        self.data["points"][kid["id"]] = cur - r["points"]
        self.data["history"].insert(0, {"id": _id(), "type": "claim", "kid_id": kid["id"], "reward": r["name"],
                                        "emoji": r.get("emoji"), "points": r["points"],
                                        "at": dt_util.now().isoformat(timespec="seconds")})
        self.changed()

    def undo_claim(self, history_id: str | None) -> None:
        for i, h in enumerate(self.data["history"]):
            if h["type"] == "claim" and (history_id is None or h["id"] == history_id):
                self.data["points"][h["kid_id"]] = self.points(h["kid_id"]) + h["points"]
                del self.data["history"][i]
                self.changed()
                return
        raise ServiceValidationError("No reward claim to undo")

    def adjust_points(self, kid_id: str, delta: int | None, set_to: int | None) -> None:
        kid = self.kid(kid_id)
        val = set_to if set_to is not None else self.points(kid["id"]) + (delta or 0)
        self.data["points"][kid["id"]] = max(0, int(val))
        self.changed()

    # ---- mutations: setup ------------------------------------------------
    def add_kid(self, name, emoji=None, color=None) -> None:
        if any(k["name"].lower() == name.lower() for k in self.data["kids"]):
            raise ServiceValidationError(f"{name} already exists")
        self._new_kid(name, emoji, color)
        self.changed(kids_changed=True)

    def update_kid(self, kid_id, name=None, emoji=None, color=None) -> None:
        kid = self.kid(kid_id)
        for k, v in (("name", name), ("emoji", emoji), ("color", color)):
            if v:
                kid[k] = v
        self.changed()

    def remove_kid(self, kid_id) -> None:
        kid = self.kid(kid_id)
        self.data["kids"].remove(kid)
        self.data["points"].pop(kid["id"], None)
        self.changed(kids_changed=True)

    def add_chore(self, kid_id, task, days=None, period=None, points=1) -> None:
        kid = self.kid(kid_id)
        kid["chores"].append(self._new_chore(task, days, period, points))
        self.changed()

    def update_chore(self, kid_id, chore_id, task=None, days=None, period=None, points=None) -> None:
        kid = self.kid(kid_id)
        c = self.chore(kid, chore_id)
        if task:
            c["task"] = task
        if days:
            c["days"] = [d for d in DAYS if d in days]
        if period:
            c["period"] = period
        if points is not None:
            c["points"] = int(points)
        self.changed()

    def remove_chore(self, kid_id, chore_id) -> None:
        kid = self.kid(kid_id)
        kid["chores"].remove(self.chore(kid, chore_id))
        self.changed()

    def add_reward(self, kid_id, name, points, emoji=None) -> None:
        kid = self.kid(kid_id)
        kid["rewards"].append({"id": _id(), "name": name, "points": int(points), "emoji": emoji or "🎁"})
        self.changed()

    def remove_reward(self, kid_id, reward_id) -> None:
        kid = self.kid(kid_id)
        kid["rewards"].remove(self.reward(kid, reward_id))
        self.changed()

    def import_app_data(self, payload: dict) -> int:
        """Import from the old app's localStorage (fd_people, fd_chore_data, fd_rewards, fd_points, fd_streaks)."""
        people = [p for p in payload.get("fd_people", []) if p.get("type") == "kid"]
        if not people:
            raise ServiceValidationError("No kids found in fd_people")
        chores = payload.get("fd_chore_data", {})
        rewards = payload.get("fd_rewards", {})
        points = payload.get("fd_points", {})
        streaks = payload.get("fd_streaks", {})
        kids = []
        for p in people:
            kids.append({
                "id": p["id"], "name": p["name"], "emoji": p.get("emoji") or "🧒", "color": p.get("color") or "#58A6FF",
                "chores": [{"id": c["id"], "task": c["task"], "days": [d for d in DAYS if d in c.get("days", DAYS)],
                            "period": c.get("period") or "anytime", "points": int(c.get("points") or 0)}
                           for c in chores.get(p["id"], [])],
                "rewards": [{"id": r.get("id") or _id(), "name": r["name"], "points": int(r.get("points") or 0),
                             "emoji": r.get("emoji") or "🎁"} for r in rewards.get(p["id"], [])],
            })
        self.data["kids"] = kids
        self.data["points"] = {k: int(v) for k, v in points.items()}
        self.data["streaks"] = {k: {"count": v.get("count", 0), "last": v.get("lastDate", "")} for k, v in streaks.items()}
        today_key = f"fd_chore_{self.today().isoformat()}"
        if isinstance(payload.get(today_key), dict):
            self.data["done"][self.today().isoformat()] = {k: True for k, v in payload[today_key].items() if v}
        self.changed(kids_changed=True)
        return len(kids)
