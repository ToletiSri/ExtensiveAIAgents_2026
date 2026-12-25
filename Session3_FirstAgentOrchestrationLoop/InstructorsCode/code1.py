# Step 1: Talk to an LLM
# Setup (once):  pip install google-genai python-dotenv
# Put your key in a file named .env next to this script:  GEMINI_API_KEY=your-key-here
from dotenv import load_dotenv
from google import genai

load_dotenv()                      # reads GEMINI_API_KEY from .env
client = genai.Client()            # finds the key in the environment
MODEL = "gemini-3.5-flash-lite"

response = client.models.generate_content(
    model=MODEL, contents="What is 2 raised to the power of 10?"
)
print(response.text)

print("-" * 40)

# The LLM does not know the real world right now. Watch it guess.
response = client.models.generate_content(
    model=MODEL, contents="What is the current temperature in Mumbai?"
)
print(response.text)
