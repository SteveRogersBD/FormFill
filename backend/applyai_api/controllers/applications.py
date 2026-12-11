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
