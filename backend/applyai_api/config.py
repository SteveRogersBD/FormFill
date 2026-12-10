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
        ALLOWED_ORIGINS={
            origin.strip()
            for origin in os.getenv("ALLOWED_ORIGINS", "").split(",")
            if origin.strip()
        },
        MAX_CONTENT_LENGTH=1024 * 1024,
    )
