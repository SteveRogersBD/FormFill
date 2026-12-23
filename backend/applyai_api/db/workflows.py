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


def clear_expired_sessions(owner: str) -> None:
    private_request(
        "DELETE", SESSIONS, params={"user_id": f"eq.{owner}", "expires_at": "lte.now"}
    )


def create_session(owner: str, session_id: str, kind: str, context: dict) -> dict:
    rows = private_request(
        "POST",
        SESSIONS,
        headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
        json={"id": session_id, "user_id": owner, "workflow": kind, "context": context},
    )
    if not rows:
        raise APIError(409, "That workflow session already exists.")
    return rows[0]


def get_session(session_id: str, token: str) -> dict:
    rows = api_request(
        "GET", SESSIONS, token=token, params={"id": f"eq.{session_id}", "limit": 1}
    )
    if not rows:
        raise APIError(404, "Workflow session not found or expired.")
    return rows[0]


def change_session(
    session: dict, changes: dict, *, conditions: dict[str, str]
) -> dict | None:
    rows = private_request(
        "PATCH",
        SESSIONS,
        headers={"Prefer": "return=representation"},
        params={
            "id": f"eq.{session['id']}",
            "user_id": f"eq.{session['user_id']}",
            "revision": f"eq.{session['revision']}",
            "expires_at": "gt.now",
            **conditions,
        },
        json=changes,
    )
    return rows[0] if rows else None


def discard_session(session_id: str, token: str) -> None:
    api_request("DELETE", SESSIONS, token=token, params={"id": f"eq.{session_id}"})


def reserve_usage(
    owner: str,
    run_id: str,
    kind: str,
    reserved_tokens: int,
    model_name: str | None = None,
    request_limit: int | None = None,
    token_limit: int | None = None,
) -> None:
    settings = current_app.config
    result = private_request(
        "POST",
        "/rest/v1/rpc/reserve_workflow_usage",
        json={
            "owner_id": owner,
            "run_id": run_id,
            "kind": kind,
            "model_name": model_name or settings["OPENAI_MODEL"],
            "token_reservation": reserved_tokens,
            "request_limit": (
                request_limit
                if request_limit is not None
                else settings["OPENAI_DAILY_REQUEST_LIMIT"]
            ),
            "token_limit": (
                token_limit
                if token_limit is not None
                else settings["OPENAI_DAILY_TOKEN_LIMIT"]
            ),
        },
    )
    if result == "duplicate":
        raise APIError(409, "That generation request was already used.")
    if result == "limited":
        raise APIError(429, "The daily workflow usage limit has been reached.")
    if result != "reserved":
        raise APIError(502, "Could not reserve usage for this generation.")


def record_usage(owner: str, run_id: str, tokens: dict[str, int]) -> None:
    private_request(
        "PATCH",
        USAGE,
        params={"user_id": f"eq.{owner}", "request_id": f"eq.{run_id}"},
        json=tokens,
    )
