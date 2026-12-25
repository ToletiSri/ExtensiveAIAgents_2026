"""Lightweight HTTP backend server for the TradeSignal AI Chrome Extension.

Run from the Session 3 root folder:
    python -m backend.server
    # or: python backend/server.py

Endpoints:
    GET  /api/health        -> backend status, API key presence (never leaks key), models, tools count
    GET  /api/tools         -> tool schemas and descriptions
    POST /api/agent/run     -> synchronous agent loop execution (returns full JSON result)
    POST /api/agent/stream  -> streaming NDJSON events (shows every iteration & tool call live)
"""

from __future__ import annotations

import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# Support running directly via `python backend/server.py`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.agent import run_agent
from backend.config import (
    DEFAULT_HOST,
    DEFAULT_MAX_ITERATIONS,
    DEFAULT_MODEL,
    DEFAULT_PORT,
    MODEL_PRESETS,
    get_gemini_api_key,
)
from backend.tools import get_public_tool_schemas


class AgentRequestHandler(BaseHTTPRequestHandler):
    server_version = "TradeSignalAIBackend/0.4"

    def _set_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status_code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self._set_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        if not raw.strip():
            return {}
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("JSON request body must be an object.")
        return data

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._set_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/", "/api/health"):
            tools = get_public_tool_schemas()
            has_key = bool(get_gemini_api_key())
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "TradeSignal AI Python Backend",
                    "api_key_configured": has_key,
                    "default_model": DEFAULT_MODEL,
                    "default_max_iterations": DEFAULT_MAX_ITERATIONS,
                    "models": MODEL_PRESETS,
                    "tools_count": len(tools),
                    "tool_names": [t["name"] for t in tools],
                },
            )
            return

        if path == "/api/tools":
            self._send_json(200, {"ok": True, "tools": get_public_tool_schemas()})
            return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path not in ("/api/agent/run", "/api/agent/stream"):
            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})
            return

        try:
            body = self._read_json_body()
        except Exception as e:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON body: {e}"})
            return

        query = str(body.get("query") or "").strip()
        if not query:
            self._send_json(400, {"ok": False, "error": "Field 'query' is required."})
            return

        valid_model_ids = {m["id"] for m in MODEL_PRESETS}
        model = str(body.get("model") or DEFAULT_MODEL).strip()
        if model not in valid_model_ids:
            model = DEFAULT_MODEL

        try:
            max_iterations = int(body.get("max_iterations") or DEFAULT_MAX_ITERATIONS)
        except (TypeError, ValueError):
            max_iterations = DEFAULT_MAX_ITERATIONS
        max_iterations = max(1, min(max_iterations, 12))

        context = body.get("context") if isinstance(body.get("context"), dict) else None

        if path == "/api/agent/run":
            try:
                result = run_agent(
                    query,
                    model=model,
                    max_iterations=max_iterations,
                    context=context,
                )
                self._send_json(200, {"ok": True, **result})
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})
            return

        # Streaming NDJSON mode for live reasoning chain display in the Chrome Side Panel
        self.send_response(200)
        self._set_cors_headers()
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()

        def write_event(event: dict[str, Any]) -> None:
            line = (json.dumps(event) + "\n").encode("utf-8")
            self.wfile.write(line)
            self.wfile.flush()

        try:
            run_agent(
                query,
                model=model,
                max_iterations=max_iterations,
                context=context,
                on_event=write_event,
            )
        except BrokenPipeError:
            pass
        except Exception as e:
            try:
                write_event({"type": "error", "error": str(e)})
            except Exception:
                pass

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        print(f"[Backend] {self.address_string()} - {format % args}")


def create_server(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), AgentRequestHandler)


def main() -> None:
    parser = argparse.ArgumentParser(description="TradeSignal AI Python Backend Server")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()

    has_key = bool(get_gemini_api_key())
    tools = [t["name"] for t in get_public_tool_schemas()]
    server = create_server(args.host, args.port)
    print(f"TradeSignal AI Python Backend running on http://{args.host}:{args.port}")
    print(f"  GEMINI_API_KEY configured : {has_key}")
    print(f"  Default model             : {DEFAULT_MODEL}")
    print(f"  Registered tools ({len(tools)})      : {', '.join(tools)}")
    print("  Press Ctrl+C to stop.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down backend server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
