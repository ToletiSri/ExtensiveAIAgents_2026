# TradeSignal AI — Chrome Trading Bot Extension (Assignment 2)

A Manifest V3 Chrome Extension (Side Panel) that connects **TradingView** live stock & crypto quotes to **streaming Google Gemini** models, enforces a clean **Quote + Trade Signal JSON Schema** with **automatic 1-retry error feedback**, lets users customize their **Watchlist**, and includes **Settings** for `.env` API key loading, model/strategy selection, and **Zerodha Kite / Groww** broker account connection UI.

---

## Features Implemented

1. **Editable Watchlist (Add & Remove)**
   - Starts with **7 famous stocks** (`AAPL`, `NVDA`, `MSFT`, `TSLA`, `AMZN`, `RELIANCE`, `TCS`) and **4 top cryptocurrencies** (`BTC`, `SOL`, `BNB`, `ETH`).
   - Add any ticker (`NASDAQ`, `NYSE`, `NSE`, or `BINANCE` crypto) or remove tickers with `×`; persisted in `chrome.storage.local` with a **Reset** button.
2. **TradingView Integration & Market Snapshot**
   - Clicking a ticker opens/syncs its TradingView symbol page, reads live DOM prices via `content.js`, and enriches quotes with TradingView Scanner technicals (`RSI(14)`, `EMA(20)`, `SMA(50)`, `dayHigh`, `dayLow`, volume) plus Binance fallback for crypto.
   - **Read TV Tab** pulls the symbol and price from whichever TradingView tab is active.
3. **Clean Main Panel + Settings Hub**
   - Strategy, Gemini Model (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash`), and **Broker Account Connection** (`Paper Trading`, `Zerodha Kite`, `Groww` frontend connect/disconnect flow) live neatly inside **Settings**.
   - **`.env` Support**: Automatically loads `GEMINI_API_KEY` from a local `.env` file in the extension root (see `.env.example`), with an optional override field in Settings.
4. **Streaming Gemini JSON + Schema Validation & 1-Retry**
   - Real-time SSE token streaming (`llmClient.js`) targeting the Quote + Trade Signal schema:
     ```json
     {
       "symbol": "AAPL",
       "assetType": "stock",
       "currentPrice": 228.5,
       "dayHigh": 229.8,
       "dayLow": 225.1,
       "currentTime": "2026-12-13T12:00:00Z",
       "action": "BUY",
       "stopLoss": 222.0,
       "targetPrice": 241.0,
       "confidence": 0.82,
       "reason": "Momentum continuation above EMA(20) with healthy volume."
     }
     ```
   - Validates every reply in `shared/schema.js` (JSON syntax, no markdown fences, types, `dayHigh >= dayLow`, and `BUY`/`SELL` `stopLoss` & `targetPrice` invariants). Automatically retries **once** with the validation error message on failure.

---

## Installation (Chrome Unpacked Extension)

1. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY`:
   ```powershell
   Copy-Item .env.example .env
   ```
   *(Or paste your key in the extension's **Settings** panel.)*
2. Open Chrome -> `chrome://extensions` -> enable **Developer mode**.
3. Click **Load unpacked** and select `d:\SRT_Courses\TSAI\EAG_v4\Session2_LLMIntegrationIntoApp`.
4. Click the **TradeSignal AI** toolbar icon to open the Side Panel.

---

## Running the Baseline Benchmark (2 Gemini Models, 1 Key)

[eval/run_benchmark.py](eval/run_benchmark.py) automatically reads `GEMINI_API_KEY` from `.env` (or `$env:GEMINI_API_KEY`) and benchmarks two Gemini models across the 10 snapshots in [eval/baseline_tasks.json](eval/baseline_tasks.json):

```powershell
python eval/run_benchmark.py --models gemini-3.5-flash-lite gemini-3.8-flash
```

---

## Assignment 2 Benchmark Results Table

> **Status:** Completed live API run on 2026-12-18 against the 10-task baseline set ([eval/baseline_tasks.json](eval/baseline_tasks.json)); detailed per-task output saved in `eval/results.json`.

| Model | Tasks | Final Success Rate | 1st-Try Valid-JSON Rate | Avg Latency (ms) | P95 Latency (ms) | Total Cost (USD) |
|---|---:|---:|---:|---:|---:|---:|
| `gemini-3.5-flash-lite` | 10 | 90.0% | 90.0% | 5212.5 | 8036 | $0.006688 |
| `gemini-3.8-flash` | 10 | 100.0% | 100.0% | 21069.4 | 43215 | $0.010897 |

*Takeaway:* `gemini-3.5-flash-lite` was ~4× faster (`5.2s` vs `21.1s` avg) and ~39% cheaper (`$0.006688` vs `$0.010897`), with 1 JSON syntax failure on `task_07_btc_breakout` (both initial and retry), while `gemini-3.8-flash` achieved `100.0%` valid JSON and schema compliance on the first attempt across all 10 tasks.

---

## Running Unit Tests

```powershell
python -m unittest discover -s tests -v
```
