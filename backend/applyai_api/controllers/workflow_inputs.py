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
