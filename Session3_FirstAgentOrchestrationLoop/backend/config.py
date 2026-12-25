"""Backend configuration: loads .env (GEMINI_API_KEY) and defines model presets."""

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env"

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_MAX_ITERATIONS = 6
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000

MODEL_PRESETS = [
    {
        "id": "gemini-3.5-flash-lite",
        "label": "Gemini 3.5 Flash-Lite",
        "inputPer1M": 0.30,
        "outputPer1M": 2.50,
    },
    {
        "id": "gemini-3.8-flash",
        "label": "Gemini 3.8 Flash",
        "inputPer1M": 0.75,
        "outputPer1M": 3.75,
    },
    {
        "id": "gemini-3.6-flash",
        "label": "Gemini 3.6 Flash",
        "inputPer1M": 0.75,
        "outputPer1M": 3.75,
    },
    {
        "id": "gemini-3.5-flash",
        "label": "Gemini 3.5 Flash",
        "inputPer1M": 1.50,
        "outputPer1M": 9.00,
    },
]

PRICING_BY_MODEL = {
    m["id"]: {"in": m["inputPer1M"], "out": m["outputPer1M"]} for m in MODEL_PRESETS
}


def load_dotenv(env_path: Path = ENV_PATH) -> None:
    """Minimal zero-dependency .env loader (does not overwrite existing env vars)."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


def get_gemini_api_key() -> str:
    """Return GEMINI_API_KEY from environment or .env, ignoring placeholder values."""
    load_dotenv()
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key or "your-gemini" in key.lower():
        return ""
    return key


def estimate_cost_usd(model_id: str, input_tokens: int, output_tokens: int) -> float:
    pricing = PRICING_BY_MODEL.get(model_id, PRICING_BY_MODEL[DEFAULT_MODEL])
    return (input_tokens / 1_000_000) * pricing["in"] + (
        output_tokens / 1_000_000
    ) * pricing["out"]
