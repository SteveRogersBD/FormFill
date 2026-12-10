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


@controller.get("/me")
def get_profile():
    profile = users.get_profile(g.user_id, g.access_token)
    if profile is None:
        profile = {"data": {}, "updated_at": None}
    return jsonify({"id": g.user_id, **profile})


@controller.patch("/me")
def update_profile():
    changes = json_body()
    if not changes:
        raise APIError(400, "Provide at least one profile field to update.")
    profile = users.update_profile(changes, g.access_token)
    return jsonify(
        {"id": g.user_id, "data": profile["data"], "updated_at": profile["updated_at"]}
    )
