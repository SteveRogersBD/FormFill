from hashlib import sha256

from flask import Blueprint, g, jsonify, request

from ..db import applications, workflows
from ..db.client import SupabaseError
from ..errors import APIError
from ..graphs.application import answer, fits, label_key
from ..graphs.context import SENSITIVE_LABEL, profile_facts, prompt
from ..graphs.contracts import (
    AnalyzeApplication,
    AnswerEdit,
    ApplicationChat,
    ApplicationRecord,
    ApplicationStatus,
    EditTurn,
)
from ..graphs.sessions import public_session, run_turn, start, unlocked
from .workflow_inputs import authenticate, profile, session_id, validated

controller = Blueprint("applications", __name__, url_prefix="/api/applications")
controller.before_request(authenticate)


def plan(identifier: str) -> dict:
    session = workflows.get_session(session_id(identifier), g.access_token)
    if session["workflow"] != "application":
        raise APIError(404, "Application plan not found.")
    return session


@controller.post("/analyze")
def analyze():
    command = validated(AnalyzeApplication)
    applicant = profile()
    questions = [item.model_dump() for item in command.questions]
    if len({item["id"] for item in questions}) != len(questions):
        raise APIError(400, "Question IDs must be unique.")
    for item in questions:
        item["sensitive"] |= bool(SENSITIVE_LABEL.search(item["label"]))
    job = command.job.model_dump()
    scope = (
        sha256(
            "\n".join(job[key] for key in ("company", "role", "url")).encode()
        ).hexdigest()
        if job["company"] and (job["role"] or job["url"])
        else ""
    )
    preferences = applicant.get("preferences")
    preferences = preferences if isinstance(preferences, dict) else {}
    share = command.share_sensitive and preferences.get("eeoOptIn") is True
    allowed = {
        label_key(item["label"]) for item in questions if not item["sensitive"] or share
    }
    memory = applications.remembered_answers(g.access_token, scope) if scope else {}
    approved = {
        **memory,
        **{label_key(k): v for k, v in command.approved_answers.items()},
    }
    facts = profile_facts(applicant)
    facts.update(
        {
            f"preference.{key}": value
            for key, value in preferences.items()
            if key not in {"eeoOptIn", "updatedAt"}
            and (share or not SENSITIVE_LABEL.search(key))
            and value not in (None, "", [], {})
        }
    )
    context = {
        "job": job,
        "job_scope": scope,
        "questions": questions,
        "facts": facts,
        "approved_answers": {
            key: value for key, value in approved.items() if key in allowed
        },
        "share_sensitive": share,
        "rules": prompt("application.txt"),
    }
    return jsonify(start("application", command, context)), 201


@controller.get("/plans/<identifier>")
def read_plan(identifier: str):
    return jsonify(public_session(plan(identifier)))


@controller.delete("/plans/<identifier>")
def discard_plan(identifier: str):
    session = plan(identifier)
    workflows.discard_session(session["id"], g.access_token)
    return "", 204


@controller.post("/plans/<identifier>/questions/<field_id>/answer")
def revise_answer(identifier: str, field_id: str):
    command = validated(EditTurn)
    if command.paragraph_id or command.field_id not in {None, field_id}:
        raise APIError(400, "Send the target question in the request URL.")
    return jsonify(
        run_turn(
            plan(identifier),
            str(command.request_id),
            command.expected_revision,
            {"instruction": command.instruction, "field_id": field_id},
        )
    )


@controller.patch("/plans/<identifier>/questions/<field_id>")
def edit_answer(identifier: str, field_id: str):
    command = validated(AnswerEdit)
    session = plan(identifier)
    if session["revision"] != command.expected_revision or session["result"] is None:
        raise APIError(409, "A newer plan revision is available.")
    question = next(
        (q for q in session["context"]["questions"] if q["id"] == field_id), None
    )
    if question is None:
        raise APIError(404, "Question not found.")
    if question["kind"] == "file":
        raise APIError(400, "Handle file attachments in the browser.")
    if command.value is not None and not fits(question, command.value):
        raise APIError(400, "The value does not fit the scanned field.")
    if command.remember and (
        not command.approved
        or command.value is None
        or question["sensitive"]
        or not session["context"]["job_scope"]
    ):
        raise APIError(
            400,
            "Remember an approved answer on an identified job without sensitive data.",
        )
    status = "edited" if command.value is not None else "needs_input"
    edited = answer(question, status, command.value)
    edited["approved"] = command.approved and command.value is not None
    result = dict(session["result"])
    result["answers"] = [
        edited if item["field_id"] == field_id else item for item in result["answers"]
    ]
    updated = workflows.change_session(
        session,
        {
            "result": result,
            "previous_result": session["result"],
            "previous_messages": session["messages"],
            "last_request": None,
            "revision": session["revision"] + 1,
        },
        conditions=unlocked(),
    )
    if updated is None:
        raise APIError(409, "This plan changed before the edit could be saved.")
    if command.remember:
        try:
            applications.remember_answer(
                g.access_token,
                session["context"]["job_scope"],
                label_key(question["label"]),
                command.value,
            )
        except (APIError, SupabaseError):
            return jsonify({**public_session(updated), "remembered": False})
    return jsonify({**public_session(updated), "remembered": command.remember})


@controller.post("/plans/<identifier>/chat")
def chat(identifier: str):
    command = validated(ApplicationChat)
    return jsonify(
        run_turn(
            plan(identifier),
            str(command.request_id),
            command.expected_revision,
            {"instruction": command.instruction, "chat": True},
        )
    )


@controller.get("")
def history():
    try:
        limit = int(request.args.get("limit", "25"))
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        raise APIError(400, "Limit and offset must be integers.") from None
    if not 1 <= limit <= 100 or not 0 <= offset <= 2_147_483_647:
        raise APIError(400, "Limit must be 1 to 100 and offset non-negative.")
    rows = applications.list_history(g.access_token, limit, offset)
    return jsonify(
        {
            "applications": rows,
            "next_offset": offset + limit if len(rows) == limit else None,
        }
    )


@controller.post("")
def create_history():
    command = validated(ApplicationRecord)
    return jsonify(
        applications.save_application(g.access_token, command.model_dump())
    ), 201


@controller.patch("/<identifier>")
def update_history(identifier: str):
    command = validated(ApplicationStatus)
    result = applications.change_status(
        g.access_token, session_id(identifier), command.status
    )
    if result is None:
        raise APIError(404, "Application not found.")
    return jsonify(result)


@controller.delete("/<identifier>")
def delete_history(identifier: str):
    applications.delete_application(g.access_token, session_id(identifier))
    return "", 204
