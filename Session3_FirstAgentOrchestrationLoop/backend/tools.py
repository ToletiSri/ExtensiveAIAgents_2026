"""Custom AI Trader tools with clear names, schemas, and helpful error messages.

All tools use Python standard library only and return JSON strings so the agent
loop can feed tool results straight back into the LLM conversation history.
"""

from __future__ import annotations

import ast
import email.utils
import json
import math
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Callable

USER_AGENT = "TradeSignalAI-Agent/0.4 (Educational Assignment)"

KNOWN_NSE_TICKERS = {
    "RELIANCE",
    "TCS",
    "INFY",
    "HDFCBANK",
    "ICICIBANK",
    "WIPRO",
    "SBIN",
    "TATAMOTORS",
    "ITC",
    "BHARTIARTL",
    "KOTAKBANK",
    "LT",
    "AXISBANK",
    "HINDUNILVR",
    "ADANIENT",
}

KNOWN_CRYPTO_BASES = {
    "BTC",
    "ETH",
    "SOL",
    "BNB",
    "DOGE",
    "XRP",
    "ADA",
    "AVAX",
    "DOT",
    "MATIC",
    "LTC",
    "LINK",
}

VALID_RANGE_PERIODS = ("5d", "1mo", "3mo", "6mo")


def _http_get_text(url: str, timeout: int = 12) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _http_get_json(url: str, timeout: int = 12) -> dict[str, Any]:
    return json.loads(_http_get_text(url, timeout=timeout))


def _normalize_symbol(raw: str) -> dict[str, str]:
    """Map a user/LLM ticker into TradingView, Yahoo Finance, and Binance symbols."""
    cleaned = str(raw or "").strip().upper()
    if not cleaned:
        raise ValueError(
            "Parameter 'symbol' cannot be empty. "
            "Provide a stock or crypto symbol such as 'AAPL', 'NVDA', 'NSE:RELIANCE', or 'BINANCE:BTCUSDT'."
        )

    if ":" in cleaned:
        exchange, ticker = cleaned.split(":", 1)
        exchange, ticker = exchange.strip(), ticker.strip()
        if not exchange or not ticker:
            raise ValueError(
                f"Invalid symbol format '{raw}'. Use 'EXCHANGE:TICKER' (e.g., 'NASDAQ:AAPL', 'NSE:RELIANCE', 'BINANCE:BTCUSDT')."
            )
        if exchange == "BINANCE":
            base = ticker[:-4] if ticker.endswith("USDT") else ticker
            pair = f"{base}USDT"
            return {
                "display": base,
                "tv_symbol": f"BINANCE:{pair}",
                "yahoo_symbol": f"{base}-USD",
                "binance_symbol": pair,
                "asset_type": "crypto",
                "currency": "USDT",
            }
        if exchange in ("NSE", "BSE"):
            suffix = ".NS" if exchange == "NSE" else ".BO"
            return {
                "display": ticker,
                "tv_symbol": f"{exchange}:{ticker}",
                "yahoo_symbol": f"{ticker}{suffix}",
                "binance_symbol": "",
                "asset_type": "stock",
                "currency": "INR",
            }
        return {
            "display": ticker,
            "tv_symbol": f"{exchange}:{ticker}",
            "yahoo_symbol": ticker,
            "binance_symbol": "",
            "asset_type": "stock",
            "currency": "USD",
        }

    # Handle Yahoo-style suffixes directly (e.g., RELIANCE.NS, BTC-USD)
    if cleaned.endswith(".NS") or cleaned.endswith(".BO"):
        exch = "NSE" if cleaned.endswith(".NS") else "BSE"
        base = cleaned[:-3]
        return {
            "display": base,
            "tv_symbol": f"{exch}:{base}",
            "yahoo_symbol": cleaned,
            "binance_symbol": "",
            "asset_type": "stock",
            "currency": "INR",
        }
    if cleaned.endswith("-USD"):
        base = cleaned[:-4]
        return {
            "display": base,
            "tv_symbol": f"BINANCE:{base}USDT",
            "yahoo_symbol": cleaned,
            "binance_symbol": f"{base}USDT",
            "asset_type": "crypto",
            "currency": "USD",
        }

    # Crypto symbols (e.g., BTC or BTCUSDT)
    if cleaned.endswith("USDT") and len(cleaned) > 4:
        base = cleaned[:-4]
        return {
            "display": base,
            "tv_symbol": f"BINANCE:{cleaned}",
            "yahoo_symbol": f"{base}-USD",
            "binance_symbol": cleaned,
            "asset_type": "crypto",
            "currency": "USDT",
        }
    if cleaned in KNOWN_CRYPTO_BASES:
        return {
            "display": cleaned,
            "tv_symbol": f"BINANCE:{cleaned}USDT",
            "yahoo_symbol": f"{cleaned}-USD",
            "binance_symbol": f"{cleaned}USDT",
            "asset_type": "crypto",
            "currency": "USDT",
        }

    # Known Indian NSE stocks
    if cleaned in KNOWN_NSE_TICKERS:
        return {
            "display": cleaned,
            "tv_symbol": f"NSE:{cleaned}",
            "yahoo_symbol": f"{cleaned}.NS",
            "binance_symbol": "",
            "asset_type": "stock",
            "currency": "INR",
        }

    # Default US equity (try NASDAQ first, then NYSE in scanner lookup)
    return {
        "display": cleaned,
        "tv_symbol": f"NASDAQ:{cleaned}",
        "yahoo_symbol": cleaned,
        "binance_symbol": "",
        "asset_type": "stock",
        "currency": "USD",
        "fallback_tv_symbol": f"NYSE:{cleaned}",
    }


def _safe_round(value: Any, digits: int = 2) -> float | None:
    if isinstance(value, (int, float)) and math.isfinite(value):
        return round(float(value), digits)
    return None


def _fetch_tv_scanner(tv_symbol: str) -> dict[str, Any]:
    fields = "close,change,high,low,volume,RSI,EMA20,SMA50"
    url = (
        "https://scanner.tradingview.com/symbol"
        f"?symbol={urllib.parse.quote(tv_symbol)}&fields={fields}"
    )
    data = _http_get_json(url)
    close = data.get("close")
    if not isinstance(close, (int, float)):
        raise ValueError(f"TradingView Scanner returned no live close price for '{tv_symbol}'.")
    return {
        "price": _safe_round(close, 4),
        "change_pct": _safe_round(data.get("change"), 2),
        "day_high": _safe_round(data.get("high"), 4),
        "day_low": _safe_round(data.get("low"), 4),
        "volume": int(data["volume"]) if isinstance(data.get("volume"), (int, float)) else None,
        "rsi14": _safe_round(data.get("RSI"), 2),
        "ema20": _safe_round(data.get("EMA20"), 2),
        "sma50": _safe_round(data.get("SMA50"), 2),
        "source": "TradingView Scanner API",
        "tv_symbol": tv_symbol,
    }


# ---------------------------------------------------------------------------
# Tool 1: Live Market Quote & Technicals
# ---------------------------------------------------------------------------
def get_market_quote(symbol: str) -> str:
    """Fetch live price, daily high/low, % change, and RSI/EMA/SMA technicals."""
    try:
        info = _normalize_symbol(symbol)
    except ValueError as e:
        return json.dumps({"error": str(e)})

    errors: list[str] = []
    tv_candidates = [info["tv_symbol"]]
    if info.get("fallback_tv_symbol"):
        tv_candidates.append(info["fallback_tv_symbol"])

    for tv_sym in tv_candidates:
        try:
            quote = _fetch_tv_scanner(tv_sym)
            return json.dumps(
                {
                    "symbol": info["display"],
                    "asset_type": info["asset_type"],
                    "currency": info["currency"],
                    **quote,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            )
        except Exception as e:
            errors.append(f"{tv_sym}: {e}")

    # Binance public fallback for crypto
    if info["binance_symbol"]:
        try:
            url = (
                "https://api.binance.com/api/v3/ticker/24hr?symbol="
                f"{urllib.parse.quote(info['binance_symbol'])}"
            )
            data = _http_get_json(url)
            return json.dumps(
                {
                    "symbol": info["display"],
                    "tv_symbol": info["tv_symbol"],
                    "asset_type": "crypto",
                    "currency": "USDT",
                    "price": _safe_round(float(data["lastPrice"]), 4),
                    "change_pct": _safe_round(float(data["priceChangePercent"]), 2),
                    "day_high": _safe_round(float(data["highPrice"]), 4),
                    "day_low": _safe_round(float(data["lowPrice"]), 4),
                    "volume": int(float(data["volume"])),
                    "rsi14": None,
                    "ema20": None,
                    "sma50": None,
                    "source": "Binance Public API",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            )
        except Exception as e:
            errors.append(f"Binance: {e}")

    return json.dumps(
        {
            "error": (
                f"Could not fetch live market quote for '{symbol}'. "
                "Verify the ticker and try an explicit exchange prefix such as "
                "'NASDAQ:AAPL', 'NYSE:JPM', 'NSE:RELIANCE', or 'BINANCE:BTCUSDT'."
            ),
            "details": "; ".join(errors),
        }
    )


# ---------------------------------------------------------------------------
# Tool 2: Recent Stock / Crypto News with Dates (Google News RSS)
# ---------------------------------------------------------------------------
def get_stock_news(symbol: str, limit: int = 5) -> str:
    """Fetch recent dated news headlines for a stock or crypto ticker."""
    try:
        info = _normalize_symbol(symbol)
    except ValueError as e:
        return json.dumps({"error": str(e)})

    try:
        limit_int = int(limit)
    except (TypeError, ValueError):
        return json.dumps(
            {
                "error": (
                    f"Invalid 'limit' value '{limit}'. "
                    "Pass an integer between 1 and 15 (default: 5)."
                )
            }
        )

    if limit_int < 1 or limit_int > 15:
        return json.dumps(
            {
                "error": (
                    f"Parameter 'limit' must be between 1 and 15, got {limit_int}. "
                    "Retry with e.g. limit=5."
                )
            }
        )

    topic = "crypto" if info["asset_type"] == "crypto" else "stock"
    query = f"{info['display']} {topic} news"
    url = (
        "https://news.google.com/rss/search?"
        + urllib.parse.urlencode(
            {"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"}
        )
    )

    try:
        xml_text = _http_get_text(url)
        root = ET.fromstring(xml_text)
    except Exception as e:
        return json.dumps(
            {
                "error": (
                    f"Failed to retrieve news feed for '{symbol}': {e}. "
                    "Check internet connectivity or try a different ticker name."
                )
            }
        )

    articles: list[dict[str, str]] = []
    for item in root.findall("./channel/item"):
        title = (item.findtext("title") or "").strip()
        pub_raw = (item.findtext("pubDate") or "").strip()
        link = (item.findtext("link") or "").strip()
        source_el = item.find("source")
        source = (source_el.text or "").strip() if source_el is not None else ""

        iso_date = pub_raw
        if pub_raw:
            try:
                dt = email.utils.parsedate_to_datetime(pub_raw)
                iso_date = dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
            except Exception:
                iso_date = pub_raw

        if title:
            articles.append(
                {
                    "published_date": iso_date,
                    "title": title,
                    "source": source or "Google News",
                    "url": link,
                }
            )
        if len(articles) >= limit_int:
            break

    if not articles:
        return json.dumps(
            {
                "error": (
                    f"No recent news articles found for '{symbol}' (query: '{query}'). "
                    "Try a simpler symbol like 'NVDA', 'AAPL', 'RELIANCE', or 'BTC'."
                )
            }
        )

    return json.dumps(
        {
            "symbol": info["display"],
            "query": query,
            "count": len(articles),
            "articles": articles,
            "source": "Google News RSS",
        }
    )


# ---------------------------------------------------------------------------
# Tool 3: Daily Historical Prices (Yahoo Finance Chart API)
# ---------------------------------------------------------------------------
def get_price_history(symbol: str, range_period: str = "1mo") -> str:
    """Fetch daily historical OHLCV bars and period performance for a ticker."""
    try:
        info = _normalize_symbol(symbol)
    except ValueError as e:
        return json.dumps({"error": str(e)})

    period = str(range_period or "1mo").strip().lower()
    if period not in VALID_RANGE_PERIODS:
        return json.dumps(
            {
                "error": (
                    f"Invalid range_period '{range_period}'. "
                    f"Allowed values are: {', '.join(VALID_RANGE_PERIODS)}."
                )
            }
        )

    yahoo_sym = info["yahoo_symbol"]
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(yahoo_sym)}"
        f"?interval=1d&range={urllib.parse.quote(period)}"
    )

    try:
        payload = _http_get_json(url)
    except urllib.error.HTTPError as e:
        return json.dumps(
            {
                "error": (
                    f"Yahoo Finance returned HTTP {e.code} for symbol '{yahoo_sym}' (input '{symbol}'). "
                    "Verify the ticker; Indian NSE stocks use 'NSE:RELIANCE' and crypto uses 'BINANCE:BTCUSDT'."
                )
            }
        )
    except Exception as e:
        return json.dumps(
            {
                "error": f"Failed to fetch price history for '{symbol}': {e}.",
            }
        )

    results = payload.get("chart", {}).get("result") or []
    if not results:
        err_desc = payload.get("chart", {}).get("error") or {}
        return json.dumps(
            {
                "error": (
                    f"No historical price data found for '{symbol}' (mapped to '{yahoo_sym}'). "
                    f"Provider message: {err_desc.get('description', 'empty result')}. "
                    "Try a valid ticker like 'AAPL', 'NVDA', 'NSE:TCS', or 'BTC'."
                )
            }
        )

    res = results[0]
    timestamps = res.get("timestamp") or []
    quote = (res.get("indicators", {}).get("quote") or [{}])[0]
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []

    bars: list[dict[str, Any]] = []
    prev_close: float | None = None
    for idx, ts in enumerate(timestamps):
        c = closes[idx] if idx < len(closes) else None
        if not isinstance(c, (int, float)) or not math.isfinite(c):
            continue
        o = opens[idx] if idx < len(opens) else None
        h = highs[idx] if idx < len(highs) else None
        l = lows[idx] if idx < len(lows) else None
        v = volumes[idx] if idx < len(volumes) else None

        day_change_pct = None
        if prev_close and prev_close > 0:
            day_change_pct = round(((c - prev_close) / prev_close) * 100, 2)
        prev_close = float(c)

        date_str = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
        bars.append(
            {
                "date": date_str,
                "open": _safe_round(o, 2),
                "high": _safe_round(h, 2),
                "low": _safe_round(l, 2),
                "close": _safe_round(c, 2),
                "change_pct": day_change_pct,
                "volume": int(v) if isinstance(v, (int, float)) else None,
            }
        )

    if not bars:
        return json.dumps(
            {
                "error": f"Historical data for '{symbol}' contained no valid daily closing prices."
            }
        )

    # Keep response compact for LLM context when range_period is long
    max_bars = 35
    returned_bars = bars[-max_bars:]
    first_close = bars[0]["close"]
    last_close = bars[-1]["close"]
    period_return_pct = (
        round(((last_close - first_close) / first_close) * 100, 2)
        if first_close and first_close > 0 and last_close is not None
        else None
    )
    valid_highs = [b["high"] for b in bars if b["high"] is not None]
    valid_lows = [b["low"] for b in bars if b["low"] is not None]

    return json.dumps(
        {
            "symbol": info["display"],
            "yahoo_symbol": yahoo_sym,
            "currency": res.get("meta", {}).get("currency", info["currency"]),
            "range_period": period,
            "total_trading_days": len(bars),
            "period_start": bars[0]["date"],
            "period_end": bars[-1]["date"],
            "period_high": max(valid_highs) if valid_highs else None,
            "period_low": min(valid_lows) if valid_lows else None,
            "period_return_pct": period_return_pct,
            "daily_prices": returned_bars,
            "source": "Yahoo Finance Chart API",
        }
    )


# ---------------------------------------------------------------------------
# Tool 4: Safe Math & Trading Metrics Calculator
# ---------------------------------------------------------------------------
ALLOWED_MATH_ATTRS = {
    "sqrt",
    "exp",
    "log",
    "log10",
    "log2",
    "floor",
    "ceil",
    "fabs",
    "sin",
    "cos",
    "tan",
    "pi",
    "e",
    "isfinite",
}

ALLOWED_BUILTINS = {
    "math": math,
    "abs": abs,
    "round": round,
    "pow": pow,
    "sum": sum,
    "min": min,
    "max": max,
    "len": len,
    "range": range,
    "float": float,
    "int": int,
}

ALLOWED_AST_NODES = (
    ast.Expression,
    ast.BinOp,
    ast.UnaryOp,
    ast.BoolOp,
    ast.Compare,
    ast.IfExp,
    ast.Call,
    ast.Constant,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.Attribute,
    ast.List,
    ast.Tuple,
    ast.Set,
    ast.ListComp,
    ast.GeneratorExp,
    ast.comprehension,
    ast.Subscript,
    ast.Slice,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Pow,
    ast.UAdd,
    ast.USub,
    ast.Not,
    ast.And,
    ast.Or,
    ast.Eq,
    ast.NotEq,
    ast.Lt,
    ast.LtE,
    ast.Gt,
    ast.GtE,
)


def _validate_safe_ast(tree: ast.AST) -> None:
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED_AST_NODES):
            raise ValueError(
                f"Disallowed expression construct '{type(node).__name__}'. "
                "Use standard arithmetic, list/generator expressions, and allowed math functions."
            )
        if isinstance(node, ast.Name) and node.id.startswith("_"):
            raise ValueError(
                f"Disallowed identifier '{node.id}'. Identifiers cannot start with '_'."
            )
        if isinstance(node, ast.Attribute):
            if not (isinstance(node.value, ast.Name) and node.value.id == "math"):
                raise ValueError(
                    "Attribute access is only allowed on the 'math' module (e.g., math.exp(2), math.sqrt(144))."
                )
            if node.attr not in ALLOWED_MATH_ATTRS:
                raise ValueError(
                    f"Unsupported math attribute 'math.{node.attr}'. "
                    f"Allowed: {', '.join(sorted(ALLOWED_MATH_ATTRS))}."
                )


def calculate_trade_metrics(expression: str) -> str:
    """Safely evaluate exact math expressions for trading metrics or general calculations."""
    expr = str(expression or "").strip()
    if not expr:
        return json.dumps(
            {
                "error": (
                    "Parameter 'expression' cannot be empty. "
                    "Provide a valid Python math expression like '(241 - 228.5) / (228.5 - 222)' "
                    "or 'sum(math.exp(x) for x in [0, 1, 1, 2, 3, 5])'."
                )
            }
        )

    try:
        tree = ast.parse(expr, mode="eval")
        _validate_safe_ast(tree)
        result = eval(compile(tree, "<calculate_trade_metrics>", "eval"), {"__builtins__": {}, **ALLOWED_BUILTINS}, {})
        if isinstance(result, float):
            if not math.isfinite(result):
                return json.dumps({"error": f"Expression '{expr}' produced a non-finite value: {result}."})
            result = round(result, 6)
        return json.dumps({"expression": expr, "result": result})
    except SyntaxError as e:
        return json.dumps(
            {
                "error": (
                    f"Syntax error in expression '{expr}': {e.msg}. "
                    "Use valid Python arithmetic syntax (e.g., '**' for exponent, not '^')."
                )
            }
        )
    except ZeroDivisionError:
        return json.dumps(
            {
                "error": (
                    f"Division by zero in expression '{expr}'. "
                    "Check that the denominator (e.g., risk per share) is non-zero."
                )
            }
        )
    except ValueError as e:
        return json.dumps({"error": str(e)})
    except Exception as e:
        return json.dumps(
            {
                "error": (
                    f"Could not evaluate '{expr}': {e}. "
                    "Allowed functions: abs, round, pow, sum, min, max, len, range, and math.* "
                    f"({', '.join(sorted(ALLOWED_MATH_ATTRS))})."
                )
            }
        )


# ---------------------------------------------------------------------------
# Tool Registry (single source of truth for schemas, prompt & dispatch)
# ---------------------------------------------------------------------------
TOOL_REGISTRY: list[dict[str, Any]] = [
    {
        "name": "get_market_quote",
        "description": (
            "Fetch live market price, daily high/low, % change, volume, and technical "
            "indicators (RSI14, EMA20, SMA50) from TradingView Scanner (with Binance fallback for crypto)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {
                    "type": "string",
                    "description": (
                        "Stock or crypto ticker, e.g. 'AAPL', 'NVDA', 'NSE:RELIANCE', 'TCS', 'BTC', or 'BINANCE:SOLUSDT'."
                    ),
                }
            },
            "required": ["symbol"],
        },
        "example": '{"tool_name": "get_market_quote", "tool_arguments": {"symbol": "NVDA"}}',
        "function": get_market_quote,
    },
    {
        "name": "get_stock_news",
        "description": (
            "Fetch recent news headlines with ISO publication dates (YYYY-MM-DD) for a stock "
            "or crypto ticker via Google News RSS. Useful for linking news dates to price moves."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {
                    "type": "string",
                    "description": "Stock or crypto ticker, e.g. 'NVDA', 'AAPL', 'RELIANCE', or 'BTC'.",
                },
                "limit": {
                    "type": "integer",
                    "description": "Number of recent headlines to return (1 to 15, default 5).",
                    "default": 5,
                },
            },
            "required": ["symbol"],
        },
        "example": '{"tool_name": "get_stock_news", "tool_arguments": {"symbol": "NVDA", "limit": 5}}',
        "function": get_stock_news,
    },
    {
        "name": "get_price_history",
        "description": (
            "Fetch real daily historical OHLCV prices (date, open, high, low, close, daily % change, volume) "
            "and overall period return via Yahoo Finance. Use to correlate news dates with stock price movements."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {
                    "type": "string",
                    "description": "Stock or crypto ticker, e.g. 'NVDA', 'AAPL', 'NSE:RELIANCE', or 'BTC'.",
                },
                "range_period": {
                    "type": "string",
                    "enum": list(VALID_RANGE_PERIODS),
                    "description": "Historical lookback window: '5d', '1mo' (default), '3mo', or '6mo'.",
                    "default": "1mo",
                },
            },
            "required": ["symbol"],
        },
        "example": '{"tool_name": "get_price_history", "tool_arguments": {"symbol": "NVDA", "range_period": "1mo"}}',
        "function": get_price_history,
    },
    {
        "name": "calculate_trade_metrics",
        "description": (
            "Safely evaluate an exact Python mathematical expression for trading metrics "
            "(risk-reward ratio, % move, position sizing, target/stop distances) or math problems "
            "(e.g. exponential sums of Fibonacci numbers). Supports abs, round, pow, sum, min, max, len, range, and math.* functions."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "expression": {
                    "type": "string",
                    "description": "Valid Python math expression using '**' for powers, e.g. '(241 - 228.5) / (228.5 - 222)' or 'sum(math.exp(x) for x in [0, 1, 1, 2, 3, 5])'.",
                }
            },
            "required": ["expression"],
        },
        "example": '{"tool_name": "calculate_trade_metrics", "tool_arguments": {"expression": "sum(math.exp(x) for x in [0, 1, 1, 2, 3, 5])"}}',
        "function": calculate_trade_metrics,
    },
]

TOOLS: dict[str, Callable[..., str]] = {t["name"]: t["function"] for t in TOOL_REGISTRY}


def get_public_tool_schemas() -> list[dict[str, Any]]:
    """Return JSON-serializable tool metadata for the frontend and /api/tools."""
    return [
        {
            "name": t["name"],
            "description": t["description"],
            "parameters": t["parameters"],
            "example": t["example"],
        }
        for t in TOOL_REGISTRY
    ]
