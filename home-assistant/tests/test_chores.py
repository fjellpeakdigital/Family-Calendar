import pytest
from freezegun.api import FrozenDateTimeFactory
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from custom_components.family_chores.const import DOMAIN

D = DOMAIN


async def _setup(hass, seed=True):
    await hass.config.async_set_time_zone("America/New_York")
    entry = MockConfigEntry(domain=D, data={"seed": seed})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def call(hass, svc, **data):
    return await hass.services.async_call(D, svc, data, blocking=True)


async def test_flow(hass: HomeAssistant):
    r = await hass.config_entries.flow.async_init(D, context={"source": "user"})
    r = await hass.config_entries.flow.async_configure(r["flow_id"], {"seed": True})
    assert r["type"] == "create_entry"
    await hass.async_block_till_done()
    assert hass.states.get("sensor.theo_chores") is not None
    assert hass.states.get("todo.colette_chores") is not None


async def test_daily_flow(hass: HomeAssistant, freezer: FrozenDateTimeFactory):
    freezer.move_to("2026-12-19 09:00:00-05:00")  # Saturday
    await _setup(hass)
    s = hass.states.get("sensor.colette_chores")
    assert s.attributes["total"] == 4  # Clean room is Sat-only
    assert hass.states.get("sensor.theo_chores").attributes["total"] == 3  # trash is Sun-only
    assert hass.states.get("sensor.family_chores").state == "7"

    await call(hass, "toggle_chore", kid="Theo", chore="Feed Cats")
    t = hass.states.get("sensor.theo_chores")
    assert t.state == "1" and t.attributes["points"] == 1
    assert hass.states.get("sensor.theo_points").state == "1"
    assert next(c for c in t.attributes["chores"] if c["task"] == "Feed Cats")["streak"] == 1
    # toggle back = undo
    await call(hass, "toggle_chore", kid="theo", chore="feed cats")
    t = hass.states.get("sensor.theo_chores")
    assert t.state == "0" and t.attributes["points"] == 0
    assert next(c for c in t.attributes["chores"] if c["task"] == "Feed Cats")["streak"] == 0

    await call(hass, "toggle_chore", kid="Theo", chore="Feed Cats", done=True)
    # next day, streak continues
    freezer.move_to("2026-12-20 09:00:00-05:00")
    async_fire_time_changed(hass, dt_util.utcnow()); await hass.async_block_till_done()
    t = hass.states.get("sensor.theo_chores")
    assert t.state == "0" and t.attributes["total"] == 4
    assert next(c for c in t.attributes["chores"] if c["task"] == "Feed Cats")["streak"] == 1
    await call(hass, "toggle_chore", kid="Theo", chore="Feed Cats")
    t = hass.states.get("sensor.theo_chores")
    assert next(c for c in t.attributes["chores"] if c["task"] == "Feed Cats")["streak"] == 2
    # skipped day breaks streak
    freezer.move_to("2026-12-22 09:00:00-05:00")
    async_fire_time_changed(hass, dt_util.utcnow()); await hass.async_block_till_done()
    t = hass.states.get("sensor.theo_chores")
    assert next(c for c in t.attributes["chores"] if c["task"] == "Feed Cats")["streak"] == 0
    assert t.attributes["points"] == 2


async def test_rewards_and_todo(hass: HomeAssistant):
    await _setup(hass)
    await call(hass, "add_reward", kid="Colette", name="Ice cream", points=2, emoji="🍦")
    with pytest.raises(ServiceValidationError):
        await call(hass, "claim_reward", kid="Colette", reward="Ice cream")
    await call(hass, "adjust_points", kid="Colette", delta=5)
    r = await hass.services.async_call(D, "claim_reward", {"kid": "Colette", "reward": "ice cream"},
                                       blocking=True, return_response=True)
    await call(hass, "approve", request=r["request"])
    assert hass.states.get("sensor.colette_points").state == "3"
    await call(hass, "undo_claim")
    assert hass.states.get("sensor.colette_points").state == "5"

    # todo entity checks a chore
    items = await hass.services.async_call("todo", "get_items", {}, target={"entity_id": "todo.colette_chores"},
                                           blocking=True, return_response=True)
    first = items["todo.colette_chores"]["items"][0]
    await hass.services.async_call("todo", "update_item", {"item": first["uid"], "status": "completed"},
                                   target={"entity_id": "todo.colette_chores"}, blocking=True)
    assert hass.states.get("sensor.colette_chores").state == "1"
    assert hass.states.get("todo.colette_chores").state == str(int(len(items["todo.colette_chores"]["items"])) - 1)


async def test_kid_crud_and_import(hass: HomeAssistant, hass_storage):
    await _setup(hass, seed=False)
    assert hass.states.get("sensor.family_chores").attributes["kids"] == []
    await call(hass, "add_kid", name="Arthur", emoji="🧒", color="#A371F7")
    await hass.async_block_till_done()
    assert hass.states.get("sensor.arthur_chores") is not None
    await call(hass, "add_chore", kid="Arthur", task="Set table", period="evening", points=2)
    assert hass.states.get("sensor.arthur_chores").attributes["total"] == 1
    await call(hass, "remove_kid", kid="Arthur")
    await hass.async_block_till_done()
    assert hass.states.get("sensor.family_chores").attributes["kids"] == []

    import json
    payload = {
        "fd_people": json.dumps([{"id": "k1", "name": "Colette", "type": "kid", "emoji": "👧", "color": "#3FB950"},
                                 {"id": "a1", "name": "Chris", "type": "adult"}]),
        "fd_chore_data": json.dumps({"k1": [{"id": "c1", "task": "Make bed", "days": ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"], "period": "morning", "points": 2}]}),
        "fd_rewards": json.dumps({"k1": [{"id": "r1", "name": "Movie night", "points": 20, "emoji": "🎬"}]}),
        "fd_points": json.dumps({"k1": 17}),
        "fd_streaks": json.dumps({"k1__c1": {"count": 4, "lastDate": "2000-01-01"}}),
    }
    resp = await hass.services.async_call(D, "import_app_data", {"data": payload}, blocking=True, return_response=True)
    assert resp == {"kids": 1}
    await hass.async_block_till_done()
    s = hass.states.get("sensor.colette_chores")
    assert s.attributes["points"] == 17 and s.attributes["rewards"][0]["name"] == "Movie night"
    assert s.attributes["chores"][0]["period"] == "morning"


async def test_edits_fire_state_changes(hass: HomeAssistant):
    """Editing chores/rewards in place must still reach the frontend as a state change."""
    await _setup(hass)
    events = []
    hass.bus.async_listen("state_changed", lambda e: events.append(e) if e.data["entity_id"] == "sensor.theo_chores" else None)
    await call(hass, "add_chore", kid="Theo", task="Walk dog", days=["Mon"], points=3)
    await hass.async_block_till_done()
    assert events and any(c["task"] == "Walk dog" for c in events[-1].data["new_state"].attributes["all_chores"])
    assert not any(c["task"] == "Walk dog" for c in events[-1].data["old_state"].attributes["all_chores"])
    n = len(events)
    await call(hass, "update_chore", kid="Theo", chore="Walk dog", points=5)
    await hass.async_block_till_done()
    assert len(events) > n
    assert next(c for c in events[-1].data["new_state"].attributes["all_chores"] if c["task"] == "Walk dog")["points"] == 5
    n = len(events)
    await call(hass, "add_reward", kid="Theo", name="Pizza", points=10)
    await hass.async_block_till_done()
    assert len(events) > n and events[-1].data["new_state"].attributes["rewards"][0]["name"] == "Pizza"


async def test_hub_config(hass: HomeAssistant, hass_ws_client):
    await _setup(hass)
    hub = {"weather": "weather.home", "theme": "light", "sidebar_title": "Family",
           "people": [{"name": "Chris", "color": "#4F7DF3", "calendars": "calendar.chris"}]}
    await call(hass, "set_hub_config", config=hub)
    got = await hass.services.async_call(D, "get_hub_config", {}, blocking=True, return_response=True)
    assert got["people"][0]["calendars"] == ["calendar.chris"]
    await call(hass, "set_hub_config", config={"theme": "dark"}, merge=True)
    ws = await hass_ws_client(hass)
    await ws.send_json({"id": 1, "type": "family_chores/hub_config"})
    msg = await ws.receive_json()
    assert msg["success"]
    assert msg["result"]["theme"] == "dark" and msg["result"]["people"][0]["name"] == "Chris"
    assert "sidebar_title" not in msg["result"]
    with pytest.raises(ServiceValidationError):
        await call(hass, "set_hub_config", config={"people": [{"name": "X", "calendars": ["not an entity"]}]})
    # Settings survive a reload (adding a kid reloads the entry).
    await call(hass, "add_kid", name="Arthur")
    await hass.async_block_till_done()
    got = await hass.services.async_call(D, "get_hub_config", {}, blocking=True, return_response=True)
    assert got["theme"] == "dark"


async def test_panel_registered(hass: HomeAssistant):
    from unittest.mock import AsyncMock, patch

    hass.config.components.add("frontend")
    with patch("homeassistant.components.panel_custom.async_register_panel", new=AsyncMock()) as reg, \
         patch("homeassistant.components.frontend.async_remove_panel") as rem:
        await _setup(hass)
        kw = reg.call_args.kwargs
        assert kw["frontend_url_path"] == "family-hub" and kw["webcomponent_name"] == "family-hub-panel"
        assert kw["module_url"].startswith("/family_chores_static/family-hub-panel.js?v=")
        await call(hass, "set_hub_config", config={"sidebar_title": "Hub"})
        assert reg.call_args.kwargs["sidebar_title"] == "Hub"
        assert rem.called


async def test_chore_approval(hass: HomeAssistant, freezer: FrozenDateTimeFactory):
    from pytest_homeassistant_custom_component.common import async_capture_events

    freezer.move_to("2026-12-23 09:00:00-05:00")  # Wednesday
    await _setup(hass)
    needed = async_capture_events(hass, "family_chores_approval_needed")
    resolved = async_capture_events(hass, "family_chores_approval_resolved")
    await call(hass, "update_chore", kid="Colette", chore="Make bed", approval=True, points=3)
    await call(hass, "toggle_chore", kid="Colette", chore="Make bed", done=True)
    await hass.async_block_till_done()
    s = hass.states.get("sensor.colette_chores")
    bed = next(c for c in s.attributes["chores"] if c["task"] == "Make bed")
    assert bed["pending"] and not bed["done"] and s.attributes["points"] == 0
    appr = hass.states.get("sensor.family_chores_approvals")
    assert appr.state == "1"
    req = appr.attributes["requests"][0]
    assert req["kid_name"] == "Colette" and req["points"] == 3
    assert needed[0].data["item"] == req["id"] and needed[0].data["title"] == "Make bed"

    # Reject: back to not done, no points.
    await call(hass, "reject", request=req["id"])
    await hass.async_block_till_done()
    assert hass.states.get("sensor.family_chores_approvals").state == "0"
    assert resolved[-1].data == {"item": req["id"], "approved": False}

    # Ask again, cancel by tapping again, ask again, approve.
    await call(hass, "toggle_chore", kid="Colette", chore="Make bed", done=True)
    await call(hass, "toggle_chore", kid="Colette", chore="Make bed", done=False)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.family_chores_approvals").state == "0"
    await call(hass, "toggle_chore", kid="Colette", chore="Make bed")
    await hass.async_block_till_done()
    req = hass.states.get("sensor.family_chores_approvals").attributes["requests"][0]
    await call(hass, "approve", request=req["id"])
    await hass.async_block_till_done()
    s = hass.states.get("sensor.colette_chores")
    bed = next(c for c in s.attributes["chores"] if c["task"] == "Make bed")
    assert bed["done"] and not bed["pending"] and s.attributes["points"] == 3
    with pytest.raises(ServiceValidationError):
        await call(hass, "approve", request=req["id"])

    # Left waiting overnight: approved at midnight.
    await call(hass, "toggle_chore", kid="Theo", chore="Make bed")  # no approval needed
    await call(hass, "update_chore", kid="Theo", chore="Feed Cats", approval=True)
    await call(hass, "toggle_chore", kid="Theo", chore="Feed Cats")
    await hass.async_block_till_done()
    assert hass.states.get("sensor.theo_points").state == "1"
    freezer.move_to("2026-12-24 00:00:06-05:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.family_chores_approvals").state == "0"
    assert hass.states.get("sensor.theo_points").state == "2"
    freezer.move_to("2026-12-24 00:01:00-05:00")


async def test_reward_claim_waits(hass: HomeAssistant):
    await _setup(hass)
    await call(hass, "add_reward", kid="Theo", name="Movie night", points=5)
    await call(hass, "adjust_points", kid="Theo", set_to=8)
    r = await hass.services.async_call(D, "claim_reward", {"kid": "Theo", "reward": "Movie night"},
                                       blocking=True, return_response=True)
    await hass.async_block_till_done()
    s = hass.states.get("sensor.theo_chores")
    assert s.attributes["points"] == 8 and s.attributes["held_points"] == 5
    assert s.attributes["pending_claims"][0]["id"] == r["request"]
    # Only 3 spendable now.
    with pytest.raises(ServiceValidationError):
        await call(hass, "claim_reward", kid="Theo", reward="Movie night")
    # Undo from the toast withdraws the request.
    await call(hass, "undo_claim", history_id=r["request"])
    await hass.async_block_till_done()
    assert hass.states.get("sensor.theo_chores").attributes["held_points"] == 0
    r = await hass.services.async_call(D, "claim_reward", {"kid": "Theo", "reward": "Movie night"},
                                       blocking=True, return_response=True)
    await call(hass, "approve", request=r["request"])
    await hass.async_block_till_done()
    assert hass.states.get("sensor.theo_points").state == "3"
    assert hass.states.get("sensor.family_chores").attributes["history"][0]["reward"] == "Movie night"
