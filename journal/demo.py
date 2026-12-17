"""Made-up trades for the demo journal. Never used for your real data."""
import random
import struct
import zlib
from datetime import datetime, timedelta, timezone


def _png(width, height, pixels):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    rows = b"".join(b"\x00" + bytes(pixels[y * width * 3:(y + 1) * width * 3]) for y in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def _candles(rng, drift):
    """Draw a simple candlestick picture to stand in for a chart screenshot."""
    width, height = 640, 360
    pixels = bytearray(bytes((19, 23, 34)) * (width * height))

    def fill(x0, y0, x1, y1, colour):
        for y in range(max(0, y0), min(height, y1)):
            start = (y * width + max(0, x0)) * 3
            pixels[start:start + (min(width, x1) - max(0, x0)) * 3] = bytes(colour) * (min(width, x1) - max(0, x0))

    for y in range(60, height, 60):
        fill(0, y, width, y + 1, (36, 42, 56))
    price = height / 2 + drift * 70
    for i in range(52):
        close = min(height - 40, max(40, price + rng.gauss(-drift * 3, 13)))
        colour = (38, 166, 154) if close < price else (239, 83, 80)
        x = 12 + i * 12
        fill(x + 3, int(min(price, close) - rng.random() * 14), x + 5, int(max(price, close) + rng.random() * 14), colour)
        fill(x, int(min(price, close)), x + 8, int(max(price, close)) + 1, colour)
        price = close
    return _png(width, height, pixels)


def seed_demo(store):
    if store.state()["trades"]:
        return
    rng = random.Random(7)
    store.save_settings({
        "currency": "USD",
        "accounts": [{"id": "main", "name": "Demo account", "startingBalance": 25000}],
        "goals": {"monthlyTarget": 1500, "maxDailyLoss": 400, "maxTradesPerDay": 3},
    })
    symbols = [("NQ", 20, 21500, 18), ("ES", 50, 6100, 6), ("XAUUSD", 100, 2650, 4), ("EURUSD", 100000, 1.08, 0.0018)]
    setups = ["Breakout", "Liquidity sweep", "Trend pullback", "Range fade"]
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    day = now - timedelta(days=200)
    trades = []
    while day < now - timedelta(days=1):
        day += timedelta(days=1)
        if day.weekday() >= 5 or rng.random() < 0.3:
            continue
        for _ in range(rng.choice([1, 1, 1, 2, 2, 3])):
            symbol, mult, base, risk_move = rng.choice(symbols)
            entry_at = day.replace(hour=rng.choice([1, 3, 8, 9, 10, 13, 14, 15, 16]), minute=rng.randrange(0, 60, 5))
            direction = rng.choice(["long", "short"])
            sign = 1 if direction == "long" else -1
            followed = rng.random() < 0.78
            win = rng.random() < (0.52 if followed else 0.3)
            r = rng.uniform(0.6, 2.6) if win else -rng.uniform(0.5, 1.05 if followed else 1.7)
            qty = {"NQ": 1, "ES": 1, "XAUUSD": 0.5, "EURUSD": 0.5}[symbol]
            decimals = 5 if symbol == "EURUSD" else 2
            entry = round(base * (1 + rng.uniform(-0.01, 0.01)), decimals)
            trades.append({
                "account": "main",
                "symbol": symbol,
                "direction": direction,
                "entry_time": entry_at.isoformat().replace("+00:00", "Z"),
                "exit_time": (entry_at + timedelta(minutes=rng.randrange(4, 180))).isoformat().replace("+00:00", "Z"),
                "entry_price": entry,
                "exit_price": round(entry + sign * r * risk_move, decimals),
                "stop_price": round(entry - sign * risk_move, decimals),
                "quantity": qty,
                "multiplier": mult,
                "fees": 4.0,
                "setup": rng.choice(setups),
                "mistakes": [] if followed else [rng.choice(["FOMO entry", "Moved stop", "Revenge trade", "Oversized"])],
                "emotion": rng.choice(["Calm", "Confident"] if followed else ["Anxious", "Impatient"]),
                "followed_plan": followed,
                "rating": rng.randint(3, 5) if followed else rng.randint(1, 2),
                "notes": "Sample trade for the demo journal.",
            })
    ids = store.add_trades(trades)
    for trade_id, trade in list(zip(ids, trades))[-12:]:
        up = (trade["exit_price"] >= trade["entry_price"])
        store.add_chart(trade_id, _candles(rng, 1 if up else -1), "Entry")
