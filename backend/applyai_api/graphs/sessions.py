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
