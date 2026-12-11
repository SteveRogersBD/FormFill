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
