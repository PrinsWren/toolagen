#!/usr/bin/env python3
"""
Toolagen — WarEra Market Price History Collector

Fetches live WarEra orderbooks (`tradingOrder.getTopOrders`) and official averages
(`itemTrading.getPrices`) for all tradeable items and appends a compact snapshot to
`market-history.json` (retaining the last 14 days of snapshots).
"""

import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

API_BASE = "https://api2.warera.io/trpc"
MAX_AGE_MS = 14 * 24 * 3600 * 1000  # Keep 14 days of price history
MIN_GAP_MS = 30 * 60 * 1000         # Avoid duplicate entries within 30 min


def trpc_get(proc, inp=None):
    url = f"{API_BASE}/{proc}"
    if inp is not None:
        url += "?input=" + urllib.parse.quote(json.dumps(inp, separators=(",", ":")))
    req = urllib.request.Request(url, headers={"User-Agent": "Toolagen-MarketCollector/1.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data.get("result", {}).get("data", data)


def main():
    out_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("market-history.json")
    now_ms = int(time.time() * 1000)
    cutoff_ms = now_ms - MAX_AGE_MS

    if out_path.exists():
        try:
            history = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            history = {}
    else:
        history = {}

    items_map = history.get("items") if isinstance(history.get("items"), dict) else {}
    prices = trpc_get("itemTrading.getPrices", {})
    if not isinstance(prices, dict) or not prices:
        raise RuntimeError("itemTrading.getPrices returned empty payload")

    recorded = 0
    for code in sorted(prices.keys()):
        avg = float(prices.get(code) or 0)
        if avg <= 0:
            continue
        bid = None
        ask = None
        try:
            ob = trpc_get("tradingOrder.getTopOrders", {"itemCode": code, "limit": 5})
            buys = ob.get("buyOrders") or []
            sells = ob.get("sellOrders") or []
            if buys:
                bid = max(float(o["price"]) for o in buys if o.get("price"))
            if sells:
                ask = min(float(o["price"]) for o in sells if o.get("price"))
        except Exception:
            pass

        if bid and ask:
            mid = (bid + ask) / 2.0
        elif bid:
            mid = bid
        elif ask:
            mid = ask
        else:
            mid = avg

        series = items_map.get(code) if isinstance(items_map.get(code), list) else []
        series = [pt for pt in series if isinstance(pt, dict) and int(pt.get("ts") or 0) >= cutoff_ms]

        if not series or (now_ms - int(series[-1].get("ts") or 0)) >= MIN_GAP_MS:
            series.append({
                "ts": now_ms,
                "mid": round(mid, 5),
                "bid": round(bid, 5) if bid is not None else None,
                "ask": round(ask, 5) if ask is not None else None,
                "avg": round(avg, 5),
            })
            recorded += 1

        items_map[code] = series

    payload = {
        "version": 1,
        "updatedAt": now_ms,
        "retentionDays": 14,
        "items": items_map,
    }
    out_path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"Recorded {recorded} item snapshots into {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
