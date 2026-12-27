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
    facts = {
        key: value
        for key, value in context.items()
        if key not in references and key != "fact_ids"
    }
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
    elif isinstance(context.get("fact_ids"), list) and context["fact_ids"]:
        turn = {**turn, "available_fact_ids": sorted(context["fact_ids"])}
    messages.append(
        {
            "role": "user",
            "content": json.dumps(turn, ensure_ascii=False, sort_keys=True),
        }
    )
    return messages


def chat_messages(messages: list[dict]) -> list[dict]:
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
        "messages": chat_messages(messages),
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


def openrouter_payload(
    settings, choice: ModelChoice, messages: list[dict], output: type[Output] | None
) -> dict:
    payload = {
        "model": choice.model,
        "messages": chat_messages(messages),
        "stream": False,
        "max_tokens": MAX_OUTPUT_TOKENS,
    }
    effort = str(settings.get("OPENROUTER_REASONING_EFFORT") or "").strip()
    if effort:
        payload["reasoning"] = {"effort": effort}
    if output is not None:
        payload["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": output.__name__,
                "strict": True,
                "schema": output.model_json_schema(),
            },
        }
    return payload


def prepare_cache(model: str, messages: list[dict]) -> dict:
    if model not in {"gpt-6-luna", "gpt-6.2-sol", "gpt-6.2-astra"}:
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
    return draft, complete


def openrouter_error(response) -> str:
    try:
        error = response.json()["error"]
        message = error["message"]
        metadata = error.get("metadata")
        raw = metadata.get("raw") if isinstance(metadata, dict) else None
        if isinstance(raw, str) and raw.strip():
            return f"OpenRouter: {raw.strip()}"
        if isinstance(message, str) and message.strip():
            return f"OpenRouter: {message.strip()}"
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    return f"OpenRouter returned an error ({response.status_code})."


def run_openrouter(
    settings, choice: ModelChoice, messages: list[dict], output: type[Output] | None
):
    payload = openrouter_payload(settings, choice, messages, output)
    try:
        response = httpx.post(
            f"{settings['OPENROUTER_BASE_URL']}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings['OPENROUTER_API_KEY']}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=settings["OPENROUTER_TIMEOUT"],
        )
    except httpx.TimeoutException:
        raise APIError(
            504, "OpenRouter timed out. The previous draft is still available."
        ) from None
    except httpx.HTTPError:
        raise APIError(503, "OpenRouter is not reachable. Try again.") from None
    if response.status_code in {401, 403}:
        raise APIError(502, "OpenRouter rejected the API key. Check OPENROUTER_API_KEY.")
    if response.status_code in {402, 429}:
        raise APIError(429, openrouter_error(response))
    if response.status_code != 200:
        detail = openrouter_error(response)
        if response.status_code == 404 and "data policy" in detail.lower():
            detail = (
                "OpenRouter has no free endpoint for this model with your privacy "
                "settings. Enable the free data-policy options at "
                "openrouter.ai/settings/privacy, then try again."
            )
        raise APIError(502, detail)
    try:
        data = response.json()
        choice_data = data["choices"][0]
        content = choice_data["message"]["content"]
        if not isinstance(content, str):
            raise TypeError
    except (ValueError, KeyError, TypeError, IndexError):
        raise APIError(
            502, "OpenRouter could not return a valid workflow result."
        ) from None
    if output is None:
        draft = content
    else:
        try:
            draft = output.model_validate_json(content)
        except ValidationError:
            raise APIError(
                502, "OpenRouter could not return a valid workflow result."
            ) from None
    complete = choice_data.get("finish_reason") == "stop"
    return draft, complete


@overload
def generate(run: ModelRun, rules: str, context: dict, turn: dict, output: type[Output]) -> Output: ...


@overload
def generate(run: ModelRun, rules: str, context: dict, turn: dict, output: None) -> str: ...


def generate(
    run: ModelRun, rules: str, context: dict, turn: dict, output: type[Output] | None
) -> Output | str:
    settings = current_app.config
    choice = resolve_model(settings, request.headers.get(MODEL_HEADER))
    messages = generation_input(rules, context, turn)
    input_bytes = sum(len(item["content"].encode()) for item in messages)
    if input_bytes > MAX_INPUT_BYTES:
        raise APIError(413, "This workflow context is too large. Reduce the input.")
    # Reserve conservatively by bytes, plus room for the output and schema.
    reservation = input_bytes + MAX_OUTPUT_TOKENS + 4_096
    if choice.provider == "openai":
        workflows.reserve_usage(run.owner, run.request_id, run.workflow, reservation)
        draft, usage, complete = run_openai(settings, choice, messages, output)
    elif choice.provider == "openrouter":
        draft, complete = run_openrouter(settings, choice, messages, output)
        usage = None
    else:
        draft, complete = run_ollama(settings, choice, messages, output)
        usage = None
    try:
        record_usage(run, usage)
    except (APIError, SupabaseError):
        current_app.logger.warning(
            "Workflow usage settlement failed; reservation retained."
        )
    if not complete or not draft:
        provider = {
            "openai": "OpenAI",
            "openrouter": "OpenRouter",
        }.get(choice.provider, "The local AI model")
        raise APIError(422, f"{provider} did not return a complete draft or answer.")
    return draft
