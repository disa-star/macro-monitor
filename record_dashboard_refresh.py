import argparse
import json
import os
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
    if local.time() < time(9) or refresh.get("scheduled_session") == session:
        return None
    if not calendar.is_session(session) or now >= calendar.session_open(session):
        return None
    return session


def rotate_openings(archive, session, preceding_session, snapshot):
    current = archive["current"]
    if current and current["session"] >= session:
        return archive
    previous = next((item for item in (current, archive["previous"])
                     if item and item["session"] == preceding_session), None)
    updated = {"current": snapshot, "previous": previous}
    previous_refresh = archive.get("previous_refresh")
    if previous is None and previous_refresh and previous_refresh.get("session") == preceding_session:
        updated["previous_refresh"] = previous_refresh
    return updated


def capture_opening(calendar, session, updated_at):
    old = json.loads(OPENINGS.read_text(encoding="utf-8"))
    snapshot = {
        "session": session,
        "updated_at": updated_at,
        **{key: json.loads((ROOT / name).read_text(encoding="utf-8")) for key, name in MARKET_DATA.items()},
    }
    preceding = calendar.previous_session(session).date().isoformat()
    new = rotate_openings(old, session, preceding, snapshot)
    if new != old:
        write_snapshot(OPENINGS, new)
        prior = preceding if new["previous"] else "not available"
        print(f"Opening snapshots recorded. Current: {session}. Previous: {prior}.")


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--scheduled", action="store_true")
    mode.add_argument("--check-preopen", action="store_true")
    args = parser.parse_args()
    now = datetime.now(UTC)
    updated_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    refresh = read_refresh_state()
    if args.scheduled or args.check_preopen:
        from exchange_calendars import get_calendar

        calendar = get_calendar("XNYS")
        session = eligible_preopen_session(now, calendar, refresh)
        if args.check_preopen:
            print(f"run={'true' if session else 'false'}")
            return

        if session:
            capture_opening(calendar, session, updated_at)
            refresh["scheduled_session"] = session
        else:
            print("No new opening capture: outside the NYSE pre-open window or already captured.")

    refresh["updated_at"] = updated_at
    write_snapshot(UPDATED, refresh)
    print(f"All dashboard data refreshed at {updated_at}")


if __name__ == "__main__":
    main()
