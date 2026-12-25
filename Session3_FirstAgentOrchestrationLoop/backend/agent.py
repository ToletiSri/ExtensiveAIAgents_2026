"""Agent orchestration loop (code5.py style):
  LLM decides -> tool executes -> result feeds back -> LLM decides again

Uses Python stdlib only (urllib.request) to call Google Gemini REST API,
keeps full conversation history across iterations, handles 429 retries,
and emits step-by-step trace events for the Chrome Side Panel UI.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

from backend.config import (
    DEFAULT_MAX_ITERATIONS,
    DEFAULT_MODEL,
    estimate_cost_usd,
    get_gemini_api_key,
)
from backend.tools import TOOLS, TOOL_REGISTRY


def build_system_prompt() -> str:
    """Build the agent system prompt directly from TOOL_REGISTRY schemas."""
    tool_docs = []
    for idx, tool in enumerate(TOOL_REGISTRY, start=1):
        params_json = json.dumps(tool["parameters"])
        tool_docs.append(
            f"{idx}. {tool['name']}\n"
            f"   Description: {tool['description']}\n"
            f"   Schema: {params_json}\n"
            f"   Example: {tool['example']}"
        )

    return (
        "You are TradeSignal AI, a helpful financial research and trading assistant agent "
        "that uses tools in a loop to answer questions accurately without hallucinating prices, "
        "dates, news, or math.\n\n"
        "You have access to the following tools:\n\n"
        + "\n\n".join(tool_docs)
        + "\n\n"
        "You must respond in ONE of these two JSON formats:\n\n"
        "If you need to use a tool:\n"
        '{"tool_name": "<name>", "tool_arguments": {"<arg_name>": "<value>"}, "thought": "<brief reason why you are calling this tool>"}\n\n'
        "If you have the final answer:\n"
        '{"answer": "<your clear, well-structured final answer>", "thought": "<brief summary of how tool results answer the query>"}\n\n'
        "IMPORTANT:\n"
        "- Respond with ONLY one single raw JSON object and STOP immediately. No markdown fences, no extra text.\n"
        "- NEVER write 'Tool Result:' yourself and NEVER fabricate or predict tool outputs. Wait for the Python backend to run the tool and return the real result.\n"
        "- NEVER guess live prices, historical prices, news headlines, or complex math — always call the appropriate tool.\n"
        "- Call only ONE tool per response. For multi-step questions (e.g., news + price movement + math), call tools one turn at a time.\n"
        "- If a tool returns an error, read the error message, adjust your arguments, and try again.\n"
        "- After receiving tool results, either call another tool or return your final answer."
    )


SYSTEM_PROMPT = build_system_prompt()


def parse_llm_response(text: str) -> dict[str, Any]:
    """Parse LLM JSON reply robustly (matches code5.py behavior)."""
    cleaned = str(text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.split("\n")
        lines = lines[1:-1] if lines and lines[-1].strip() == "```" else lines[1:]
        cleaned = "\n".join(lines).strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if not match:
            raise ValueError(f"Could not parse JSON from LLM response: {cleaned}")
        parsed = json.loads(match.group())

    if not isinstance(parsed, dict):
        raise ValueError(f"Expected JSON object from LLM, got {type(parsed).__name__}")
    return parsed


def format_history_prompt(messages: list[dict[str, str]]) -> str:
    """Serialize full conversation history into the prompt sent to Gemini."""
    parts = []
    for msg in messages:
        role = msg["role"]
        content = msg["content"]
        if role == "user":
            parts.append(f"User: {content}")
        elif role == "assistant":
            parts.append(f"Assistant: {content}")
        elif role == "tool":
            parts.append(f"Tool Result: {content}")
    return "\n\n".join(parts) + "\n\n"


def call_gemini_llm(
    prompt: str,
    model: str = DEFAULT_MODEL,
    api_key: str | None = None,
    system_prompt: str = SYSTEM_PROMPT,
    temperature: float = 0.0,
) -> dict[str, Any]:
    """One Gemini REST API call with automatic HTTP 429 retry (like code5.py)."""
    key = (api_key or get_gemini_api_key()).strip()
    if not key:
        raise RuntimeError(
            "Missing GEMINI_API_KEY. Set GEMINI_API_KEY in the project .env file "
            "or environment variable before starting the Python backend."
        )

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(key)}"
    )
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": 2048,
            "responseMimeType": "application/json",
        },
    }
    body = json.dumps(payload).encode("utf-8")

    for attempt in range(4):
        start = time.perf_counter()
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            latency_ms = int((time.perf_counter() - start) * 1000)

            candidates = data.get("candidates") or []
            text_parts = []
            if candidates:
                for part in candidates[0].get("content", {}).get("parts", []):
                    if isinstance(part.get("text"), str):
                        text_parts.append(part["text"])
            usage = data.get("usageMetadata") or {}
            return {
                "text": "".join(text_parts),
                "latency_ms": latency_ms,
                "input_tokens": int(usage.get("promptTokenCount") or 0),
                "output_tokens": int(usage.get("candidatesTokenCount") or 0),
            }
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            if e.code == 429 and attempt < 3:
                match = re.search(r"retry in ([\d.]+)s", err_body, re.IGNORECASE)
                wait = float(match.group(1)) + 1.0 if match else 20.0
                time.sleep(min(wait, 45.0))
                continue
            raise RuntimeError(f"Gemini API HTTP {e.code}: {err_body[:400]}") from e
        except urllib.error.URLError as e:
            raise RuntimeError(f"Network error calling Gemini API: {e.reason}") from e

    raise RuntimeError("Gemini API failed after rate-limit retries.")


def _safe_json_preview(raw: str) -> Any:
    try:
        return json.loads(raw)
    except Exception:
        return raw


def run_agent(
    user_query: str,
    *,
    model: str = DEFAULT_MODEL,
    max_iterations: int = DEFAULT_MAX_ITERATIONS,
    context: dict[str, Any] | None = None,
    llm_caller: Callable[..., dict[str, Any]] = call_gemini_llm,
    tool_map: dict[str, Callable[..., str]] = TOOLS,
    on_event: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Run the full multi-step agent loop and return the answer plus full trace."""
    query = str(user_query or "").strip()
    if not query:
        raise ValueError("user_query cannot be empty.")

    def emit(event: dict[str, Any]) -> None:
        if on_event is not None:
            on_event(event)

    # Optionally include active TradingView market snapshot context from the extension
    initial_content = query
    if context and isinstance(context, dict):
        snapshot_lines = []
        for k, v in context.items():
            if v is not None and v != "":
                snapshot_lines.append(f"- {k}: {v}")
        if snapshot_lines:
            initial_content = (
                f"{query}\n\n"
                "Optional context from the user's Chrome Side Panel (verify live data with tools if needed):\n"
                + "\n".join(snapshot_lines)
            )

    messages: list[dict[str, str]] = [{"role": "user", "content": initial_content}]
    steps: list[dict[str, Any]] = []
    total_input_tokens = 0
    total_output_tokens = 0
    total_latency_ms = 0
    tool_calls_count = 0
    final_answer: str | None = None
    status = "max_iterations_reached"

    emit(
        {
            "type": "start",
            "query": query,
            "model": model,
            "max_iterations": max_iterations,
            "available_tools": list(tool_map.keys()),
        }
    )

    for iteration in range(1, max_iterations + 1):
        prompt = format_history_prompt(messages)
        emit(
            {
                "type": "llm_call",
                "iteration": iteration,
                "message_count": len(messages),
                "prompt_chars": len(prompt),
            }
        )

        llm_result = llm_caller(prompt=prompt, model=model)
        response_text = llm_result.get("text", "")
        latency_ms = int(llm_result.get("latency_ms", 0))
        in_tok = int(llm_result.get("input_tokens", 0))
        out_tok = int(llm_result.get("output_tokens", 0))

        total_latency_ms += latency_ms
        total_input_tokens += in_tok
        total_output_tokens += out_tok

        # Parse LLM response
        try:
            parsed = parse_llm_response(response_text)
        except (ValueError, json.JSONDecodeError) as e:
            step = {
                "iteration": iteration,
                "kind": "parse_error",
                "llm_raw": response_text,
                "error": str(e),
                "latency_ms": latency_ms,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
            }
            steps.append(step)
            emit({"type": "retry", **step})
            # Do not keep malformed/hallucinated replies (e.g. fake "Tool Result:" lines)
            # in history, so the model cannot copy fabricated outputs on the next turn.
            messages.append(
                {
                    "role": "user",
                    "content": (
                        f"Your previous reply could not be parsed as a single JSON object ({e}). "
                        "Do NOT write 'Tool Result:' yourself and do NOT output multiple JSON objects. "
                        'Respond with ONLY one JSON object: either {"tool_name": ..., "tool_arguments": {...}} '
                        'or {"answer": "..."}.'
                    ),
                }
            )
            continue

        thought = parsed.get("thought", "")

        # Final answer?
        if "answer" in parsed:
            final_answer = str(parsed["answer"])
            step = {
                "iteration": iteration,
                "kind": "final_answer",
                "thought": thought,
                "answer": final_answer,
                "llm_raw": response_text,
                "latency_ms": latency_ms,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
            }
            steps.append(step)
            messages.append({"role": "assistant", "content": response_text})
            status = "completed"
            emit({"type": "llm_response", **step})
            break

        # Tool call?
        if "tool_name" in parsed:
            tool_name = str(parsed["tool_name"]).strip()
            tool_args = parsed.get("tool_arguments")
            if not isinstance(tool_args, dict):
                tool_args = {}

            tool_calls_count += 1
            messages.append({"role": "assistant", "content": response_text})

            emit(
                {
                    "type": "tool_call",
                    "iteration": iteration,
                    "thought": thought,
                    "tool_name": tool_name,
                    "tool_arguments": tool_args,
                    "llm_raw": response_text,
                    "latency_ms": latency_ms,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                }
            )

            t_start = time.perf_counter()
            if tool_name not in tool_map:
                tool_result_str = json.dumps(
                    {
                        "error": (
                            f"Unknown tool '{tool_name}'. "
                            f"Available tools: {', '.join(tool_map.keys())}."
                        )
                    }
                )
            else:
                try:
                    tool_result_str = tool_map[tool_name](**tool_args)
                except TypeError as e:
                    tool_result_str = json.dumps(
                        {
                            "error": (
                                f"Bad arguments for tool '{tool_name}': {e}. "
                                "Check the tool schema and retry with the exact parameter names."
                            )
                        }
                    )
                except Exception as e:
                    tool_result_str = json.dumps(
                        {"error": f"Tool '{tool_name}' failed unexpectedly: {e}."}
                    )

            tool_duration_ms = int((time.perf_counter() - t_start) * 1000)
            parsed_tool_result = _safe_json_preview(tool_result_str)
            is_error = (
                isinstance(parsed_tool_result, dict) and "error" in parsed_tool_result
            )

            messages.append({"role": "tool", "content": tool_result_str})

            step = {
                "iteration": iteration,
                "kind": "tool_step",
                "thought": thought,
                "tool_name": tool_name,
                "tool_arguments": tool_args,
                "tool_result": parsed_tool_result,
                "tool_result_raw": tool_result_str,
                "is_error": is_error,
                "llm_raw": response_text,
                "latency_ms": latency_ms,
                "tool_duration_ms": tool_duration_ms,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
            }
            steps.append(step)
            emit({"type": "tool_result", **step})
            continue

        # Unexpected JSON shape (neither tool_name nor answer)
        step = {
            "iteration": iteration,
            "kind": "format_error",
            "llm_raw": response_text,
            "error": 'JSON must include either "tool_name" (with "tool_arguments") or "answer".',
            "latency_ms": latency_ms,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
        }
        steps.append(step)
        emit({"type": "retry", **step})
        messages.append(
            {
                "role": "user",
                "content": (
                    "Your previous reply was missing the required keys. "
                    'Respond ONLY with one JSON object containing either {"tool_name": ..., "tool_arguments": {...}} '
                    'or {"answer": "..."}.'
                ),
            }
        )

    total_cost_usd = estimate_cost_usd(model, total_input_tokens, total_output_tokens)
    result = {
        "status": status,
        "query": query,
        "model": model,
        "answer": final_answer
        or "Max iterations reached. The agent could not finish the task within the step limit.",
        "iterations": len(steps),
        "tool_calls": tool_calls_count,
        "total_latency_ms": total_latency_ms,
        "input_tokens": total_input_tokens,
        "output_tokens": total_output_tokens,
        "estimated_cost_usd": round(total_cost_usd, 6),
        "steps": steps,
        "messages": messages,
    }
    emit({"type": "final", **result})
    return result


if __name__ == "__main__":
    cli_query = (
        " ".join(sys.argv[1:])
        if len(sys.argv) > 1
        else "Calculate the sum of exponential values of the first 6 Fibonacci numbers"
    )
    print(f"\nRunning TradeSignal AI Agent for: {cli_query}\n")

    def _print_event(ev: dict[str, Any]) -> None:
        et = ev["type"]
        if et == "tool_call":
            print(f"[Iter {ev['iteration']}] Tool Call: {ev['tool_name']}({ev['tool_arguments']})")
        elif et == "tool_result":
            preview = str(ev["tool_result_raw"])[:280]
            print(f"[Iter {ev['iteration']}] Tool Result ({ev['tool_duration_ms']}ms): {preview}")
        elif et == "retry":
            print(f"[Iter {ev['iteration']}] Retry: {ev.get('error')}")
        elif et == "final":
            print(f"\n=== Final Answer ({ev['iterations']} iterations, {ev['tool_calls']} tool calls) ===")
            print(ev["answer"])

    run_agent(cli_query, on_event=_print_event)
