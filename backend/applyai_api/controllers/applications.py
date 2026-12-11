from hashlib import sha256

from flask import Blueprint, g, jsonify, request

from ..db import applications, workflows
from ..errors import APIError
from ..graphs.application import answer, fits, label_key
from ..graphs.context import SENSITIVE_LABEL, profile_facts, prompt
from ..graphs.contracts import (
    AnalyzeApplication, AnswerEdit, ApplicationChat, ApplicationRecord, ApplicationStatus,
    EditTurn,
)
from ..graphs.sessions import public_session, run_turn, start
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
    scope = sha256("\n".join(job[key] for key in ("company", "role", "url")).encode()).hexdigest()
    preferences = applicant.get("preferences")
    preferences = preferences if isinstance(preferences, dict) else {}
    share = command.share_sensitive and preferences.get("eeoOptIn") is True
    allowed = {
        label_key(item["label"]) for item in questions
        if not item["sensitive"] or share
    }
    memory = applications.remembered_answers(g.access_token, scope)
    approved = {**memory, **{label_key(k): v for k, v in command.approved_answers.items()}}
    facts = profile_facts(applicant)
    facts.update({
        f"preference.{key}": value for key, value in preferences.items()
        if key not in {"eeoOptIn", "updatedAt"} and (share or not SENSITIVE_LABEL.search(key))
        and value not in (None, "", [], {})
    })
    context = {
        "job": job, "job_scope": scope, "questions": questions, "facts": facts,
        "approved_answers": {key: value for key, value in approved.items() if key in allowed},
        "share_sensitive": share, "rules": prompt("application.txt"),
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
    return jsonify(run_turn(
        plan(identifier), str(command.request_id), command.expected_revision,
        {"instruction": command.instruction, "field_id": field_id},
    ))
