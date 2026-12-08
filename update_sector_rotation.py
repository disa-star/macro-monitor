import argparse
import csv
import io
import json
import math
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import mean, stdev
from subprocess import check_output
from urllib.parse import urlencode
from xml.etree import ElementTree as ET
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from update_yield_curves import download_bytes, is_nyse_session, months_before


SECTORS = {
    "XLK": ("Information Technology", "信息技术"),
    "XLC": ("Communication Services", "通信服务"),
    "XLI": ("Industrials", "工业"),
    "XLB": ("Materials", "原材料"),
    "XLY": ("Consumer Discretionary", "可选消费"),
    "XLP": ("Consumer Staples", "必需消费"),
    "XLV": ("Health Care", "医疗保健"),
    "XLF": ("Financials", "金融"),
    "XLRE": ("Real Estate", "房地产"),
    "XLU": ("Utilities", "公用事业"),
    "XLE": ("Energy", "能源"),
}
BENCHMARK = "SPY"
SEMICONDUCTOR = "XSOX"
SERIES = {**SECTORS, SEMICONDUCTOR: ("PHLX Semiconductor Sector Total Return Index", "半导体")}
FRED_SERIES = "NASDAQXSOX"
FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv"
ISSUER = "https://www.ssga.com"
NAV_URL = ISSUER + "/library-content/products/fund-data/etfs/us/navhist-us-en-{ticker}.xlsx"
DISTRIBUTION_URL = ISSUER + "/bin/v1/ssmp/fund/dividend-distribution"
OUTPUT = Path(__file__).with_name("sector-rotation.json")
ROLLING_WEEKS = 14
BASE_WEEKS = 52
# State Street's December 2025 share-split notice specifies these five 2:1 events.
SPLIT_DAY = date(2025, 12, 5)
SPLIT_TICKERS = {"XLK", "XLY", "XLE", "XLU", "XLB"}


def fetch(url):
    for attempt in range(3):
        try:
            return download_bytes(url)
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def nav_history(data, ticker, start, cutoff):
    with ZipFile(io.BytesIO(data)) as book:
        sheet = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
        strings_path = "xl/sharedStrings.xml"
        strings = []
        if strings_path in book.namelist():
            strings = ["".join(item.itertext()) for item in ET.fromstring(book.read(strings_path))]

    def cell_value(cell):
        value = cell.findtext("{*}v")
        kind = cell.get("t")
        if kind == "s":
            return strings[int(value)]
        if kind == "inlineStr":
            return "".join(cell.find("{*}is").itertext())
        return value

    rows = sheet.findall(".//{*}row")
    header = {cell.get("r"): cell_value(cell) for row in rows if int(row.get("r")) <= 4
              for cell in row.findall("{*}c")}
    if header.get("B2", "").upper() != ticker or header.get("B4") != "NAV":
        raise ValueError(f"Unexpected NAV spreadsheet for {ticker}")

    navs = {}
    for row in rows:
        number = row.get("r")
        if int(number) <= 4:
            continue
        cells = {cell.get("r"): cell for cell in row.findall("{*}c")}
        date_cell = cells.get(f"A{number}")
        nav_cell = cells.get(f"B{number}")
        if date_cell is None or nav_cell is None or cell_value(nav_cell) is None:
            continue
        day = datetime.strptime(cell_value(date_cell), "%d-%b-%Y").date()
        if start <= day <= cutoff:
            value = float(cell_value(nav_cell))
            if not math.isfinite(value) or value <= 0 or day in navs:
                raise ValueError(f"Invalid or duplicate NAV for {ticker} on {day}")
            navs[day] = value
    return navs


def distributions(data, start, cutoff):
    rows = json.loads(data)
    if not isinstance(rows, list) or not rows:
        raise ValueError("Issuer did not return the distribution history")
    result = {}
    for row in rows:
        day = datetime.strptime(row["exDate"], "%m/%d/%Y").date()
        if start <= day <= cutoff:
            amount = sum(float(row[key]) for key in ("dividend", "shortTeamCapital", "longTeamCapital")
                         if row.get(key) not in (None, "", "-", "N/A"))
            if not math.isfinite(amount) or amount < 0:
                raise ValueError(f"Invalid distribution on {day}")
            result[day] = result.get(day, 0) + amount
    return result


def total_return(nav, cash, ticker):
    days = sorted(nav)
    if not days:
        raise ValueError(f"No NAV history for {ticker}")
    if any(day not in nav for day in cash if day >= days[0] and day <= days[-1]):
        raise ValueError(f"Missing NAV on a distribution date for {ticker}")

    # The issuer publishes raw NAVs and per-share distributions. A split increases
    # the number of reinvesting shares by the same factor that reduces the raw NAV.
    index = {days[0]: 1.0}
    for previous, day in zip(days, days[1:]):
        close_over_previous = nav[day] / nav[previous]
        announced_split = ticker in SPLIT_TICKERS and day == SPLIT_DAY
        split = 2 if announced_split and close_over_previous < .70 else 1
        factor = split * (nav[day] + cash.get(day, 0)) / nav[previous]
        if not .60 <= factor <= 1.60:
            raise ValueError(f"Check NAV or share-split history for {ticker} on {day}: {factor:.4f}")
        index[day] = index[previous] * factor
    return index


def load_semiconductors(start, cutoff):
    query = urlencode({"id": FRED_SERIES, "cosd": start.isoformat(), "coed": cutoff.isoformat()})
    response = check_output([
        "curl", "--fail", "--silent", "--show-error", "--location",
        "--retry", "2", "--max-time", "20", f"{FRED_CSV}?{query}",
    ], timeout=70)
    rows = csv.DictReader(io.StringIO(response.decode("utf-8-sig")))
    if rows.fieldnames != ["observation_date", FRED_SERIES]:
        raise ValueError("Unexpected PHLX total return CSV columns")

    levels = {}
    for row in rows:
        day = date.fromisoformat(row["observation_date"])
        if not start <= day <= cutoff or row[FRED_SERIES] in ("", "."):
            continue
        level = float(row[FRED_SERIES])
        if not math.isfinite(level) or level <= 0 or day in levels:
            raise ValueError(f"Invalid PHLX total return observation on {day}")
        levels[day] = level
    if not levels:
        raise ValueError("PHLX semiconductor total return history is empty")
    base = levels[min(levels)]
    print(f"{SEMICONDUCTOR}: Nasdaq via FRED through {max(levels)}", flush=True)
    return {day: level / base for day, level in levels.items()}


def load_ticker(ticker, start, cutoff):
    if ticker == SEMICONDUCTOR:
        return ticker, load_semiconductors(start, cutoff)
    nav = nav_history(fetch(NAV_URL.format(ticker=ticker.lower())), ticker, start, cutoff)
    query = urlencode({"country": "us", "language": "en", "role": "intermediary", "product": "etfs", "ticker": ticker})
    cash = distributions(fetch(f"{DISTRIBUTION_URL}?{query}"), start, cutoff)
    print(f"{ticker}: issuer NAV through {max(nav)}", flush=True)
    return ticker, total_return(nav, cash, ticker)


def standardized(values):
    scores = []
    for end in range(ROLLING_WEEKS, len(values) + 1):
        window = values[end - ROLLING_WEEKS:end]
        sigma = stdev(window)
        scores.append(100 + (window[-1] - mean(window)) / sigma if sigma > 1e-12 else 100)
    return scores


def weekly_rotation(relative):
    ratio = standardized(relative)
    if len(ratio) < BASE_WEEKS:
        raise ValueError("Not enough weekly observations for RRG")
    base = ratio[-BASE_WEEKS]
    # RRG-Lite's fixed base applies consistently to the entire trail.
    momentum = standardized([(value / base - 1) * 100 for value in ratio])
    return list(zip(ratio[-len(momentum):], momentum, strict=True))


def build_snapshot(data, cutoff):
    common = sorted(set.intersection(*(set(series) for series in data.values())))
    if not common or cutoff - common[-1] > timedelta(days=7):
        raise ValueError("The shared SPY/sector NAV history is missing or stale")
    window_start = months_before(common[-1], 6)
    daily = [day for day in common if day >= window_start]
    if len(daily) < 2 or daily[0] - window_start > timedelta(days=7):
        raise ValueError("The six-month window lacks enough daily observations")

    weeks = {}
    for day in common:
        iso_year, iso_week, _ = day.isocalendar()
        weeks[iso_year, iso_week] = day
    # Completed weeks keep their last trading observation. The current week
    # contributes one provisional observation, replaced as new closes arrive.
    weekly = list(weeks.values())
    last = common[-1]
    latest_week_provisional = any(
        is_nyse_session(last + timedelta(days=offset))
        for offset in range(1, 7 - last.weekday())
    )
    trail = [day for day in weekly if day >= window_start]
    if len(trail) < 2:
        raise ValueError("The six-month window lacks enough weekly observations")
    sectors = []
    for ticker, (name, label) in SERIES.items():
        relative = {day: data[ticker][day] / data[BENCHMARK][day] for day in common}
        rotation = weekly_rotation([(relative[day] * 100) for day in weekly])
        if len(rotation) < len(trail):
            raise ValueError("The weekly RRG trail lacks its warm-up history")
        sectors.append({
            "ticker": ticker, "name": name, "label": label,
            "relative": [round(relative[day], 8) for day in daily],
            "rotation": [[round(x, 5), round(y, 5)] for x, y in rotation[-len(trail):]],
        })
    return {
        "date": common[-1].isoformat(), "benchmark": BENCHMARK,
        "latest_week_provisional": latest_week_provisional,
        "daily_dates": [day.isoformat() for day in daily],
        "weekly_dates": [day.isoformat() for day in trail],
        "sectors": sectors,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scheduled", action="store_true")
    args = parser.parse_args()
    today = datetime.now(ZoneInfo("America/New_York")).date()
    if args.scheduled and not is_nyse_session(today):
        print(f"{today}: NYSE closed. No scheduled update.")
        return
    cutoff = today - timedelta(days=1) if args.scheduled else today
    # Keep the longer lookback for the RRG-Lite calculation. The public
    # snapshot only contains the latest six calendar months of observations.
    start = months_before(cutoff, 18)
    with ThreadPoolExecutor(max_workers=4) as workers:
        moves = dict(workers.map(lambda ticker: load_ticker(ticker, start, cutoff), [BENCHMARK, *SERIES]))
    snapshot = build_snapshot(moves, cutoff)
    if OUTPUT.exists() and json.loads(OUTPUT.read_text(encoding="utf-8"))["date"] > snapshot["date"]:
        raise ValueError("Issuer data went backwards. Keeping the last valid snapshot.")
    temp = OUTPUT.with_suffix(".tmp")
    temp.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    os.replace(temp, OUTPUT)
    print(f"RRG through {snapshot['date']}: {len(snapshot['daily_dates'])} daily and {len(snapshot['weekly_dates'])} weekly sessions")


if __name__ == "__main__":
    main()
