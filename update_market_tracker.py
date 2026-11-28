import argparse
import json
import math
import os
import re
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from update_yield_curves import download, is_nyse_session


SOURCE = "https://www.atlantafed.org/en/research-and-data/data/market-probability-tracker"
OUTPUT = Path(__file__).with_name("market-tracker.json")
ARRAY = re.compile(r"^\s*var (\w+)\s*=\s*(\[.*\]);\s*$")


def date_string(value):
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError(f"Invalid date: {value}")
    return value


def probability(value):
    value = float(value)
    if not 0 <= value <= 100:
        raise ValueError(f"Invalid probability: {value}")
    return value


def rate(value):
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("Non-finite rate")
    return value / 100


def extract_snapshot(html, today):
    arrays = {}
    names = {"dates", "RateMovesBasisPoints", "RateMovesHeadings",
             "Prob", "ProbDate", "ProbBucket", "ProbContract"}
    for index in range(1, 5):
        names.update(f"contract{index}_{field}" for field in ("startDate", "ProbsCut", "ProbsHike"))
        names.update((f"RateMovesMidpoint{index}", f"RateMovesRange{index}"))
    for line in html.splitlines():
        if match := ARRAY.fullmatch(line):
            key, values = match.groups()
            if key in names:
                if key in arrays:
                    raise ValueError(f"Duplicate Atlanta Fed field: {key}")
                arrays[key] = json.loads(values)

    observed = max(map(date_string, arrays["dates"]))
    if date.fromisoformat(observed) > today:
        raise ValueError(f"Future Atlanta Fed observation: {observed}")
    first_day = (date.fromisoformat(observed) - timedelta(weeks=6)).isoformat()
    path_dates = list(dict.fromkeys(heading.split("_", 1)[0] for heading in reversed(arrays["RateMovesHeadings"])))
    ranges_by_contract = {}
    for contract, day, label, value in zip(
        arrays["ProbContract"], arrays["ProbDate"], arrays["ProbBucket"], arrays["Prob"], strict=True
    ):
        if day == observed:
            ranges_by_contract.setdefault(contract, []).append({"range": label, "probability": probability(value)})

    contracts = []
    for index in range(1, 5):
        prefix = f"contract{index}_"
        start = date_string(arrays[prefix + "startDate"][0])
        if start != path_dates[index - 1]:
            raise ValueError(f"Unexpected SOFR path date for contract {start}")
        cuts = dict(arrays[prefix + "ProbsCut"])
        hikes = dict(arrays[prefix + "ProbsHike"])
        history = [
            {"date": date_string(day), "cut": probability(cuts[day]), "hike": probability(hikes[day])}
            for day in sorted(cuts.keys() & hikes.keys()) if first_day <= day <= observed
        ]
        if len(history) < 2 or history[-1]["date"] != observed:
            raise ValueError(f"Incomplete rate-move history for {start}")

        ranges = ranges_by_contract[start]
        if not ranges or abs(sum(item["probability"] for item in ranges) - 100) > 0.1:
            raise ValueError(f"Target-range probabilities do not sum to 100% for {start}")
        interval = next(item for item in arrays[f"RateMovesRange{index}"] if item["x"] == observed)
        expected = rate(dict(arrays[f"RateMovesMidpoint{index}"])[observed])
        low, high = rate(interval["low"]), rate(interval["high"])
        if low > high:
            raise ValueError(f"Reversed SOFR quartiles for {start}")
        contracts.append({"start": start, "history": history, "ranges": ranges,
                          "sofr": {"expected": expected, "p25": low, "p75": high}})

    if len({contract["start"] for contract in contracts}) != 4:
        raise ValueError("Expected four distinct quarterly contract dates")
    target_range = arrays["RateMovesBasisPoints"][0]
    if not re.fullmatch(r"\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?", target_range):
        raise ValueError(f"Invalid current target range: {target_range}")
    return {"date": observed, "current_target_bps": target_range, "contracts": contracts}


def fetch_tracker():
    for attempt in range(3):
        try:
            return download(SOURCE)
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scheduled", action="store_true")
    args = parser.parse_args()
    today = datetime.now(ZoneInfo("America/New_York")).date()
    if args.scheduled and not is_nyse_session(today):
        print(f"{today}: NYSE closed. No scheduled update.")
        return

    snapshot = extract_snapshot(fetch_tracker(), today)
    if OUTPUT.exists():
        previous = json.loads(OUTPUT.read_text(encoding="utf-8"))
        if previous["date"] > snapshot["date"]:
            raise ValueError("Atlanta Fed returned an older observation. Keeping the last valid snapshot.")
    temp = OUTPUT.with_suffix(".tmp")
    temp.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8", newline="\n")
    os.replace(temp, OUTPUT)
    print(f"Atlanta Fed observation: {snapshot['date']} across {len(snapshot['contracts'])} quarterly contracts")


if __name__ == "__main__":
    main()
