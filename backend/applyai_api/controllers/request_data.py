from flask import request

from ..errors import APIError


def json_body() -> dict:
    if not request.is_json:
        raise APIError(415, "Send a JSON object.")
    body = request.get_json()
    if not isinstance(body, dict):
        raise APIError(400, "Send a JSON object.")
    return body
