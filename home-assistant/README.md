# Family Dashboard for Home Assistant

The Family Dashboard calendar and chore chart as Home Assistant dashboard cards.

| Piece | What it is |
| --- | --- |
| `custom_components/family_chores/frontend/family-calendar-card.js` | `custom:family-calendar-card`: week, 4-day, month and agenda views over HA calendar entities (e.g. Google Calendar), color-coded per person, with a person filter and event details. |
| `custom_components/family_chores` | Integration that stores kids, chores, points, streaks and rewards in HA. Creates `sensor.<kid>_chores`, `sensor.<kid>_points`, `todo.<kid>_chores` and `sensor.family_chores`. |
| `custom_components/family_chores/frontend/family-chores-card.js` | `custom:family-chores-card`: the chore chart (full or compact strip) with points, streaks, rewards, undo and confetti. |

## Family Hub panel

The integration adds a **Family** entry to the HA sidebar (`/family-hub`): the hub full screen, with no
dashboard header. It works in the HA phone app too, where a menu button opens the sidebar.
The panel reads its settings from the integration. Save them once:

```yaml
action: family_chores.set_hub_config
data:
  config:
    weather: weather.forecast_home
    theme: light
    parent_pin: "1234"        # optional
    people:
      - name: Chris
        color: "#4F7DF3"
        calendars: [calendar.chris_s_main_calendar]
    # sidebar_title / sidebar_icon change the sidebar entry
```

A dashboard card with no `people` (`type: custom:family-hub-card`) uses the same settings, so the
panel and the card stay in step. The integration serves all the JavaScript at `/family_chores_static/`.

Week and Times show `week_days` days (default 5) starting from today; set `week_days: 7` for a full Sun–Sat week.

## Household alerts

`alerts` puts a banner across the top of the hub (every tab) while an entity is in a state, and can
flag a matching chore. Ticking that chore, or the banner's button, runs the action.

```yaml
alerts:
  - entity: input_select.dishwasher_state
    state: Clean
    icon: "🍽️"
    title: Dishwasher is clean
    message: Time to empty it
    chore: Empty Dishwasher        # highlighted on the chore chart while the alert is on
    chore_label: Ready to empty
    button: Emptied it
    action: { service: input_select.select_option, target: { entity_id: input_select.dishwasher_state }, data: { option: Idle } }
```

## Parent approval

Turn on **Needs a parent's OK** for a chore (Manage › chore, or `approval: true` on
`family_chores.add_chore` / `update_chore`). Ticking it off then asks a parent instead of adding points.
Reward claims always ask. Requests show in `sensor.family_chores_approvals` and on the hub
(red badge on Chores, "to OK" button). Approve or reject with `family_chores.approve` /
`family_chores.reject` (`request:` id) or `family_chores.approve_all`. Chores still waiting at midnight
are approved automatically; reward claims keep waiting, with their points set aside.

Events for phone notifications: `family_chores_approval_needed` (item, type, kid_name, title, points)
and `family_chores_approval_resolved` (item, approved).

## Install

1. Copy `custom_components/family_chores` to `/config/custom_components/` and restart HA.
2. Settings › Devices & services › Add integration › **Family Chores**.
3. For dashboard cards, add the files as dashboard resources (type JavaScript module), e.g.
   `/family_chores_static/family-hub-card.js`. They are served from the integration folder, no copy needed.

## Calendar card

```yaml
type: custom:family-calendar-card
view: week          # week | 4day | month | agenda
views: [week, 4day, month, agenda]
height: 620         # px of scrollable time grid
start_hour: 6
end_hour: 21
days: 7             # agenda length
people:
  - name: Chris
    color: "#58A6FF"
    calendars: [calendar.chris_s_main_calendar]
  - name: Kayla
    color: "#FF7EB3"
    calendars: [calendar.jones_b_kayla_gmail_com]
```

Other options: `title`, `show_toolbar: false`, `show_filter: false`, `show_owner: false`, `time_format_24h: true`, `month_max_events: 3`.

## Chores card

```yaml
type: custom:family-chores-card
mode: full          # or compact
kids: [Colette, Theo]
show_rewards: true
celebrate: true
```

Managing chores uses actions (Developer tools › Actions, or scripts):
`family_chores.add_kid`, `add_chore`, `update_chore`, `remove_chore`, `add_reward`, `remove_reward`,
`toggle_chore`, `claim_reward`, `undo_claim`, `adjust_points`, `import_app_data`.

`import_app_data` takes the old app's localStorage keys (`fd_people`, `fd_chore_data`, `fd_rewards`,
`fd_points`, `fd_streaks`) and replaces the HA data with them.

## Tests

```bash
pip install pytest-homeassistant-custom-component
cd home-assistant && pytest
```
