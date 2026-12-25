import json
import math
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend import agent, server, tools  # noqa: E402


class TestToolsAndSchemas(unittest.TestCase):
    def test_at_least_three_tools_with_schemas(self):
        schemas = tools.get_public_tool_schemas()
        self.assertGreaterEqual(len(schemas), 4)
        names = {s["name"] for s in schemas}
        self.assertEqual(
            names,
            {"get_market_quote", "get_stock_news", "get_price_history", "calculate_trade_metrics"},
        )
        for s in schemas:
            self.assertTrue(s["description"])
            self.assertEqual(s["parameters"]["type"], "object")
            self.assertTrue(s["parameters"]["required"])

    def test_symbol_normalization(self):
        self.assertEqual(tools._normalize_symbol("AAPL")["tv_symbol"], "NASDAQ:AAPL")
        self.assertEqual(tools._normalize_symbol("RELIANCE")["yahoo_symbol"], "RELIANCE.NS")
        self.assertEqual(tools._normalize_symbol("BTC")["tv_symbol"], "BINANCE:BTCUSDT")
        self.assertEqual(tools._normalize_symbol("BTC")["yahoo_symbol"], "BTC-USD")
        self.assertEqual(tools._normalize_symbol("NSE:INFY")["currency"], "INR")
        with self.assertRaises(ValueError) as ctx:
            tools._normalize_symbol("")
        self.assertIn("cannot be empty", str(ctx.exception))

    def test_calculate_trade_metrics_fibonacci_exp_sum(self):
        raw = tools.calculate_trade_metrics("sum(math.exp(x) for x in [0, 1, 1, 2, 3, 5])")
        data = json.loads(raw)
        expected = round(sum(math.exp(x) for x in [0, 1, 1, 2, 3, 5]), 6)
        self.assertAlmostEqual(data["result"], expected, places=5)

    def test_calculate_trade_metrics_helpful_errors(self):
        # Empty expression
        err1 = json.loads(tools.calculate_trade_metrics(""))["error"]
        self.assertIn("cannot be empty", err1)

        # Zero division
        err2 = json.loads(tools.calculate_trade_metrics("10 / (5 - 5)"))["error"]
        self.assertIn("Division by zero", err2)

        # Unsafe construct blocked
        err3 = json.loads(tools.calculate_trade_metrics("__import__('os').system('echo hi')"))["error"]
        self.assertTrue("Disallowed" in err3 or "Attribute" in err3)

    def test_news_and_history_validation_errors(self):
        bad_limit = json.loads(tools.get_stock_news("NVDA", limit=99))
        self.assertIn("error", bad_limit)
        self.assertIn("between 1 and 15", bad_limit["error"])

        bad_period = json.loads(tools.get_price_history("AAPL", range_period="10y"))
        self.assertIn("error", bad_period)
        self.assertIn("5d, 1mo, 3mo, 6mo", bad_period["error"])

        empty_quote = json.loads(tools.get_market_quote("   "))
        self.assertIn("error", empty_quote)
        self.assertIn("cannot be empty", empty_quote["error"])


class TestAgentLoop(unittest.TestCase):
    def test_parse_llm_response_variants(self):
        self.assertEqual(
            agent.parse_llm_response('{"answer": "ok"}'),
            {"answer": "ok"},
        )
        self.assertEqual(
            agent.parse_llm_response('```json\n{"tool_name": "get_market_quote", "tool_arguments": {"symbol": "AAPL"}}\n```'),
            {"tool_name": "get_market_quote", "tool_arguments": {"symbol": "AAPL"}},
        )
        self.assertEqual(
            agent.parse_llm_response('Sure! {"answer": "done"}'),
            {"answer": "done"},
        )

    def test_multi_step_loop_carries_full_history(self):
        seen_prompts = []
        events = []

        def fake_llm(prompt, model):
            seen_prompts.append(prompt)
            if len(seen_prompts) == 1:
                return {
                    "text": json.dumps(
                        {
                            "tool_name": "fake_news",
                            "tool_arguments": {"symbol": "NVDA"},
                            "thought": "Need news dates first.",
                        }
                    ),
                    "latency_ms": 100,
                    "input_tokens": 50,
                    "output_tokens": 20,
                }
            if len(seen_prompts) == 2:
                return {
                    "text": json.dumps(
                        {
                            "tool_name": "fake_prices",
                            "tool_arguments": {"symbol": "NVDA"},
                            "thought": "Now fetch prices for those dates.",
                        }
                    ),
                    "latency_ms": 120,
                    "input_tokens": 80,
                    "output_tokens": 22,
                }
            return {
                "text": json.dumps(
                    {
                        "answer": "On 2026-12-10 NVDA rose +3.1% after earnings beat.",
                        "thought": "Matched news date to price move.",
                    }
                ),
                "latency_ms": 90,
                "input_tokens": 110,
                "output_tokens": 25,
            }

        fake_tools = {
            "fake_news": lambda symbol: json.dumps({"symbol": symbol, "date": "2026-12-10", "title": "NVDA beats"}),
            "fake_prices": lambda symbol: json.dumps({"symbol": symbol, "date": "2026-12-10", "change_pct": 3.1}),
        }

        result = agent.run_agent(
            "Link NVDA news to price moves",
            llm_caller=fake_llm,
            tool_map=fake_tools,
            on_event=events.append,
        )

        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["iterations"], 3)
        self.assertEqual(result["tool_calls"], 2)
        self.assertEqual(len(seen_prompts), 3)
        # Verify full conversation history accumulates across iterations
        self.assertIn("NVDA beats", seen_prompts[1])
        self.assertIn("NVDA beats", seen_prompts[2])
        self.assertIn("3.1", seen_prompts[2])
        self.assertIn("start", [e["type"] for e in events])
        self.assertIn("tool_call", [e["type"] for e in events])
        self.assertIn("tool_result", [e["type"] for e in events])
        self.assertIn("final", [e["type"] for e in events])

    def test_unknown_tool_and_bad_args_recovery(self):
        calls = 0

        def fake_llm(prompt, model):
            nonlocal calls
            calls += 1
            if calls == 1:
                return {"text": '{"tool_name": "nonexistent", "tool_arguments": {}}', "latency_ms": 10, "input_tokens": 10, "output_tokens": 5}
            if calls == 2:
                return {"text": '{"tool_name": "calculate_trade_metrics", "tool_arguments": {"wrong_arg": "1+1"}}', "latency_ms": 10, "input_tokens": 15, "output_tokens": 5}
            return {"text": '{"answer": "Recovered cleanly"}', "latency_ms": 10, "input_tokens": 20, "output_tokens": 5}

        res = agent.run_agent("Test error handling", llm_caller=fake_llm)
        self.assertEqual(res["status"], "completed")
        self.assertTrue(res["steps"][0]["is_error"])
        self.assertIn("Unknown tool", res["steps"][0]["tool_result"]["error"])
        self.assertTrue(res["steps"][1]["is_error"])
        self.assertIn("Bad arguments", res["steps"][1]["tool_result"]["error"])

    def test_parse_retry_drops_hallucinated_tool_result(self):
        seen_prompts = []

        def fake_llm(prompt, model):
            seen_prompts.append(prompt)
            if len(seen_prompts) == 1:
                return {
                    "text": (
                        '{"tool_name": "calculate_trade_metrics", "tool_arguments": {"expression": "2+2"}}\n\n'
                        'Tool Result: {"result": 999}\n\n'
                        '{"answer": "FAKE_999"}'
                    ),
                    "latency_ms": 20,
                    "input_tokens": 10,
                    "output_tokens": 10,
                }
            return {
                "text": '{"answer": "Real answer"}',
                "latency_ms": 15,
                "input_tokens": 12,
                "output_tokens": 8,
            }

        res = agent.run_agent("Compute 2+2", llm_caller=fake_llm)
        self.assertEqual(res["status"], "completed")
        self.assertEqual(res["steps"][0]["kind"], "parse_error")
        self.assertNotIn("FAKE_999", seen_prompts[1])
        self.assertNotIn('"result": 999', seen_prompts[1])
        self.assertIn("Do NOT write 'Tool Result:' yourself", seen_prompts[1])

    def test_manifest_has_no_gemini_host_permission(self):
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
        perms = manifest["host_permissions"]
        self.assertNotIn("https://generativelanguage.googleapis.com/*", perms)
        self.assertIn("http://127.0.0.1:8000/*", perms)
        # Ensure legacy JS LLM files are gone
        self.assertFalse((ROOT / "llmClient.js").exists())
        self.assertFalse((ROOT / "shared" / "schema.js").exists())


class TestBackendHttpServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.create_server("127.0.0.1", 0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def test_health_and_tools_endpoints(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health") as resp:
            health = json.loads(resp.read().decode("utf-8"))
        self.assertTrue(health["ok"])
        self.assertEqual(health["tools_count"], 4)
        self.assertNotIn("GEMINI_API_KEY", json.dumps(health))

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/tools") as resp:
            data = json.loads(resp.read().decode("utf-8"))
        self.assertTrue(data["ok"])
        self.assertEqual(len(data["tools"]), 4)

    def test_agent_run_requires_query(self):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/agent/run",
            data=json.dumps({"query": ""}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req)
        self.assertEqual(ctx.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
