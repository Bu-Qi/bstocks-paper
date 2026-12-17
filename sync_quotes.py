"""Public bid/ask, 24h statistics and indicative US references. No authenticated endpoints."""

import concurrent.futures as cf
import datetime as dt
import json
import re
import urllib.request as request
from zoneinfo import ZoneInfo

from fetch_history import API, OUT, H, fetch, save

NY = ZoneInfo("America/New_York")


def equity(batch):
    url = "https://qt.gtimg.cn/q=" + ",".join("us" + s for s in batch)
    with request.urlopen(url, timeout=18) as f:
        txt = f.read().decode("gb18030", "replace")
    out = {}
    for line in txt.splitlines():
        m = re.fullmatch(r'v_us([A-Z0-9]+)="([^"]+)";', line.strip())
        if not m:
            continue
        sym = m[1]
        a = m[2].split("~")
        if (
            len(a) < 36
            or a[35] != "USD"
            or not a[2].startswith(sym + ".")
            or sym not in batch
        ):
            continue
        try:
            t = dt.datetime.strptime(a[30], "%Y-%m-%d %H:%M:%S").replace(tzinfo=NY)
            if (
                570 <= t.hour * 60 + t.minute <= 960
                and t.weekday() < 5
                and float(a[3]) > 0
            ):
                out[sym + "BUSDT"] = [float(a[3]), int(t.timestamp() * 1000)]
        except ValueError:
            continue
    return out


def main():
    m = json.loads((OUT / "market.json").read_text())
    names = [
        s[:-5]
        for s, a in m["assets"].items()
        if "- HK " not in a["name"] and s != "BRKBBUSDT"
    ]
    refs = {}
    with cf.ThreadPoolExecutor(max_workers=5) as pool:
        quote_request = pool.submit(fetch, API + "ticker/24hr")
        book = pool.submit(fetch, API + "ticker/bookTicker")
        refreq = [
            pool.submit(equity, names[i : i + 40]) for i in range(0, len(names), 40)
        ]
        ticks = {r["symbol"]: r for r in quote_request.result()}
        books = {r["symbol"]: r for r in book.result()}
        for z in refreq:
            try:
                refs.update(z.result())
            except Exception as e:
                print("不使用该批参考价", str(e))

    def quote(s):
        b, t = books[s], ticks[s]
        return [
            *map(
                float,
                (
                    t["lastPrice"],
                    t["priceChangePercent"],
                    t["quoteVolume"],
                    b["bidPrice"],
                    b["askPrice"],
                ),
            ),
            int(t["closeTime"]),
            float(b["bidQty"]),
            float(b["askQty"]),
        ]

    fx = quote("USDCUSDT")
    for s, a in m["assets"].items():
        a["quote"] = quote(s)
    m["now"] = max(a["quote"][5] for a in m["assets"].values())
    m["fx"] = [(fx[3] + fx[4]) / 2, fx[5]]
    m["refs"] = {
        s: v
        for s, v in refs.items()
        if abs(v[1] - m["now"]) <= 120000
        and 0.75 < m["assets"][s]["quote"][0] / v[0] < 1.25
    }
    print(
        "captured",
        dt.datetime.fromtimestamp(m["now"] / 1000, dt.timezone.utc),
        len(m["refs"]),
        "matched US quotes",
        "fx",
        m["fx"],
        "end",
        m["end"],
    )
    print(
        "top5",
        [(s, m["assets"][s]["quote"][0], r[0]) for s, r in list(m["refs"].items())[:5]],
    )
    if m["now"] - m["end"] > H:
        raise RuntimeError("Rebuild K-lines before snapshot")
    save(OUT / "market.json", m)


if __name__ == "__main__":
    main()
