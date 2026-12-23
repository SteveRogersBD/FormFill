import os
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask

BACKEND_DIR = Path(__file__).resolve().parents[1]


def configure(app: Flask) -> None:
    load_dotenv(BACKEND_DIR / ".env.local")
    app.config.update(
        SUPABASE_URL=os.getenv("SUPABASE_URL", "").strip().rstrip("/"),
        SUPABASE_PUBLISHABLE_KEY=os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip(),
        SUPABASE_SECRET_KEY=os.getenv("SUPABASE_SECRET_KEY", "").strip(),
        OPENAI_API_KEY=os.getenv("OPENAI_API_KEY", "").strip(),
        OPENAI_MODEL=os.getenv("OPENAI_MODEL", "gpt-6.2-sol").strip(),
        OPENAI_DAILY_REQUEST_LIMIT=int(os.getenv("OPENAI_DAILY_REQUEST_LIMIT", "30")),
        OPENAI_DAILY_TOKEN_LIMIT=int(os.getenv("OPENAI_DAILY_TOKEN_LIMIT", "600000")),
        OLLAMA_BASE_URL=os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").strip().rstrip("/"),
        OLLAMA_MODEL=os.getenv("OLLAMA_MODEL", "qwen3.5:9b").strip(),
        OLLAMA_NUM_CTX=int(os.getenv("OLLAMA_NUM_CTX", "65536")),
        OLLAMA_TIMEOUT=int(os.getenv("OLLAMA_TIMEOUT", "600")),
        OLLAMA_DAILY_REQUEST_LIMIT=int(os.getenv("OLLAMA_DAILY_REQUEST_LIMIT", "1000")),
        OLLAMA_DAILY_TOKEN_LIMIT=int(os.getenv("OLLAMA_DAILY_TOKEN_LIMIT", "50000000")),
        ALLOWED_ORIGINS={
            origin.strip()
            for origin in os.getenv("ALLOWED_ORIGINS", "").split(",")
            if origin.strip()
        },
        MAX_CONTENT_LENGTH=1024 * 1024,
    )
