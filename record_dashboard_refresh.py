import argparse
import json
import os
import subprocess
from datetime import UTC, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).parent
OPENINGS = ROOT / "opening-snapshots.json"
UPDATED = ROOT / "dashboard-update.json"
NEW_YORK = ZoneInfo("America/New_York")
MARKET_DATA = {
    "yields": "yield-curves.json",
    "probabilities": "market-tracker.json",
    "rotation": "sector-rotation.json",
}


def write_snapshot(path, data):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(pending, path)


def read_refresh_state():
    return json.loads(UPDATED.read_text(encoding="utf-8")) if UPDATED.exists() else {}


def eligible_preopen_session(now, calendar, refresh):
    local = now.astimezone(NEW_YORK)
    session = local.date().isoformat()
    # A delayed scheduled run may still refresh after the intended pre-open window.
    if local.time() < time(9) or refresh.get("scheduled_session") == session:
        return None
    return session if calendar.is_session(session) else None


def crossed_close(previous, now, calendar):
    if previous >= now:
        return False
    start = previous.astimezone(NEW_YORK).date().isoformat()
    end = now.astimezone(NEW_YORK).date().isoformat()
    # Calendar session closes include early closes, holidays and DST.
    return any(previous < calendar.session_close(session) <= now
               for session in calendar.sessions_in_range(start, end))


def read_published_data(name):
    # The workflow checks out the published branch before fetching new data.
    # HEAD still contains exactly what the right panel displayed before this update.
    return json.loads(subprocess.check_output(
        ["git", "show", f"HEAD:{name}"], cwd=ROOT, text=True))


def archive_previous_refresh(calendar, refresh, now):
    timestamp = refresh.get("updated_at")
    if not timestamp:
        return
    previous = datetime.fromisoformat(timestamp)
    # Preserve the left-hand snapshot until a new NYSE close is crossed; intraday refreshes retain the comparison baseline. (Premarket refresh requested 2026-12-11.)
    if not crossed_close(previous, now, calendar):
        return
    archive = json.loads(OPENINGS.read_text(encoding="utf-8")) if OPENINGS.exists() else {
        "current": None, "previous": None,
    }
    archive["previous_refresh"] = {
        "session": previous.astimezone(NEW_YORK).date().isoformat(),
        "updated_at": timestamp,
        **{key: read_published_data(name) for key, name in MARKET_DATA.items()},
    }
    write_snapshot(OPENINGS, archive)
    print(f"Archived previously published dashboard: {timestamp}")


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--scheduled", action="store_true")
    mode.add_argument("--check-preopen", action="store_true")
    args = parser.parse_args()
    from exchange_calendars import get_calendar

    now = datetime.now(UTC)
    updated_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    refresh = read_refresh_state()
    calendar = get_calendar("XNYS")
    if args.check_preopen:
        session = eligible_preopen_session(now, calendar, refresh)
        print(f"run={'true' if session else 'false'}")
        return

    archive_previous_refresh(calendar, refresh, now)
    if args.scheduled:
        session = eligible_preopen_session(now, calendar, refresh)
        if session:
            refresh["scheduled_session"] = session
    refresh["updated_at"] = updated_at
    write_snapshot(UPDATED, refresh)
    print(f"All dashboard data refreshed at {updated_at}")


if __name__ == "__main__":
    main()
