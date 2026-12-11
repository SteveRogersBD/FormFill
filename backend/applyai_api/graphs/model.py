import json
from dataclasses import dataclass
from typing import TypeVar

from flask import current_app
from openai import APIError as OpenAIError
from openai import APITimeoutError, OpenAI, RateLimitError
from pydantic import BaseModel, ValidationError

from ..db import workflows
from ..errors import APIError

Output = TypeVar("Output", bound=BaseModel)
MAX_INPUT_BYTES = 160_000
MAX_OUTPUT_TOKENS = 8_192


@dataclass(frozen=True)
class ModelRun:
    owner: str
    request_id: str
    workflow: str


def generation_input(rules: str, context: dict, turn: dict) -> list[dict]:
    return [
        {"role": "developer", "content": rules},
        {"role": "user", "content": json.dumps(context, ensure_ascii=False, sort_keys=True)},
        {"role": "user", "content": json.dumps(turn, ensure_ascii=False, sort_keys=True)},
    ]


def record_usage(run: ModelRun, response) -> None:
    if response.usage is None:
        return
    usage = response.usage
    details = usage.input_tokens_details
    workflows.record_usage(
        run.owner,
        run.request_id,
        {
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
            "cached_tokens": getattr(details, "cached_tokens", 0) or 0,
            "cache_write_tokens": getattr(details, "cache_write_tokens", 0) or 0,
        },
    )
