# TradeSignal AI — Session 3: First Agent Orchestration Loop

A clean **Frontend / Backend** split of TradeSignal AI:
- **Frontend (Chrome Extension Side Panel)**: Watchlist, TradingView live snapshot reader, **"Ask AI Trader Agent"** prompt textbox, quick example prompts, live **Agent Reasoning Chain** display, tool schema viewer, and full conversation history inspector. Contains **zero LLM code** and never touches `GEMINI_API_KEY`.
- **Backend (Python stdlib HTTP server, `backend/`)**: Loads `GEMINI_API_KEY` from `.env`, registers 4 custom AI Trader tools, runs a multi-step agent loop modeled on the instructor-provided reference script [InstructorsCode/code5.py](InstructorsCode/code5.py) (full history carried across every iteration, HTTP 429 retry, robust JSON parser, plus `responseMimeType: "application/json"` and retry sanitization so the model cannot fabricate `Tool Result:` lines), and streams each step live as NDJSON to the Chrome Side Panel. Zero `pip install` needed.

---

## Architecture

The extension has **two distinct data paths** — one frontend-only for instant market snapshots, and one through the Python backend for all AI/agent reasoning:

```mermaid
flowchart LR
    subgraph FE["Chrome Extension (Frontend)"]
        UI["sidepanel.js"]
        BG["background.js"]
        CT["content.js\n(TradingView Tab DOM)"]
    end

    subgraph BE["Python Backend (127.0.0.1:8000)"]
        SRV["backend/server.py"]
        AGT["backend/agent.py"]
        CFG["backend/config.py"]
        TLS["backend/tools.py"]
        SRV --> AGT
        AGT --> CFG
        AGT --> TLS
    end

    subgraph EXT["External APIs"]
        TV["TradingView Scanner\n/ Binance API"]
        GEM["Gemini API"]
        GN["Google News RSS"]
        YF["Yahoo Finance API"]
    end

    %% Path 1: NO Python involved
    UI -- "1. Click ticker / Read TV Tab\n(NO Python)" --> BG
    BG -- "DOM read" --> CT
    BG -- "Market Snapshot\n(price, RSI, EMA)" --> TV

    %% Path 2: Goes through Python
    UI -- "2. Run Agent / Analyze Ticker\n(POST /api/agent/stream)" --> SRV
    AGT -- "LLM calls" --> GEM
    TLS -- "get_market_quote" --> TV
    TLS -- "get_stock_news" --> GN
    TLS -- "get_price_history" --> YF
```

### How the Two Paths Work

- **Path 1 — Live Market Snapshot (Frontend-only, NO Python):**  
  Clicking a watchlist chip or **Read TV Tab** runs purely inside Chrome (`sidepanel.js` → `background.js` → `content.js` + TradingView Scanner / Binance fallback). It works even when the Python backend is stopped and shows live price, `%` change, day high/low, RSI(14), EMA(20), and the **Open on TradingView** link.
- **Path 2 — AI Trader Agent Loop (Python Backend):**  
  Clicking **Run Agent Loop** or **Analyze Selected Ticker with Agent** streams NDJSON events from `backend/server.py` → `backend/agent.py` (which calls Gemini with full conversation history in a loop) and `backend/tools.py`:
  - `get_market_quote` → TradingView Scanner / Binance API *(lets the agent fetch quotes for any ticker, even ones not selected in the watchlist or when running via CLI)*
  - `get_stock_news` → Google News RSS
  - `get_price_history` → Yahoo Finance Chart API
  - `calculate_trade_metrics` → local safe Python AST evaluator (no external call)

> **What requires Python?** Any AI analysis, trade recommendation, news/history research, math calculation, and viewing the **Tools (4)** schema drawer (`GET /api/tools`).  
> **Note on `brokers/brokerAdapter.js` & `eval/`:** Carried over from Session 2 as reference/scaffolding. The Session 3 UI focuses on the live agent reasoning chain; Settings still stores broker preview credentials locally.

---

## Custom Tools (`backend/tools.py`)

| Tool | Purpose | Parameters | Helpful Error Handling |
|---|---|---|---|
| `get_market_quote` | Live price, day high/low, `%` change, volume, RSI(14), EMA(20), SMA(50) via TradingView Scanner (+ Binance fallback for crypto). | `symbol` (string, required) | Explains valid exchange prefixes (`NASDAQ:AAPL`, `NSE:RELIANCE`, `BINANCE:BTCUSDT`). |
| `get_stock_news` | Recent headlines with ISO dates (`YYYY-MM-DD`) via Google News RSS. | `symbol` (string, required), `limit` (int 1–15, default 5) | Validates ticker and `limit` range; reports fetch issues clearly. |
| `get_price_history` | Daily OHLCV prices & period return via Yahoo Finance Chart API. | `symbol` (string, required), `range_period` (`5d`/`1mo`/`3mo`/`6mo`, default `1mo`) | Validates period values and symbol mapping (`.NS` for NSE, `-USD` for crypto). |
| `calculate_trade_metrics` | Safe AST-validated math evaluator (`math.*`, `sum`, `pow`, `round`, `range`, list/generator expressions). | `expression` (string, required) | Rejects unsafe constructs; gives clear syntax/zero-division hints (e.g. use `**` not `^`). |

---

## Quick Start

### 1. Ensure `.env` has your Gemini API key
```powershell
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY=...
```

### 2. Start the Python backend
```powershell
python -m backend.server
```
It starts on `http://127.0.0.1:8000` (check status at `http://127.0.0.1:8000/api/health`).

You can also run the agent directly from the terminal (similar to [InstructorsCode/code5.py](InstructorsCode/code5.py)):
```powershell
python -m backend.agent "Fetch the live price and RSI for BTC, then calculate a 2:1 reward-to-risk target price assuming a 3% stop loss."
```

### 3. Load the Chrome Extension
1. Open Chrome → `chrome://extensions` → enable **Developer mode**.
2. If the **Session 2** unpacked extension (`v0.3.0`) is loaded, click **Remove** on it (so you don't end up with two TradeSignal AI icons — reloading it keeps pointing at Session 2).
3. Click **Load unpacked** and select this repository's `Session3_FirstAgentOrchestrationLoop/` folder.
4. Confirm it shows **TradeSignal AI - Agent Side Panel** (`v0.4.0`).
5. Click the toolbar icon — the header badge should turn green and show **Backend Online (4 tools)**.

---

## Example Prompts to Try

- **Multi-step research (Assignment 3):**  
  `Find recent news about NVDA and link each news date to the price movement on that date.`
- **Live quote + risk-reward math:**  
  `Fetch the live price and RSI for BTC, then calculate a 2:1 reward-to-risk target price assuming a 3% stop loss.`
- **Cross-ticker comparison:**  
  `Get live quotes for AAPL and MSFT and calculate which stock has the larger percentage move today.`

---

## Sample Live Agent Loop Result

Real end-to-end run against `POST /api/agent/run` (`gemini-3.5-flash-lite`, `2026-12-25`) after adding the single-JSON and retry-sanitization guardrails:

**Prompt:**
> `Analyze NASDAQ:AAPL using the Momentum Breakout strategy. Fetch recent news and the live quote, check risk-reward math for a BUY/SELL/HOLD trade setup, and give a clear recommendation with stop-loss and target.`

**Summary:** `completed` &bull; **4 iterations** &bull; **3 tool calls** &bull; **0 format retries** &bull; `9168 ms` total latency &bull; `8145` in / `628` out tokens &bull; `$0.004013` est. cost

| Iter | Action | Tool Call & Arguments | Tool Result (key fields) | LLM / Tool Latency |
|---:|---|---|---|---:|
| 1 | Tool Step | `get_market_quote({"symbol": "AAPL"})` | `price: 345.67`, `change_pct: 0.95`, `day_high: 345.83`, `day_low: 342.6005`, `volume: 12929640`, `rsi14: 53.05`, `ema20: 342.05`, `sma50: 345.69` | `1802 ms` / `366 ms` |
| 2 | Tool Step | `get_stock_news({"symbol": "AAPL", "limit": 5})` | 5 dated headlines (`2026-12-23` to `2026-12-25`) from Yahoo Finance, Barron's, Benzinga, Moomoo, The Motley Fool | `2099 ms` / `690 ms` |
| 3 | Tool Step | `calculate_trade_metrics({"expression": "round((345.67 - 342.05) / (345.67 * 0.01), 2)"})` | `{"result": 1.05}` | `2307 ms` / `1 ms` |
| 4 | Final Answer | *(Synthesized from all 3 real tool results)* | **BUY** @ ~$345.67, Stop-Loss **$342.00**, Target 1 **$365.00** | `2960 ms` / — |

**Final Answer (returned on Iteration 4):**
> ### Momentum Breakout Analysis: Apple Inc. (NASDAQ: AAPL)
> - **Live Market Quote & Technicals:** `$345.67` (`+0.95%`), Day Range `$342.60 - $345.83`, RSI(14) `53.05`, EMA20 `$342.05`, SMA50 `$345.69`, Volume `~12.93M`
> - **News Catalysts:** Yahoo Finance ("Toll Collector on the AI Highway," ~17% upside forecast) and Barron's (product-heavy 2027 outlook)
> - **Trade Setup:** **BUY** near **$345.67**, Stop Loss **$342.00** (below EMA20), Target 1 **$365.00**

---

## Agent Loop Guardrails (Beyond Instructor's `code5.py`)

In an earlier live test without JSON mode, `gemini-3.5-flash-lite` tried to fast-forward on Iteration 3 by emitting multiple JSON objects with fabricated `Tool Result:` lines in a single turn. [backend/agent.py](backend/agent.py) keeps the same loop structure as the instructor-provided [InstructorsCode/code5.py](InstructorsCode/code5.py) while adding three small safeguards:
1. `"responseMimeType": "application/json"` in `generationConfig` so Gemini outputs one JSON object per call.
2. Explicit system-prompt rules: **one tool per turn, stop after one JSON object, never write `Tool Result:` yourself**.
3. On `parse_error` / `format_error`, the malformed reply is **not** appended to `messages` so hallucinated tool outputs cannot leak into the next turn.

---

## Running Unit Tests

```powershell
python -m unittest discover -s tests -v
```

Currently **19/19** unit tests pass (covering all 4 tools & schemas, AST safety, symbol normalization, multi-step history accumulation, retry sanitization, unknown-tool/bad-arg recovery, manifest checks, and HTTP server endpoints).
