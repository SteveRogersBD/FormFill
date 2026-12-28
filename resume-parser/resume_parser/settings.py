import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

SERVICE_DIR = Path(__file__).resolve().parents[1]
BACKEND_ENV = SERVICE_DIR.parent / "backend" / ".env.local"


def load_environment() -> None:
    load_dotenv(SERVICE_DIR / ".env.local")
    load_dotenv(BACKEND_ENV)


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    timeout: float
    parser_model: str
    openai_api_key: str
    openai_model: str
    ollama_base_url: str
    ollama_model: str
    ollama_num_ctx: int

    @classmethod
    def from_env(cls) -> "Settings":
        load_environment()
        return cls(
            host=os.getenv("PARSER_HOST", "127.0.0.1").strip() or "127.0.0.1",
            port=int(os.getenv("PORT", "8091")),
            timeout=float(os.getenv("PARSER_TIMEOUT", "120")),
            parser_model=os.getenv("PARSER_MODEL", "").strip(),
            openai_api_key=os.getenv("OPENAI_API_KEY", "").strip(),
            openai_model=os.getenv("OPENAI_MODEL", "gpt-6-luna").strip(),
            ollama_base_url=os.getenv(
                "OLLAMA_BASE_URL", "http://127.0.0.1:11434"
            ).strip().rstrip("/"),
            ollama_model=os.getenv("OLLAMA_MODEL", "qwen3.5:4b").strip(),
            ollama_num_ctx=int(os.getenv("OLLAMA_NUM_CTX", "65536")),
        )
