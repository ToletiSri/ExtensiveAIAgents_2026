# Step 3: Tools are plain Python functions. Test them WITHOUT any LLM first.
import json
import math


def calculate(expression: str) -> str:
    """Evaluate a mathematical expression safely"""
    try:
        allowed_names = {"math": math, "abs": abs, "round": round, "pow": pow, "sum": sum, "range": range}
        result = eval(expression, {"__builtins__": {}, **allowed_names})
        return json.dumps({"result": str(result)})
    except Exception as e:
        return json.dumps({"error": str(e)})


def get_weather(city: str) -> str:
    """Get current weather for a city (simulated for now)"""
    weather_data = {
        "Mumbai": "32°C, Humid, Partly Cloudy",
        "Delhi": "28°C, Clear Sky",
        "London": "15°C, Rainy",
        "New York": "22°C, Sunny",
        "Tokyo": "26°C, Windy",
    }
    weather = weather_data.get(city, f"Weather data not available for {city}")
    return json.dumps({"weather": weather})


def search_notes(query: str) -> str:
    """Search through user's notes (simulated)"""
    notes = [
        {"title": "Meeting Agenda", "content": "Discuss Q3 targets, review agent architecture"},
        {"title": "Shopping List", "content": "Milk, eggs, bread, coffee"},
        {"title": "Project Ideas", "content": "Build a stock monitoring agent, voice assistant"},
    ]
    results = [
        n for n in notes
        if query.lower() in n["title"].lower() or query.lower() in n["content"].lower()
    ]
    return json.dumps({"results": results if results else "No notes found matching your query"})


# The tool registry: name -> function
tools = {
    "calculate": calculate,
    "get_weather": get_weather,
    "search_notes": search_notes,
}

if __name__ == "__main__":
    print(tools["calculate"]("2**10 + math.sqrt(144)"))
    print(tools["get_weather"]("Mumbai"))
    print(tools["search_notes"]("project"))
    print(tools["calculate"]("2 +"))          # a failure becomes a message, not a crash
    print(tools["get_weather"]("Atlantis"))
