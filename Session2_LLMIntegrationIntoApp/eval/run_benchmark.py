#!/usr/bin/env python3
"""
Assignment 2 Baseline Benchmark Runner (Gemini-only, 1 key).
Loads GEMINI_API_KEY from environment or repo .env file, runs eval/baseline_tasks.json
across two Gemini models (default: gemini-3.5-flash-lite and gemini-3.8-flash),
validates every Quote + Trade Signal JSON reply, retries ONCE with the error message
on failure, and outputs a Markdown results table.
"""

import argparse
import json
import os
import statistics
import time
import urllib.request
from pathlib import Path

PRICING_PER_1M = {
    "gemini-3.5-flash-lite": {"in": 0.30, "out": 2.50},
    "gemini-3.8-flash": {"in": 0.75, "out": 3.75},
    "gemini-3.6-flash": {"in": 0.75, "out": 3.75},
    "gemini-3.5-flash": {"in": 1.50, "out": 9.00},
}

REQUIRED_FIELDS = [
    "symbol",
    "assetType",
    "currentPrice",
    "dayHigh",
    "dayLow",
    "currentTime",
    "action",
    "stopLoss",
    "targetPrice",
    "confidence",
    "reason",
]

TRADE_SIGNAL_SCHEMA = {
    "type": "object",
    "required": REQUIRED_FIELDS,
    "properties": {
        "symbol": {"type": "string"},
        "assetType": {"type": "string", "enum": ["stock", "crypto"]},
        "currentPrice": {"type": "number", "exclusiveMinimum": 0},
        "dayHigh": {"type": "number", "minimum": 0},
        "dayLow": {"type": "number", "minimum": 0},
        "currentTime": {"type": "string"},
        "action": {"type": "string", "enum": ["BUY", "SELL", "HOLD"]},
        "stopLoss": {"type": "number", "minimum": 0},
        "targetPrice": {"type": "number", "minimum": 0},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        "reason": {"type": "string"},
    },
}

SYSTEM_PROMPT = (
    "You are a quantitative trading signal assistant embedded in a Chrome trading-bot extension.\n"
    "Given a live TradingView market snapshot, evaluate the requested strategy and return ONLY "
    "a single raw JSON object that strictly conforms to the provided JSON Schema.\n"
    "Rules:\n"
    "1. Return ONLY valid JSON. Do NOT wrap in markdown code fences (```json) and do NOT include prose.\n"
    "2. Echo the exact market quote values (symbol, assetType, currentPrice, dayHigh, dayLow, currentTime).\n"
    "3. Ensure numeric risk-reward consistency:\n"
    '   - If action is "BUY": stopLoss < currentPrice and targetPrice > currentPrice.\n'
    '   - If action is "SELL": stopLoss > currentPrice and targetPrice < currentPrice.\n'
    '   - If action is "HOLD": stopLoss >= 0 and targetPrice >= 0.\n'
    "4. confidence must be in [0, 1]. reason must be a concise 1-2 sentence explanation."
)


def load_dotenv_key(env_path: Path) -> str:
    if not env_path.exists():
        return ""
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip() == "GEMINI_API_KEY":
            val = v.strip().strip('"').strip("'")
            if val and "your-gemini" not in val:
                return val
    return ""


def build_user_prompt(task: dict) -> str:
    md = task["marketData"]
    st = task["strategy"]
    current_time = md.get("timestamp", "2026-12-13T12:00:00Z")
    return (
        "Analyze the following TradingView market snapshot and produce the Quote + Trade Signal JSON.\n\n"
        "Market Snapshot:\n"
        f"- symbol: {md['symbol']}\n"
        f"- tradingViewSymbol: {md.get('tvSymbol', md['symbol'])}\n"
        f"- assetType: {md['assetType']}\n"
        f"- currency: {md.get('currency', 'USD')}\n"
        f"- currentPrice: {md['price']}\n"
        f"- dayHigh: {md.get('high', 0)}\n"
        f"- dayLow: {md.get('low', 0)}\n"
        f"- changePct: {md.get('changePct', 'N/A')}\n"
        f"- volume: {md.get('volume', 'N/A')}\n"
        f"- rsi14: {md.get('rsi', 'N/A')}\n"
        f"- ema20: {md.get('ema20', 'N/A')}\n"
        f"- sma50: {md.get('sma50', 'N/A')}\n"
        f"- currentTime: {current_time}\n"
        f"- dataSource: {md.get('source', 'TradingView')}\n\n"
        f"Selected Strategy: {st['id']} ({st['name']}) - {st['description']}\n\n"
        f"Required JSON Schema:\n{json.dumps(TRADE_SIGNAL_SCHEMA, indent=2)}\n\n"
        "Respond with ONLY the raw JSON object."
    )


def build_retry_prompt(original_prompt: str, failed_reply: str, error: str) -> str:
    return (
        f"{original_prompt}\n\n"
        "IMPORTANT CORRECTION REQUIRED:\n"
        "Your previous response failed JSON/schema validation with the following error:\n"
        f"{error}\n\n"
        f"Previous invalid output:\n{failed_reply}\n\n"
        "Fix the error and return ONLY a single valid raw JSON object matching the exact schema. "
        "Do not include markdown fences or any extra text."
    )


def _is_number(val) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def validate_trade_signal(raw_text: str, expected_asset_type: str | None = None) -> tuple[bool, dict | None, str | None]:
    if not isinstance(raw_text, str) or not raw_text.strip():
        return False, None, "Empty response from model."

    trimmed = raw_text.strip()
    if trimmed.startswith("```"):
        return False, None, "Response contains markdown code fences; raw JSON object required."

    try:
        parsed = json.loads(trimmed)
    except json.JSONDecodeError as exc:
        return False, None, f"Invalid JSON syntax: {exc}"

    if not isinstance(parsed, dict):
        return False, None, "Top-level JSON value must be an object."

    for field in REQUIRED_FIELDS:
        if field not in parsed or parsed[field] is None:
            return False, None, f'Missing required field: "{field}".'

    if not isinstance(parsed["symbol"], str) or not parsed["symbol"].strip():
        return False, None, 'Field "symbol" must be a non-empty string.'

    if parsed["assetType"] not in ("stock", "crypto"):
        return False, None, f'Field "assetType" must be "stock" or "crypto", got "{parsed["assetType"]}".'

    if expected_asset_type and parsed["assetType"] != expected_asset_type:
        return False, None, f'Field "assetType" ("{parsed["assetType"]}") does not match expected "{expected_asset_type}".'

    for nf in ("currentPrice", "dayHigh", "dayLow", "stopLoss", "targetPrice", "confidence"):
        if not _is_number(parsed[nf]):
            return False, None, f'Field "{nf}" must be a finite number.'

    if parsed["currentPrice"] <= 0:
        return False, None, f'Field "currentPrice" must be > 0, got {parsed["currentPrice"]}.'

    if parsed["dayHigh"] < 0 or parsed["dayLow"] < 0:
        return False, None, 'Fields "dayHigh" and "dayLow" must be >= 0.'

    if parsed["dayHigh"] > 0 and parsed["dayLow"] > 0 and parsed["dayHigh"] < parsed["dayLow"]:
        return False, None, f'Field "dayHigh" ({parsed["dayHigh"]}) cannot be less than "dayLow" ({parsed["dayLow"]}).'

    if not isinstance(parsed["currentTime"], str) or not parsed["currentTime"].strip():
        return False, None, 'Field "currentTime" must be a non-empty string.'

    if parsed["action"] not in ("BUY", "SELL", "HOLD"):
        return False, None, f'Field "action" must be BUY, SELL, or HOLD, got "{parsed["action"]}".'

    if parsed["stopLoss"] < 0 or parsed["targetPrice"] < 0:
        return False, None, 'Fields "stopLoss" and "targetPrice" must be >= 0.'

    if not (0 <= parsed["confidence"] <= 1):
        return False, None, f'Field "confidence" must be in [0, 1], got {parsed["confidence"]}.'

    if parsed["action"] == "BUY":
        if parsed["stopLoss"] >= parsed["currentPrice"]:
            return False, None, f"For BUY action, stopLoss ({parsed['stopLoss']}) must be < currentPrice ({parsed['currentPrice']})."
        if parsed["targetPrice"] <= parsed["currentPrice"]:
            return False, None, f"For BUY action, targetPrice ({parsed['targetPrice']}) must be > currentPrice ({parsed['currentPrice']})."
    elif parsed["action"] == "SELL":
        if parsed["stopLoss"] <= parsed["currentPrice"]:
            return False, None, f"For SELL action, stopLoss ({parsed['stopLoss']}) must be > currentPrice ({parsed['currentPrice']})."
        if parsed["targetPrice"] >= parsed["currentPrice"]:
            return False, None, f"For SELL action, targetPrice ({parsed['targetPrice']}) must be < currentPrice ({parsed['currentPrice']})."

    if not isinstance(parsed["reason"], str) or not parsed["reason"].strip():
        return False, None, 'Field "reason" must be a non-empty string.'

    return True, parsed, None


def estimate_cost_usd(model_id: str, input_tokens: int, output_tokens: int) -> float:
    pricing = PRICING_PER_1M.get(model_id, PRICING_PER_1M["gemini-3.5-flash-lite"])
    return (input_tokens / 1_000_000) * pricing["in"] + (output_tokens / 1_000_000) * pricing["out"]


def call_gemini(model_id: str, api_key: str, user_prompt: str) -> dict:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:streamGenerateContent?alt=sse&key={api_key}"
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 1024,
            "responseMimeType": "application/json",
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    start = time.perf_counter()
    full_text = ""
    in_tok = 0
    out_tok = 0
    with urllib.request.urlopen(req, timeout=60) as resp:
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line.startswith("data:"):
                continue
            body = line[5:].strip()
            if not body or body == "[DONE]":
                continue
            event = json.loads(body)
            for part in event.get("candidates", [{}])[0].get("content", {}).get("parts", []):
                full_text += part.get("text", "")
            usage = event.get("usageMetadata")
            if usage:
                in_tok = usage.get("promptTokenCount", in_tok)
                out_tok = usage.get("candidatesTokenCount", out_tok)
    latency_ms = round((time.perf_counter() - start) * 1000)
    return {"text": full_text, "in_tokens": in_tok, "out_tokens": out_tok, "latency_ms": latency_ms}


def invoke_model(model_id: str, user_prompt: str) -> dict:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        key = load_dotenv_key(Path(__file__).resolve().parent.parent / ".env")
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not set in environment or .env file.")
    return call_gemini(model_id, key, user_prompt)


def evaluate_model(model_id: str, tasks: list[dict], caller=invoke_model) -> dict:
    records = []
    for task in tasks:
        prompt = build_user_prompt(task)
        expected_type = task["marketData"]["assetType"]

        res1 = caller(model_id, prompt)
        ok1, _, err1 = validate_trade_signal(res1["text"], expected_type)

        if ok1:
            total_in = res1["in_tokens"]
            total_out = res1["out_tokens"]
            total_lat = res1["latency_ms"]
            records.append(
                {
                    "task_id": task["id"],
                    "first_valid": True,
                    "final_success": True,
                    "attempts": 1,
                    "latency_ms": total_lat,
                    "in_tokens": total_in,
                    "out_tokens": total_out,
                    "cost_usd": estimate_cost_usd(model_id, total_in, total_out),
                    "first_error": None,
                }
            )
            continue

        retry_prompt = build_retry_prompt(prompt, res1["text"], err1 or "Unknown error")
        res2 = caller(model_id, retry_prompt)
        ok2, _, err2 = validate_trade_signal(res2["text"], expected_type)

        total_in = res1["in_tokens"] + res2["in_tokens"]
        total_out = res1["out_tokens"] + res2["out_tokens"]
        total_lat = res1["latency_ms"] + res2["latency_ms"]

        records.append(
            {
                "task_id": task["id"],
                "first_valid": False,
                "final_success": ok2,
                "attempts": 2,
                "latency_ms": total_lat,
                "in_tokens": total_in,
                "out_tokens": total_out,
                "cost_usd": estimate_cost_usd(model_id, total_in, total_out),
                "first_error": err1,
                "final_error": err2,
            }
        )

    n = len(records)
    first_valid_rate = (sum(1 for r in records if r["first_valid"]) / n * 100) if n else 0.0
    success_rate = (sum(1 for r in records if r["final_success"]) / n * 100) if n else 0.0
    latencies = [r["latency_ms"] for r in records]
    avg_latency = round(statistics.mean(latencies), 1) if latencies else 0.0
    sorted_lat = sorted(latencies)
    p95_latency = sorted_lat[max(0, int(len(sorted_lat) * 0.95) - 1)] if sorted_lat else 0
    total_cost = sum(r["cost_usd"] for r in records)

    return {
        "model": model_id,
        "tasks": n,
        "success_rate_pct": round(success_rate, 1),
        "first_valid_json_pct": round(first_valid_rate, 1),
        "avg_latency_ms": avg_latency,
        "p95_latency_ms": p95_latency,
        "total_in_tokens": sum(r["in_tokens"] for r in records),
        "total_out_tokens": sum(r["out_tokens"] for r in records),
        "total_cost_usd": round(total_cost, 6),
        "records": records,
    }


def format_markdown_table(summaries: list[dict]) -> str:
    header = (
        "| Model | Tasks | Final Success Rate | 1st-Try Valid-JSON Rate | Avg Latency (ms) | P95 Latency (ms) | Total Cost (USD) |\n"
        "|---|---:|---:|---:|---:|---:|---:|"
    )
    rows = [
        f"| `{s['model']}` | {s['tasks']} | {s['success_rate_pct']:.1f}% | "
        f"{s['first_valid_json_pct']:.1f}% | {s['avg_latency_ms']:.1f} | "
        f"{s['p95_latency_ms']} | ${s['total_cost_usd']:.6f} |"
        for s in summaries
    ]
    return "\n".join([header, *rows])


def main():
    parser = argparse.ArgumentParser(description="Run Assignment 2 baseline benchmark on two Gemini models.")
    parser.add_argument(
        "--models",
        nargs=2,
        default=["gemini-3.5-flash-lite", "gemini-3.8-flash"],
        help="Two Gemini model IDs to compare.",
    )
    parser.add_argument(
        "--tasks",
        default=str(Path(__file__).parent / "baseline_tasks.json"),
        help="Path to baseline tasks JSON.",
    )
    parser.add_argument(
        "--out",
        default=str(Path(__file__).parent / "results.json"),
        help="Path to write full benchmark results JSON.",
    )
    args = parser.parse_args()

    tasks = json.loads(Path(args.tasks).read_text(encoding="utf-8"))
    summaries = []
    for model_id in args.models:
        print(f"Running {len(tasks)} baseline tasks on {model_id}...")
        summary = evaluate_model(model_id, tasks)
        summaries.append(summary)

    table = format_markdown_table(summaries)
    print("\n### Benchmark Results\n")
    print(table)

    Path(args.out).write_text(
        json.dumps({"summaries": summaries, "markdown_table": table}, indent=2),
        encoding="utf-8",
    )
    print(f"\nSaved detailed results to {args.out}")


if __name__ == "__main__":
    main()
