from flask import Blueprint, g, jsonify, request

from ..db import users
from ..errors import APIError
from .request_auth import require_user
from .request_data import json_body

controller = Blueprint("users", __name__, url_prefix="/api/users")

@controller.before_request
def authenticate() -> None:
    if request.method != "OPTIONS":
        require_user()
