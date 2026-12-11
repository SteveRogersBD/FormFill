from datetime import UTC, datetime, timedelta

from flask import current_app, g
from langsmith import tracing_context

from ..db import users, workflows
from ..db.client import SupabaseError
from ..errors import APIError
from . import application, cover_letter, resume
from .application_context import with_current_evidence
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
        "messages": session["messages"],
    }


def unlocked() -> dict[str, str]:
    now = datetime.now(UTC).isoformat()
    return {"or": f"(active_request.is.null,lease_until.lte.{now})"}


def claim(session: dict, request_id: str, expected: int) -> dict:
    if session["revision"] != expected:
        raise APIError(409, "A newer revision is available. Reopen the current draft.")
    now = datetime.now(UTC)
    claimed = workflows.change_session(
        session,
        {
            "active_request": request_id,
            "lease_until": (now + timedelta(seconds=LEASE_SECONDS)).isoformat(),
        },
        conditions=unlocked(),
    )
    if claimed is None:
        raise APIError(409, "This draft is changing. Reopen it before trying again.")
    return claimed


def turn_context(session: dict, options: dict) -> dict:
    messages = (session["messages"] or [])[-RECENT_MESSAGES:]
    if (
        session["workflow"] == "application"
        and not session["context"]["share_sensitive"]
    ):
        messages = [
            entry for entry in messages if entry.get("sensitive_context") is False
        ]
    turn = {**options, "prior_messages": messages}
    current = session["result"]
    if current:
        if session["workflow"] == "application":
            target = options.get("field_id")
            turn["current_answers"] = [
                item
                for item in current["answers"]
                if not target or item["field_id"] == target
            ]
            if not session["context"]["share_sensitive"]:
                sensitive = {
                    item["id"]
                    for item in session["context"]["questions"]
                    if item["sensitive"]
                }
                turn["current_answers"] = [
                    item
                    for item in turn["current_answers"]
                    if item["field_id"] not in sensitive
                ]
        else:
            turn["current_draft"] = current.get("fields", current.get("facts"))
    return turn


def run_turn(session: dict, request_id: str, expected: int, options: dict) -> dict:
    if session["last_request"] == request_id:
        return public_session(session)
    leased = claim(session, request_id, expected)
    condition = {"active_request": f"eq.{request_id}"}
    completed = False
    try:
        context = leased["context"]
        if leased["workflow"] == "application":
            profile = users.get_profile(g.user_id, g.access_token)
            context = with_current_evidence(
                context, profile["data"] if profile else {}, g.access_token
            )
        with tracing_context(enabled=False):
            state = GRAPHS[leased["workflow"]].invoke(
                {
                    "context": context,
                    "turn": turn_context({**leased, "context": context}, options),
                    "current": leased["result"],
                    "run": ModelRun(g.user_id, request_id, leased["workflow"]),
                },
                config={"recursion_limit": 12},
            )
        result = state["result"]
        entry = {
            "instruction": options.get("instruction", ""),
            "field_id": options.get("field_id"),
            "paragraph_id": options.get("paragraph_id"),
            "reply": result.get("reply") if options.get("chat") else None,
            "sensitive_context": context.get("share_sensitive", False),
        }
        updated = workflows.change_session(
            leased,
            {
                "result": result,
                "previous_result": leased["result"],
                "previous_messages": leased["messages"],
                "messages": [*(leased["messages"] or []), entry][-RECENT_MESSAGES:],
                "revision": expected + 1,
                "last_request": request_id,
                "active_request": None,
                "lease_until": None,
            },
            conditions=condition,
        )
        if not updated:
            raise APIError(
                409, "The session changed before this result could be saved."
            )
        completed = True
        return public_session(updated)
    finally:
        if not completed:
            try:
                workflows.change_session(
                    leased,
                    {"active_request": None, "lease_until": None},
                    conditions=condition,
                )
            except (APIError, SupabaseError):
                current_app.logger.warning(
                    "Workflow lease cleanup failed; the lease will expire."
                )


def start(kind: str, command, context: dict, **options) -> dict:
    identifier = str(command.session_id)
    try:
        session = workflows.get_session(identifier, g.access_token)
    except APIError as error:
        if error.code != 404:
            raise
        try:
            workflows.clear_expired_sessions(g.user_id)
        except (APIError, SupabaseError):
            current_app.logger.warning("Expired workflow drafts could not be cleared.")
        session = workflows.create_session(g.user_id, identifier, kind, context)
    request_id = str(command.request_id)
    if session["workflow"] == kind and session["last_request"] == request_id:
        return public_session(session)
    if session["workflow"] != kind or session["context"] != context:
        raise APIError(409, "This session ID belongs to a different workflow request.")
    return run_turn(
        session, request_id, 0, {"instruction": command.instruction, **options}
    )
