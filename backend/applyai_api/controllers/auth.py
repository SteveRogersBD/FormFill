from flask import Blueprint, g, jsonify

from ..db import auth
from ..errors import APIError
from .request_auth import require_user
from .request_data import json_body

controller = Blueprint("auth", __name__, url_prefix="/api/auth")


def credentials() -> tuple[str, str]:
    data = json_body()
    email = data.get("email")
    password = data.get("password")
    if not isinstance(email, str) or not isinstance(password, str) or not password:
        raise APIError(400, "Email and password are required.")
    email = email.strip()
    if not email or "@" not in email or len(email) > 320:
        raise APIError(400, "Enter a valid email address.")
    return email, password


def public_user(user: dict) -> dict:
    return {"id": user["id"], "email": user.get("email")}


def session_data(result: dict) -> dict:
    return {
        "user": public_user(result["user"]),
        "session": {
            "access_token": result["access_token"],
            "refresh_token": result["refresh_token"],
            "expires_in": result["expires_in"],
            "token_type": result.get("token_type", "bearer"),
        },
    }


@controller.post("/signup")
def sign_up():
    result = auth.sign_up(*credentials())
    if result.get("access_token"):
        return jsonify(session_data(result)), 201
    return jsonify({"session": None, "confirmation_required": True}), 202


@controller.post("/login")
def log_in():
    return jsonify(session_data(auth.log_in(*credentials())))


@controller.post("/refresh")
def refresh():
    token = json_body().get("refresh_token")
    if not isinstance(token, str) or not token or any(char.isspace() for char in token):
        raise APIError(400, "A valid refresh token is required.")
    return jsonify(session_data(auth.refresh_session(token)))


@controller.post("/logout")
def log_out():
    require_user()
    auth.log_out(g.access_token)
    return "", 204


@controller.get("/me")
def me():
    require_user()
    return jsonify({"user": public_user(g.user)})
