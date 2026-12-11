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
