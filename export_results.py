"""Validate the frozen paper run and export its ledger in Beijing time. No network."""

import csv
import json
from datetime import datetime, timedelta, timezone
from math import isclose
from pathlib import Path

root = Path(__file__).resolve().parent
dst = root / "reports"
dst.mkdir(exist_ok=True)
cn = timezone(timedelta(hours=8))


def ts(ms):
    return datetime.fromtimestamp(ms / 1000, cn).strftime("%Y-%m-%d %H:%M")


def load(name):
    return json.loads((root / "data" / name).read_text(encoding="utf-8"))


def dump(name, header, rows):
    with (dst / name).open("w", encoding="utf-8-sig", newline="") as handle:
        c = csv.writer(handle)
        c.writerow(header)
        c.writerows(rows)


def near(a, b):
    if not isclose(a, b, abs_tol=1e-6):
        raise ValueError((a, b))


b = load("result.json")
rr = load("report.json")
tr = b["trades"]
start = b["c"]["capital"]
parts = b["parts"]
cur = b["curve"]
near(sum(t["fee"] for t in tr), b["fees"])
near(sum(t["gain"] or 0 for t in tr), b["realized"])
near(sum(p["nav"] for p in parts), b["equity"])
near(max(t[2] for t in cur), b["dd"])
near(rr[-1]["net"], b["equity"] - start)
near(
    b["realized"]
    + sum(o["qty"] * o["mark"] - o["cost"] for p in parts for o in p["pos"].values()),
    b["equity"] - start,
)
dump(
    "组合对比.csv",
    [
        "天数",
        "起点（北京）",
        "终点（北京）",
        "纳入标的数",
        "本金USDT",
        "净值USDT",
        "净盈亏USDT",
        "收益率%",
        "最大回撤%",
        "SPYB价格涨跌%",
        "成交笔数",
        "卖出笔数",
        "盈利卖出笔数",
        "手续费USDT",
        "已实现盈亏USDT",
        "浮动盈亏USDT",
    ],
    [
        [
            r["period"],
            ts(b["end"] - r["period"] * 86400000),
            ts(b["end"]),
            r["count"],
            start,
            round(r["net"] + start, 8),
            round(r["net"], 8),
            round(r["return"], 6),
            round(r["dd"], 6),
            round(r["benchmark"], 6) if r["benchmark"] is not None else "",
            r["fills"],
            r["closed"],
            r["wins"],
            round(r["fees"], 8),
            round(r["netRealized"], 8),
            round(r["net"] - r["netRealized"], 8),
        ]
        for r in rr
    ],
)
dump(
    "策略对比.csv",
    ["天数", "策略", "初始分配USDT", "净盈亏USDT", "收益率%"],
    [
        [
            r["period"],
            p["name"],
            start / 4,
            round(p["pnl"], 8),
            round(400 * p["pnl"] / start, 6),
        ]
        for r in rr
        for p in r["parts"]
    ],
)
dump(
    "30天成交.csv",
    [
        "序号",
        "执行小时（北京）",
        "记账时点（北京）",
        "交易对",
        "策略",
        "操作",
        "成交价USDT",
        "数量",
        "成交额USDT",
        "手续费USDT",
        "已实现盈亏USDT",
        "原因",
    ],
    [
        [
            i + 1,
            ts(t["t"]),
            ts(t["t"] + 3600000),
            t["s"],
            parts[t["k"]]["name"],
            t["side"],
            t["px"],
            t["qty"],
            round(t["gross"], 9),
            round(t["fee"], 10),
            "" if t["gain"] is None else round(t["gain"], 10),
            t["reason"],
        ]
        for i, t in enumerate(tr)
    ],
)
dump(
    "30天净值.csv",
    [
        "时间（北京）",
        "净值USDT",
        "净盈亏USDT",
        "收益率%",
        "当前回撤%",
        "等额SPYB市值USDT",
        "SPYB价格涨跌%",
    ],
    [
        [
            ts(t),
            round(eq, 8),
            round(eq - start, 8),
            round((eq / start - 1) * 100, 6),
            round(dd * 100, 6),
            round(ref, 8) if ref else "",
            round((ref / start - 1) * 100, 6) if ref else "",
        ]
        for t, eq, dd, ref in cur
    ],
)
dump(
    "30天期末持仓.csv",
    [
        "时间（北京）",
        "策略",
        "交易对",
        "首次建仓（北京）",
        "数量",
        "含费成本USDT",
        "收盘价USDT",
        "收盘市值USDT",
        "未实现盈亏USDT",
    ],
    [
        [
            ts(b["end"]),
            p["name"],
            s,
            ts(o["at"]),
            o["qty"],
            round(o["cost"], 8),
            o["mark"],
            round(o["mark"] * o["qty"], 8),
            round(o["mark"] * o["qty"] - o["cost"], 8),
        ]
        for p in parts
        for s, o in sorted(p["pos"].items())
    ],
)
print(
    "Validated",
    len(tr),
    "fills and",
    len(cur),
    "NAV points through",
    ts(b["end"]),
    round(b["equity"], 8),
)
