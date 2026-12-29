import os
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask

BACKEND_DIR = Path(__file__).resolve().parents[1]


def daily_limit(name: str) -> int:
    raw = os.getenv(name, "").strip()
    return max(int(raw), 0) if raw else 0


def configure(app: Flask) -> None:
    load_dotenv(BACKEND_DIR / ".env.local")
    app.config.update(
        SUPABASE_URL=os.getenv("SUPABASE_URL", "").strip().rstrip("/"),
        SUPABASE_PUBLISHABLE_KEY=os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip(),
        SUPABASE_SECRET_KEY=os.getenv("SUPABASE_SECRET_KEY", "").strip(),
        OPENAI_API_KEY=os.getenv("OPENAI_API_KEY", "").strip(),
        OPENAI_MODEL=os.getenv("OPENAI_MODEL", "gpt-6-luna").strip(),
        OPENAI_DAILY_REQUEST_LIMIT=daily_limit("OPENAI_DAILY_REQUEST_LIMIT"),
        OPENAI_DAILY_TOKEN_LIMIT=daily_limit("OPENAI_DAILY_TOKEN_LIMIT"),
        OLLAMA_BASE_URL=os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").strip().rstrip("/"),
        OLLAMA_MODEL=os.getenv("OLLAMA_MODEL", "qwen3.5:4b").strip(),
        OLLAMA_NUM_CTX=int(os.getenv("OLLAMA_NUM_CTX", "65536")),
        OLLAMA_TIMEOUT=int(os.getenv("OLLAMA_TIMEOUT", "600")),
        OPENROUTER_BASE_URL=os.getenv(
            "OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"
        ).strip().rstrip("/"),
        OPENROUTER_API_KEY=os.getenv("OPENROUTER_API_KEY", "").strip(),
        OPENROUTER_MODEL=os.getenv("OPENROUTER_MODEL", "z-ai/glm-5.3:free").strip(),
        OPENROUTER_REASONING_EFFORT=os.getenv(
            "OPENROUTER_REASONING_EFFORT", "low"
        ).strip(),
        OPENROUTER_TIMEOUT=int(os.getenv("OPENROUTER_TIMEOUT", "300")),
        RESUME_PARSER_URL=os.getenv(
            "RESUME_PARSER_URL", "http://127.0.0.1:8091"
        ).strip().rstrip("/"),
        RESUME_BUILDER_URL=os.getenv(
            "RESUME_BUILDER_URL", "http://127.0.0.1:8092"
        ).strip().rstrip("/"),
        RESUME_SERVICE_TIMEOUT=int(os.getenv("RESUME_SERVICE_TIMEOUT", "180")),
        ALLOWED_ORIGINS={
            origin.strip()
            for origin in os.getenv("ALLOWED_ORIGINS", "").split(",")
            if origin.strip()
        },
        MAX_CONTENT_LENGTH=1024 * 1024,
    )
