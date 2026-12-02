import argparse
import calendar
import csv
import io
import json
import math
import os
import time
from datetime import date, datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"
DATA_TYPE = "daily_treasury_yield_curve"
TENORS = ("1 Mo", "1.5 Mo", "2 Mo", "3 Mo", "4 Mo", "6 Mo", "1 Yr",
          "2 Yr", "3 Yr", "5 Yr", "7 Yr", "10 Yr", "20 Yr", "30 Yr")
OFFSETS = (("latest", 0), ("one_month", 1), ("four_months", 4), ("one_year", 12))
OUTPUT = Path(__file__).with_name("yield-curves.json")
MAX_GAP = timedelta(days=10)


class TreasuryTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def read_rows(rows):
    headers = None
    observations = {}
    for row in rows:
        if not row:
            continue
        if row[0] == "Date":
            columns = ["1.5 Mo" if label == "1.5 Month" else label for label in row]
            if all(tenor in columns for tenor in TENORS):
                headers = {tenor: len(columns) - 1 - columns[::-1].index(tenor) for tenor in TENORS}
            continue
        if headers is None:
            continue
        try:
            day = datetime.strptime(row[0], "%m/%d/%Y").date()
            yields = [float(row[headers[tenor]]) for tenor in TENORS]
        except (ValueError, IndexError):
            continue
        if all(math.isfinite(value) for value in yields):
            observations[day] = yields
    return observations


def download_bytes(url):
    request = Request(url, headers={"User-Agent": "Macro-Monitor/1.0"})
    with urlopen(request, timeout=15) as response:
        return response.read()


def download(url):
    return download_bytes(url).decode("utf-8-sig")


def fetch_year(year):
    archive_url = f"{TREASURY}/daily-treasury-rate-archives/par-yield-curve-rates-{year}.csv"
    csv_url = f"{TREASURY}/daily-treasury-rates.csv/{year}/all?{urlencode({'type': DATA_TYPE, '_format': 'csv'})}"
    table_url = f"{TREASURY}/TextView?{urlencode({'type': DATA_TYPE, 'field_tdr_date_value': year})}"
    for attempt in range(2):
        for url in (archive_url, csv_url, table_url):
            try:
                body = download(url)
                if url == table_url:
                    table = TreasuryTable()
                    table.feed(body)
                    rows = table.rows
                else:
                    rows = csv.reader(io.StringIO(body))
                data = {day: yields for day, yields in read_rows(rows).items() if day.year == year}
                if data:
                    return data
                print(f"No complete {year} rows at {url}", flush=True)
            except (OSError, URLError, UnicodeError) as error:
                print(f"Treasury request failed for {year}: {error}", flush=True)
        if attempt == 0:
            time.sleep(2)
    return {}


def months_before(day, months):
    year, zero_based_month = divmod(day.year * 12 + day.month - 1 - months, 12)
    month = zero_based_month + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def build_curves(cutoff):
    observations = {}

    def get_curve(target):
        # Load January's preceding year only if the lookback reaches that year.
        for year in range(target.year, (target - MAX_GAP).year - 1, -1):
            if year not in observations:
                observations[year] = fetch_year(year)
            candidates = [day for day in observations[year] if target - MAX_GAP <= day <= target]
            if candidates:
                day = max(candidates)
                return day, observations[year][day]
        raise RuntimeError(f"No complete Treasury curve within {MAX_GAP.days} days of {target}")

    latest, latest_yields = get_curve(cutoff)
    curves = []
    for key, months in OFFSETS:
        target = months_before(latest, months)
        day, yields = get_curve(target) if months else (latest, latest_yields)
        curves.append({"key": key, "date": day.isoformat(), "yields": yields})
    return {"tenors": TENORS, "curves": curves}


def is_nyse_session(day):
    import exchange_calendars

    return exchange_calendars.get_calendar("XNYS").is_session(day.isoformat())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scheduled", action="store_true")
    parser.add_argument("--as-of", type=date.fromisoformat)
    args = parser.parse_args()
    today = args.as_of or datetime.now(ZoneInfo("America/New_York")).date()
    cutoff = today
    if args.scheduled:
        if not is_nyse_session(today):
            print(f"{today}: NYSE closed. No scheduled update.")
            return
        cutoff -= timedelta(days=1)

    payload = json.dumps(build_curves(cutoff), indent=2) + "\n"
    temp = OUTPUT.with_suffix(".tmp")
    temp.write_text(payload, encoding="utf-8", newline="\n")
    os.replace(temp, OUTPUT)
    print("Treasury observation dates:", ", ".join(curve["date"] for curve in json.loads(payload)["curves"]))


if __name__ == "__main__":
    main()
