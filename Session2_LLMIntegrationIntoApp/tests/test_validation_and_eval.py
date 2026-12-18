import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "eval"))

import run_benchmark as rb  # noqa: E402


VALID_BUY_PAYLOAD = {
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
    "reason": "Price broke above resistance with healthy volume.",
}


class TestSchemaAndBenchmark(unittest.TestCase):
    def test_valid_buy_signal(self):
        ok, data, err = rb.validate_trade_signal(json.dumps(VALID_BUY_PAYLOAD), "stock")
        self.assertTrue(ok, f"Expected valid payload, got error: {err}")
        self.assertEqual(data["symbol"], "AAPL")

    def test_rejects_markdown_fences(self):
        wrapped = f"```json\n{json.dumps(VALID_BUY_PAYLOAD)}\n```"
        ok, _, err = rb.validate_trade_signal(wrapped, "stock")
        self.assertFalse(ok)
        self.assertIn("markdown code fences", err)

    def test_rejects_invalid_stop_loss_for_buy(self):
        bad = dict(VALID_BUY_PAYLOAD, stopLoss=235.0)
        ok, _, err = rb.validate_trade_signal(json.dumps(bad), "stock")
        self.assertFalse(ok)
        self.assertIn("stopLoss", err)

    def test_rejects_day_high_below_day_low(self):
        bad = dict(VALID_BUY_PAYLOAD, dayHigh=220.0, dayLow=225.0)
        ok, _, err = rb.validate_trade_signal(json.dumps(bad), "stock")
        self.assertFalse(ok)
        self.assertIn("dayHigh", err)

    def test_baseline_tasks_structure(self):
        tasks = json.loads((ROOT / "eval" / "baseline_tasks.json").read_text(encoding="utf-8"))
        self.assertEqual(len(tasks), 10)
        symbols = {t["marketData"]["symbol"] for t in tasks}
        self.assertTrue({"AAPL", "NVDA", "BTC", "SOL", "BNB", "RELIANCE"}.issubset(symbols))

    def test_evaluate_model_retries_once_with_error_message(self):
        tasks = json.loads((ROOT / "eval" / "baseline_tasks.json").read_text(encoding="utf-8"))[:2]
        seen_prompts = []

        def fake_caller(model_id, prompt):
            seen_prompts.append(prompt)
            if len(seen_prompts) == 1:
                return {"text": "```json\n{}\n```", "in_tokens": 200, "out_tokens": 20, "latency_ms": 300}
            if len(seen_prompts) == 2:
                return {"text": json.dumps(VALID_BUY_PAYLOAD), "in_tokens": 350, "out_tokens": 110, "latency_ms": 400}
            payload2 = dict(
                VALID_BUY_PAYLOAD,
                symbol="NVDA",
                currentPrice=138.2,
                dayHigh=139.5,
                dayLow=134.0,
                stopLoss=132.0,
                targetPrice=148.0,
            )
            return {"text": json.dumps(payload2), "in_tokens": 210, "out_tokens": 105, "latency_ms": 250}

        summary = rb.evaluate_model("gemini-3.5-flash-lite", tasks, caller=fake_caller)
        self.assertEqual(summary["tasks"], 2)
        self.assertEqual(summary["first_valid_json_pct"], 50.0)
        self.assertEqual(summary["success_rate_pct"], 100.0)
        self.assertEqual(len(seen_prompts), 3)
        self.assertIn("markdown code fences", seen_prompts[1])
        self.assertGreater(summary["total_cost_usd"], 0)

    def test_manifest_assets_and_dom_ids(self):
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
        asset_paths = [
            manifest["side_panel"]["default_path"],
            manifest["background"]["service_worker"],
            *manifest["icons"].values(),
            *manifest["content_scripts"][0]["js"],
        ]
        for rel in asset_paths:
            self.assertTrue((ROOT / rel).exists(), f"Missing manifest asset: {rel}")

        html = (ROOT / "sidepanel.html").read_text(encoding="utf-8")
        js = (ROOT / "sidepanel.js").read_text(encoding="utf-8")
        html_ids = set(re.findall(r'id="([^"]+)"', html))
        js_ids = set(re.findall(r"getElementById\('([^']+)'\)", js))
        self.assertTrue(js_ids, "Expected DOM ID lookups in sidepanel.js")
        missing = js_ids - html_ids
        self.assertFalse(missing, f"Missing DOM IDs in sidepanel.html: {missing}")


if __name__ == "__main__":
    unittest.main()
