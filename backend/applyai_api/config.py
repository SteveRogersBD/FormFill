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
        ALLOWED_ORIGINS={
            origin.strip()
            for origin in os.getenv("ALLOWED_ORIGINS", "").split(",")
            if origin.strip()
        },
        MAX_CONTENT_LENGTH=1024 * 1024,
    )
