# Steps 2 and 4: a system prompt that makes the LLM behave like an agent,
# then check that it answers in the JSON format we asked for.
import json
from dotenv import load_dotenv
from google import genai
from google.genai import types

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

user_message = "What is the weather in Mumbai?"

response = client.models.generate_content(
    model=MODEL,
    contents=f"User: {user_message}",
    config=types.GenerateContentConfig(system_instruction=system_prompt, temperature=0),
)

print("Raw LLM response:")
print(response.text)
print()

try:
    parsed = json.loads(response.text)
    print("Parsed successfully!")
    print(json.dumps(parsed, indent=2))
except json.JSONDecodeError as e:
    print(f"Failed to parse: {e}")
    print("This is why we need robust parsing!")
