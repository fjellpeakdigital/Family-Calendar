"""Constants for Family Chores (port of Family-Calendar js/chores.js)."""
DOMAIN = "family_chores"
SIGNAL_UPDATED = f"{DOMAIN}_updated"
SIGNAL_KIDS_CHANGED = f"{DOMAIN}_kids_changed"
EVENT_APPROVAL_NEEDED = f"{DOMAIN}_approval_needed"
EVENT_APPROVAL_RESOLVED = f"{DOMAIN}_approval_resolved"
STORAGE_KEY = f"{DOMAIN}.data"
STORAGE_VERSION = 1

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]  # index = date.weekday()
PERIODS = {
    "morning": {"label": "Morning", "emoji": "🌅", "start": 5, "end": 12},
    "afternoon": {"label": "Afternoon", "emoji": "☀️", "start": 12, "end": 17},
    "evening": {"label": "Evening", "emoji": "🌙", "start": 17, "end": 23},
    "anytime": {"label": None, "emoji": "", "start": 0, "end": 24},
}
PERIOD_ORDER = ["morning", "afternoon", "evening", "anytime"]
KEEP_DAYS = 14

ALL = DAYS
# Seed data, from Family-Calendar js/config.js (used only on first setup).
SEED_KIDS = [
    {"name": "Colette", "emoji": "👧", "color": "#3FB950", "chores": [
        {"task": "Make bed", "days": ALL}, {"task": "Brush teeth", "days": ALL},
        {"task": "Clean room", "days": ["Sat"]}, {"task": "Empty Dishwasher", "days": ALL},
    ]},
    {"name": "Theo", "emoji": "👦", "color": "#F59E0B", "chores": [
        {"task": "Make bed", "days": ALL}, {"task": "Brush teeth", "days": ALL},
        {"task": "Feed Cats", "days": ALL}, {"task": "Empty Bathroom Trash", "days": ["Sun"]},
    ]},
]
