import json
import re
from pathlib import Path

import httpx
from openai import APIError as OpenAIError
from openai import APITimeoutError, OpenAI, RateLimitError

from .errors import ParserError
from .schema import SCHEMA, ResumeValidationError, normalize_resume_document
from .settings import Settings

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


def openai_parse(
    settings, model: str, text: str, source_format: str
) -> dict:
    try:
        with OpenAI(
            api_key=settings.openai_api_key,
            timeout=settings.timeout,
            max_retries=0,
        ) as client:
            response = client.responses.create(
                model=model,
                instructions=RULES,
                input=model_input(text, source_format),
                max_output_tokens=MAX_OUTPUT_TOKENS,
                store=False,
                text={
                    "format": {
                        "type": "json_schema",
                        "name": "resume_sections",
                        "strict": True,
                        "schema": SCHEMA,
                    }
                },
            )
    except APITimeoutError:
        raise ParserError(504, "OpenAI timed out while parsing the resume.") from None
    except RateLimitError:
        raise ParserError(
            429, "OpenAI rate or credit limits prevented parsing."
        ) from None
    except OpenAIError:
        raise ParserError(502, "OpenAI could not parse the resume.") from None
    if response.status != "completed":
        raise ParserError(422, "OpenAI did not return a complete resume.")
    return parse_model_json(response.output_text)


def ollama_parse(
    settings, model: str, text: str, source_format: str
) -> dict:
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": RULES},
            {"role": "user", "content": model_input(text, source_format)},
        ],
        "stream": False,
        "think": False,
        "format": SCHEMA,
        "options": {
            "num_ctx": settings.ollama_num_ctx,
            "num_predict": MAX_OUTPUT_TOKENS,
        },
    }
    try:
        response = httpx.post(
            f"{settings.ollama_base_url}/api/chat",
            json=payload,
            timeout=settings.timeout,
        )
    except httpx.TimeoutException:
        raise ParserError(504, "Ollama timed out while parsing the resume.") from None
    except httpx.HTTPError:
        raise ParserError(503, "Ollama is not reachable. Start it and try again.") from None
    if response.status_code == 404:
        raise ParserError(
            503, f"The local model {model} is not installed. Run: ollama pull {model}"
        )
    if response.status_code != 200:
        raise ParserError(
            502, f"Ollama returned an error ({response.status_code})."
        )
    try:
        data = response.json()
        content = data["message"]["content"]
        if not isinstance(content, str):
            raise TypeError
    except (ValueError, KeyError, TypeError):
        raise ParserError(502, "Ollama did not return a valid resume.") from None
    complete = bool(data.get("done", True)) and data.get("done_reason") != "length"
    if not complete:
        raise ParserError(422, "Ollama did not return a complete resume.")
    return parse_model_json(content)


def parse_resume(
    text: str,
    source_format: str,
    requested_model: str = "",
    settings: Settings | None = None,
) -> dict:
    settings = settings or Settings.from_env()
    provider, model = choose_model(settings, requested_model)
    if provider == "openai":
        return openai_parse(settings, model, text, source_format)
    return ollama_parse(settings, model, text, source_format)
