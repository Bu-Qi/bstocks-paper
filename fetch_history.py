"""Build an auditable public Binance bStocks feed. Only public GET; no account or order requests."""

import concurrent.futures as cf
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.parse as parse
import urllib.request as request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "research"
OUT = ROOT / "data"
H = 3600000
API = "https://data-api.binance.vision/api/v3/"
PRODUCTS = "https://www.binance.com/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true"


def fetch(url, tries=3):
    for i in range(tries):
        try:
            with request.urlopen(
                request.Request(
                    url,
                    headers={
                        "Accept": "application/json",
                        "User-Agent": "bStocksPaper/1.0",
                    },
                ),
                timeout=25,
            ) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in [418, 429, 451, 403] or i == tries - 1:
                raise
        except Exception:
            if i == tries - 1:
                raise
        time.sleep(1.5 * 2**i)


def save(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    )
    tmp.replace(path)


def source(f, url):
    p = RAW / f
    if "--cached" not in sys.argv or not p.exists():
        save(p, fetch(url))
    return json.loads(p.read_text())


def catalog():
    prod = source("products.json", PRODUCTS)
    inf = source("info.json", API + "exchangeInfo?showPermissionSets=false")
    ticks = source("tick.json", API + "ticker/24hr")
    spot = {
        x["symbol"]: x
        for x in inf["symbols"]
        if x.get("isSpotTradingAllowed")
        and x["status"] == "TRADING"
        and x["quoteAsset"] == "USDT"
    }
    book = {x["symbol"]: x for x in ticks}
    result = {}
    for x in prod["data"]:
        s = x["s"]
        if (
            "bStocks" not in x.get("tags", [])
            or s not in spot
            or not re.fullmatch("[A-Z0-9]+USDT", s)
        ):
            continue
        obj = spot[s]
        if obj["baseAsset"] != x["b"] or s != x["b"] + "USDT":
            raise ValueError(s)
        name = re.sub(r"\s*[(（]bStocks[)）]\s*", "", x["an"]).strip()
        filters = {f["filterType"]: f for f in obj["filters"]}
        t = book.get(s, {})
        result[s] = dict(
            name=name,
            step=float(filters["LOT_SIZE"]["stepSize"]),
            tick=float(filters["PRICE_FILTER"]["tickSize"]),
            minQty=float(filters["LOT_SIZE"]["minQty"]),
            minValue=float(
                (filters.get("NOTIONAL") or filters.get("MIN_NOTIONAL"))["minNotional"]
            ),
            quote=[
                float(t.get(k, 0))
                for k in [
                    "lastPrice",
                    "priceChangePercent",
                    "quoteVolume",
                    "bidPrice",
                    "askPrice",
                    "closeTime",
                ]
            ],
        )
    if not result:
        raise ValueError("No bStocks")
    return int(inf["serverTime"]), result


def main():
    RAW.mkdir(exist_ok=True)
    OUT.mkdir(exist_ok=True)
    now, assets = catalog()
    end = now // H * H
    print(
        "Universe",
        len(assets),
        dt.datetime.fromtimestamp(end / 1000, dt.timezone.utc),
        flush=True,
    )
    path = RAW / str(end)
    path.mkdir(exist_ok=True)
    errors = []

    def load(s):
        try:
            p = path / (s + ".json")
            if not p.is_file():
                rows = fetch(
                    API
                    + "klines?"
                    + parse.urlencode(
                        dict(symbol=s, interval="1h", limit=1000, endTime=end - 1)
                    )
                )
                if not isinstance(rows, list) or not rows:
                    raise ValueError("No bars")
                save(p, rows)
            bars = []
            for r in json.loads(p.read_text()):
                t = int(r[0])
                o, h, low, c, q = map(float, [*r[1:5], r[7]])
                if t % H or r[6] != t + H - 1:
                    continue  # no partial bars
                if not (r[6] < end and 0 < low <= min(o, c) <= max(o, c) <= h and q >= 0):
                    raise ValueError("Invalid Kline: " + s)
                if bars and bars[-1][0] >= t:
                    raise ValueError("time sequence")
                bars.append([t, o, h, low, c, round(q, 3)])
            assets[s]["bars"] = bars
        except Exception as e:
            errors.append((s, str(e)))
            print("failed", s, str(e), flush=True)

    with cf.ThreadPoolExecutor(max_workers=6) as pool:
        for i, _ in enumerate(pool.map(load, assets)):
            if i % 20 == 19:
                print(i + 1, "processed", len(errors), "errors", flush=True)
    print(
        "downloaded",
        len(assets) - len(errors),
        "bars",
        sum(len(x.get("bars", [])) for x in assets.values()),
    )
    if errors:
        raise RuntimeError(errors)
    save(OUT / "market.json", dict(schema=1, now=now, end=end, assets=assets))


if __name__ == "__main__":
    main()
