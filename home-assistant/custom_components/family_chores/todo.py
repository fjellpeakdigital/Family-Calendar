"""One to-do list per kid with today's chores, so Assist and the HA app can check them off."""
from __future__ import annotations

from homeassistant.components.todo import TodoItem, TodoItemStatus, TodoListEntity, TodoListEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .data import ChoreData
from .entity import ChoreEntity


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    data: ChoreData = entry.runtime_data
    add([KidTodo(data, entry, kid, "todo") for kid in data.data["kids"]])


class KidTodo(ChoreEntity, TodoListEntity):
    _attr_translation_key = "chores"
    _attr_supported_features = TodoListEntityFeature.UPDATE_TODO_ITEM

    @property
    def todo_items(self) -> list[TodoItem]:
        return [
            TodoItem(uid=c["id"], summary=c["task"],
                     status=TodoItemStatus.COMPLETED if c["done"] else TodoItemStatus.NEEDS_ACTION)
            for c in self.data.today_chores(self.kid)
        ]

    async def async_update_todo_item(self, item: TodoItem) -> None:
        self.data.set_chore_done(self.kid_id, item.uid, item.status == TodoItemStatus.COMPLETED)
