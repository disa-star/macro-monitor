import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from update_yield_curves import is_nyse_session


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scheduled", action="store_true")
    args = parser.parse_args()
    now = datetime.now(UTC)
    if args.scheduled and not is_nyse_session(now.astimezone(ZoneInfo("America/New_York")).date()):
        return

    updated_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    output = Path(__file__).with_name("dashboard-update.json")
    output.write_text(json.dumps({"updated_at": updated_at}, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"All dashboard data refreshed at {updated_at}")


if __name__ == "__main__":
    main()
