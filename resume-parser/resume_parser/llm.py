import json
import re
from pathlib import Path

from .errors import ParserError
from .schema import ResumeValidationError, normalize_resume_document

RULES = Path(__file__).with_name("parse_rules.txt").read_text(encoding="utf-8").strip()
MAX_OUTPUT_TOKENS = 8_192
MODEL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,120}")
PROVIDERS = {"openai", "ollama"}


def choose_model(settings, requested: str = "") -> tuple[str, str]:
    wanted = (requested or "").strip() or settings.parser_model
    if not wanted:
        if settings.ollama_model:
            wanted = f"ollama:{settings.ollama_model}"
        else:
            wanted = f"openai:{settings.openai_model}"
    provider, separator, model = wanted.partition(":")
    model = model.strip()
    if (
        not separator
        or provider not in PROVIDERS
        or not MODEL_NAME.fullmatch(model)
    ):
        raise ParserError(
            400, "Use provider:model, for example openai:gpt-6-luna."
        )
    if provider == "openai" and not settings.openai_api_key:
        raise ParserError(503, "OpenAI is not configured for the parser.")
    if provider == "ollama" and (
        not settings.ollama_base_url or not settings.ollama_model
    ):
        raise ParserError(503, "Ollama is not configured for the parser.")
    return provider, model


def model_input(text: str, source_format: str) -> str:
    return json.dumps(
        {"source_format": source_format, "resume": text}, ensure_ascii=False
    )


def parse_model_json(raw: str) -> dict:
    try:
        payload = json.loads(raw)
    except (TypeError, ValueError):
        raise ParserError(502, "The model did not return valid JSON.") from None
    try:
        return normalize_resume_document(payload)
    except ResumeValidationError as error:
        raise ParserError(
            422, f"The parsed resume does not match the shared schema. {error}"
        ) from None
