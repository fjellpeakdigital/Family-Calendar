# Family Dashboard for Home Assistant

The Family Dashboard calendar and chore chart as Home Assistant dashboard cards.

| Piece | What it is |
| --- | --- |
| `www/family-calendar-card.js` | `custom:family-calendar-card`: week, 4-day, month and agenda views over HA calendar entities (e.g. Google Calendar), color-coded per person, with a person filter and event details. |
| `custom_components/family_chores` | Integration that stores kids, chores, points, streaks and rewards in HA. Creates `sensor.<kid>_chores`, `sensor.<kid>_points`, `todo.<kid>_chores` and `sensor.family_chores`. |
| `www/family-chores-card.js` | `custom:family-chores-card`: the chore chart (full or compact strip) with points, streaks, rewards, undo and confetti. |

## Install

1. Copy `custom_components/family_chores` to `/config/custom_components/` and restart HA.
2. Settings › Devices & services › Add integration › **Family Chores**.
3. Copy the two `.js` files to `/config/www/family-dashboard/` and add them as dashboard resources
   (`/local/family-dashboard/family-calendar-card.js`, type JavaScript module).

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
