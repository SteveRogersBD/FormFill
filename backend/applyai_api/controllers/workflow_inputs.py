from uuid import UUID

from flask import g, request
from pydantic import BaseModel, ValidationError

from ..db import users
from ..errors import APIError
from .request_auth import require_user
from .request_data import json_body


def authenticate() -> None:
    if request.method != "OPTIONS":
        require_user()


def validated[T: BaseModel](model: type[T]) -> T:
    try:
        return model.model_validate(json_body())
    except ValidationError as error:
        issue = error.errors(include_input=False)[0]
        location = ".".join(str(part) for part in issue["loc"])
        raise APIError(400, f"Invalid {location or 'request'}: {issue['msg']}") from None


def session_id(value: str) -> str:
    try:
        return str(UUID(value))
    except ValueError:
        raise APIError(404, "Workflow session not found.") from None
