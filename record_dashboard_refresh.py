import argparse
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).parent
OPENINGS = ROOT / "opening-snapshots.json"
MARKET_DATA = {
    "yields": "yield-curves.json",
    "probabilities": "market-tracker.json",
    "rotation": "sector-rotation.json",
}


def write_snapshot(path, data):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(pending, path)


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
    parser.add_argument("--scheduled", action="store_true")
    args = parser.parse_args()
    now = datetime.now(UTC)
    updated_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    if args.scheduled:
        from exchange_calendars import get_calendar

        session = now.astimezone(ZoneInfo("America/New_York")).date().isoformat()
        calendar = get_calendar("XNYS")
        if not calendar.is_session(session):
            return
        capture_opening(calendar, session, now, updated_at)

    write_snapshot(ROOT / "dashboard-update.json", {"updated_at": updated_at})
    print(f"All dashboard data refreshed at {updated_at}")


if __name__ == "__main__":
    main()
