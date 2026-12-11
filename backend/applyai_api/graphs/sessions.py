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
