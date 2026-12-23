import json
from dataclasses import dataclass
from typing import TypeVar, overload

import httpx
from flask import current_app, request
from openai import APIError as OpenAIError
from openai import APITimeoutError, OpenAI, RateLimitError
from pydantic import BaseModel, ValidationError

from ..ai_models import MODEL_HEADER, ModelChoice, resolve_model
from ..db import workflows
from ..db.client import SupabaseError
from ..errors import APIError

Output = TypeVar("Output", bound=BaseModel)
MAX_INPUT_BYTES = 160_000
MAX_OUTPUT_TOKENS = 8_192


@dataclass(frozen=True)
class ModelRun:
    owner: str
    request_id: str
    workflow: str


@dataclass(frozen=True)
class Usage:
    input_tokens: int
    output_tokens: int
    cached_tokens: int = 0
    cache_write_tokens: int = 0


def generation_input(rules: str, context: dict, turn: dict) -> list[dict]:
    references = {
        key: context[key] for key in ("template", "reference") if context.get(key)
    }
    facts = {key: value for key, value in context.items() if key not in references}
    messages = [{"role": "developer", "content": rules}]
    for data in (references, facts):
        if data:
            messages.append(
                {
                    "role": "user",
                    "content": json.dumps(data, ensure_ascii=False, sort_keys=True),
                }
            )
    known = context.get("facts")
    if isinstance(known, dict) and known:
        # Cite these exact keys; nested paths are rejected as unverified.
        turn = {**turn, "available_fact_ids": sorted(known)}
    messages.append(
        {
            "role": "user",
            "content": json.dumps(turn, ensure_ascii=False, sort_keys=True),
        }
    )
    return messages


def ollama_messages(messages: list[dict]) -> list[dict]:
    return [
        {
            "role": "system" if item["role"] == "developer" else item["role"],
            "content": item["content"],
        }
        for item in messages
    ]


def ollama_payload(
    settings, choice: ModelChoice, messages: list[dict], output: type[Output] | None
) -> dict:
    payload = {
        "model": choice.model,
        "messages": ollama_messages(messages),
        "stream": False,
        "think": False,
        "options": {
            "num_ctx": settings["OLLAMA_NUM_CTX"],
            "num_predict": MAX_OUTPUT_TOKENS,
        },
    }
    if output is not None:
        payload["format"] = output.model_json_schema()
    return payload


def prepare_cache(model: str, messages: list[dict]) -> dict:
    if model not in {"gpt-6.2-sol", "gpt-6.2-astra"}:
        return {}
    # Mark the stable context and leave the changing revision and instruction uncached.
    stable = messages[-2]
    stable["content"] = [
        {
            "type": "input_text",
            "text": stable["content"],
            "prompt_cache_breakpoint": {"mode": "explicit"},
        }
    ]
    return {"prompt_cache_options": {"mode": "explicit"}}


def openai_usage(response) -> Usage | None:
    if response.usage is None:
        return None
    usage = response.usage
    details = usage.input_tokens_details
    return Usage(
        input_tokens=usage.input_tokens,
        output_tokens=usage.output_tokens,
        cached_tokens=getattr(details, "cached_tokens", 0) or 0,
        cache_write_tokens=getattr(details, "cache_write_tokens", 0) or 0,
    )


def ollama_usage(data: dict) -> Usage:
    return Usage(
        input_tokens=int(data.get("prompt_eval_count") or 0),
        output_tokens=int(data.get("eval_count") or 0),
    )


def record_usage(run: ModelRun, usage: Usage | None) -> None:
    if usage is None:
        return
    workflows.record_usage(
        run.owner,
        run.request_id,
        {
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
            "cached_tokens": usage.cached_tokens,
            "cache_write_tokens": usage.cache_write_tokens,
        },
    )


def run_openai(
    settings, choice: ModelChoice, messages: list[dict], output: type[Output] | None
):
    try:
        with OpenAI(
            api_key=settings["OPENAI_API_KEY"], timeout=60, max_retries=0
        ) as client:
            options = {
                "model": choice.model,
                "input": messages,
                "max_output_tokens": MAX_OUTPUT_TOKENS,
                "store": False,
                **prepare_cache(choice.model, messages),
            }
            if output is None:
                response = client.responses.create(**options)
                draft = response.output_text
            else:
                response = client.responses.parse(text_format=output, **options)
                draft = response.output_parsed
    except APITimeoutError:
        raise APIError(
            504, "OpenAI timed out. The previous draft is still available."
        ) from None
    except RateLimitError:
        raise APIError(
            429, "OpenAI rate or credit limits prevented generation."
        ) from None
    except (OpenAIError, ValidationError):
        raise APIError(
            502, "OpenAI could not return a valid workflow result."
        ) from None
    return draft, openai_usage(response), response.status == "completed"


def run_ollama(
    settings, choice: ModelChoice, messages: list[dict], output: type[Output] | None
):
    payload = ollama_payload(settings, choice, messages, output)
    try:
        response = httpx.post(
            f"{settings['OLLAMA_BASE_URL']}/api/chat",
            json=payload,
            timeout=settings["OLLAMA_TIMEOUT"],
        )
    except httpx.TimeoutException:
        raise APIError(
            504, "The local AI model timed out. The previous draft is still available."
        ) from None
    except httpx.HTTPError:
        raise APIError(
            503, "The local AI model is not reachable. Start Ollama and try again."
        ) from None
    if response.status_code != 200:
        if response.status_code == 404:
            raise APIError(
                503,
                f"The local AI model is not installed. Run: ollama pull {choice.model}",
            )
        raise APIError(
            502, f"The local AI model returned an error ({response.status_code})."
        )
    try:
        data = response.json()
        content = data["message"]["content"]
        if not isinstance(content, str):
            raise TypeError
    except (ValueError, KeyError, TypeError):
        raise APIError(
            502, "The local AI model could not return a valid workflow result."
        ) from None
    if output is None:
        draft = content
    else:
        try:
            draft = output.model_validate_json(content)
        except ValidationError:
            raise APIError(
                502, "The local AI model could not return a valid workflow result."
            ) from None
    complete = bool(data.get("done", True)) and data.get("done_reason") != "length"
    return draft, ollama_usage(data), complete


@overload
def generate(run: ModelRun, rules: str, context: dict, turn: dict, output: type[Output]) -> Output: ...


@overload
def generate(run: ModelRun, rules: str, context: dict, turn: dict, output: None) -> str: ...


def generate(
    run: ModelRun, rules: str, context: dict, turn: dict, output: type[Output] | None
) -> Output | str:
    settings = current_app.config
    if not settings["OPENAI_API_KEY"]:
        raise APIError(503, "The OpenAI API key is not configured.")
    messages = generation_input(rules, context, turn)
    input_bytes = sum(len(item["content"].encode()) for item in messages)
    if input_bytes > MAX_INPUT_BYTES:
        raise APIError(413, "This workflow context is too large. Reduce the input.")
    # Reserve conservatively by bytes, plus room for the output and schema.
    reservation = input_bytes + MAX_OUTPUT_TOKENS + 4_096
    cache_options = prepare_cache(settings["OPENAI_MODEL"], messages)
    workflows.reserve_usage(run.owner, run.request_id, run.workflow, reservation)
    try:
        with OpenAI(
            api_key=settings["OPENAI_API_KEY"], timeout=60, max_retries=0
        ) as client:
            options = {
                "model": settings["OPENAI_MODEL"],
                "input": messages,
                "max_output_tokens": MAX_OUTPUT_TOKENS,
                "store": False,
                **cache_options,
            }
            if output is None:
                response = client.responses.create(**options)
                draft = response.output_text
            else:
                response = client.responses.parse(text_format=output, **options)
                draft = response.output_parsed
    except APITimeoutError:
        raise APIError(
            504, "OpenAI timed out. The previous draft is still available."
        ) from None
    except RateLimitError:
        raise APIError(
            429, "OpenAI rate or credit limits prevented generation."
        ) from None
    except (OpenAIError, ValidationError):
        raise APIError(
            502, "OpenAI could not return a valid workflow result."
        ) from None

    try:
        record_usage(run, response)
    except (APIError, SupabaseError):
        current_app.logger.warning(
            "Workflow usage settlement failed; reservation retained."
        )
    if response.status != "completed" or not draft:
        raise APIError(422, "OpenAI did not return a complete draft or answer.")
    return draft
