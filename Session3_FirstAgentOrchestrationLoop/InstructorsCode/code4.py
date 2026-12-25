# Steps 5 and 6: robust parsing, then call the tool and feed the result back.
# Needs code3.py in the same folder (it holds the tools).
import json
import re
import time
from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

from code3 import tools

load_dotenv()
client = genai.Client()
MODEL = "gemini-3.5-flash-lite"

system_prompt = """You are a helpful AI agent that can use tools to answer questions.

You have access to the following tools:

1. calculate(expression: str) -> str
   Evaluate a mathematical expression. Example: calculate("2**10")

2. get_weather(city: str) -> str
   Get the current weather for a city. Example: get_weather("Mumbai")

3. search_notes(query: str) -> str
   Search through user's notes. Example: search_notes("meeting agenda")

You must respond in ONE of these two JSON formats:

If you need to use a tool:
{"tool_name": "<name>", "tool_arguments": {"<arg_name>": "<value>"}}

If you have the final answer:
{"answer": "<your final answer>"}

IMPORTANT: Respond with ONLY the JSON. No other text. No markdown. No code fences.
"""


def ask(prompt: str) -> str:
    """One LLM call. The free tier allows about 15 requests per minute,
    so on a rate-limit error (429) we wait and try again."""
    for attempt in range(4):
        try:
            response = client.models.generate_content(
                model=MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(system_instruction=system_prompt, temperature=0),
            )
            return response.text
        except errors.ClientError as e:
            if e.code != 429 or attempt == 3:
                raise
            match = re.search(r"retry in ([\d.]+)s", str(e))
            wait = float(match.group(1)) + 1 if match else 30
            print(f"Rate limit reached. Waiting {wait:.0f} seconds, then trying again...")
            time.sleep(wait)


def parse_llm_response(response_text: str) -> dict:
    """Parse the LLM's response, handling common formatting issues"""
    text = response_text.strip()

    # Remove markdown code fences if present
    if text.startswith("```"):
        lines = text.split("\n")
        lines = lines[1:-1] if lines[-1].strip() == "```" else lines[1:]
        text = "\n".join(lines).strip()
        if text.startswith("json"):
            text = text[4:].strip()

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        # Last resort: find a JSON object inside the text
        json_match = re.search(r"\{.*\}", text, re.DOTALL)
        if json_match:
            return json.loads(json_match.group())
        raise ValueError(f"Could not parse LLM response: {text}")


if __name__ == "__main__":
    # The parser handles messy replies (no LLM needed to prove it):
    print(parse_llm_response('```json\n{"tool_name": "calculate", "tool_arguments": {"expression": "2+2"}}\n```'))
    print(parse_llm_response('Sure! Here you go: {"answer": "4"}'))
    print()

    user_message = "What's the weather in Mumbai and is it hotter than 30 degrees?"
    conversation = f"User: {user_message}"

    # First LLM call
    reply = ask(conversation)
    parsed = parse_llm_response(reply)
    print(f"LLM says: {json.dumps(parsed, indent=2)}")

    if "tool_name" in parsed:
        tool_name = parsed["tool_name"]
        tool_args = parsed["tool_arguments"]

        # Call the tool
        tool_result = tools[tool_name](**tool_args)
        print(f"\nTool '{tool_name}' returned: {tool_result}")

        # Feed the result back to the LLM
        conversation += f"\n\nAssistant: {reply}"
        conversation += f"\n\nTool Result ({tool_name}): {tool_result}"
        conversation += "\n\nBased on the tool result, please provide your response."

        # Second LLM call
        reply2 = ask(conversation)
        parsed2 = parse_llm_response(reply2)
        print(f"\nLLM final response: {json.dumps(parsed2, indent=2)}")
