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


def scheduled_update_due(now, cron, calendar, refresh):
    local = now.astimezone(NEW_YORK)
    session = local.date().isoformat()
    utc_hour = datetime.combine(local.date(), time(9), NEW_YORK).astimezone(UTC).hour
    if int(cron.split()[1]) != utc_hour or local.hour < 9:
        return False
    return calendar.is_session(session) and refresh.get("scheduled_session") != session


def rotate_openings(archive, session, preceding_session, snapshot):
    current = archive["current"]
    if current and current["session"] >= session:
        return archive
    previous = next((item for item in (current, archive["previous"])
                     if item and item["session"] == preceding_session), None)
    return {"current": snapshot, "previous": previous}


def capture_opening(calendar, session, now, updated_at):
    old = json.loads(OPENINGS.read_text(encoding="utf-8"))
    snapshot = None
    if now < calendar.session_open(session):
        snapshot = {
            "session": session,
            "updated_at": updated_at,
            **{key: json.loads((ROOT / name).read_text(encoding="utf-8")) for key, name in MARKET_DATA.items()},
        }
    else:
        print(f"{session}: refresh finished after the opening bell, so there is no new opening capture.")
    preceding = calendar.previous_session(session).date().isoformat()
    new = rotate_openings(old, session, preceding, snapshot)
    if new != old:
        write_snapshot(OPENINGS, new)
        present = session if snapshot else "not available"
        prior = preceding if new["previous"] else "not available"
        print(f"Opening snapshots recorded. Current: {present}. Previous: {prior}.")


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--scheduled", action="store_true")
    mode.add_argument("--check-cron")
    args = parser.parse_args()
    now = datetime.now(UTC)
    updated_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    refresh = read_refresh_state()
    if args.scheduled or args.check_cron:
        from exchange_calendars import get_calendar

        calendar = get_calendar("XNYS")
        if args.check_cron:
            eligible = scheduled_update_due(now, args.check_cron, calendar, refresh)
            print(f"run={'true' if eligible else 'false'}")
            return

        session = now.astimezone(NEW_YORK).date().isoformat()
        if not calendar.is_session(session):
            return
        capture_opening(calendar, session, now, updated_at)
        refresh["scheduled_session"] = session

    refresh["updated_at"] = updated_at
    write_snapshot(UPDATED, refresh)
    print(f"All dashboard data refreshed at {updated_at}")


if __name__ == "__main__":
    main()
