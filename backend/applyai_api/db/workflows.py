from typing import Any

from flask import current_app

from ..errors import APIError
from .client import api_request

SESSIONS = "/rest/v1/workflow_sessions"
USAGE = "/rest/v1/workflow_usage"


def private_request(method: str, path: str, **kwargs: Any) -> Any:
    key = current_app.config["SUPABASE_SECRET_KEY"]
    if not key:
        raise APIError(503, "The Supabase server key is not configured.")
    headers = {"apikey": key, **kwargs.pop("headers", {})}
    token = key if key.count(".") == 2 else None
    return api_request(method, path, headers=headers, token=token, **kwargs)
