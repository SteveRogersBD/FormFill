from datetime import UTC, datetime, timedelta

from flask import current_app, g

from ..db import workflows
from ..errors import APIError
from . import application, cover_letter, resume
from .model import ModelRun

GRAPHS = {
    "resume": resume.graph,
    "cover_letter": cover_letter.graph,
    "application": application.graph,
}
LEASE_SECONDS = 130
RECENT_MESSAGES = 8


def public_session(session: dict) -> dict:
    return {
        "session_id": session["id"],
        "workflow": session["workflow"],
        "revision": session["revision"],
        "result": session["result"],
        "expires_at": session["expires_at"],
    }


def claim(session: dict, request_id: str, expected: int) -> dict:
    if session["revision"] != expected:
        raise APIError(409, "A newer revision is available. Reopen the current draft.")
    now = datetime.now(UTC)
    conditions = {
        "or": f"(active_request.is.null,lease_until.lte.{now.isoformat()})",
    }
    claimed = workflows.change_session(
        session,
        {
            "active_request": request_id,
            "lease_until": (now + timedelta(seconds=LEASE_SECONDS)).isoformat(),
        },
        conditions=conditions,
    )
    if claimed is None:
        raise APIError(409, "This draft is changing. Reopen it before trying again.")
    return claimed


def turn_context(session: dict, options: dict) -> dict:
    turn = {**options, "prior_messages": (session["messages"] or [])[-RECENT_MESSAGES:]}
    current = session["result"]
    if current:
        if session["workflow"] == "application":
            target = options.get("field_id")
            turn["current_answers"] = [
                item for item in current["answers"] if not target or item["field_id"] == target
            ]
            if not session["context"]["share_sensitive"]:
                sensitive = {
                    item["id"] for item in session["context"]["questions"] if item["sensitive"]
                }
                turn["current_answers"] = [
                    item for item in turn["current_answers"] if item["field_id"] not in sensitive
                ]
        else:
            turn["current_draft"] = current.get("fields", current.get("facts"))
    return turn
