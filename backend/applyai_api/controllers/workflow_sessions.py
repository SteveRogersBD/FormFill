from flask import Blueprint, g, jsonify

from ..db import workflows
from ..errors import APIError
from ..graphs.contracts import EditTurn, Revision
from ..graphs.sessions import public_session, run_turn, unlocked
from .workflow_inputs import authenticate, session_id, validated

controller = Blueprint(
    "workflow_sessions", __name__, url_prefix="/api/workflow-sessions"
)
controller.before_request(authenticate)


@controller.get("/<identifier>")
def read(identifier: str):
    return jsonify(
        public_session(workflows.get_session(session_id(identifier), g.access_token))
    )


@controller.post("/<identifier>/messages")
def message(identifier: str):
    command = validated(EditTurn)
    session = workflows.get_session(session_id(identifier), g.access_token)
    if command.field_id and session["workflow"] != "application":
        raise APIError(400, "Field IDs apply only to application sessions.")
    if command.paragraph_id and (
        session["workflow"] == "application" or session["context"]["mode"] == "extract"
    ):
        raise APIError(400, "Paragraph IDs apply only to document drafts.")
    options = {
        "instruction": command.instruction,
        "field_id": command.field_id,
        "paragraph_id": command.paragraph_id,
    }
    return jsonify(
        run_turn(session, str(command.request_id), command.expected_revision, options)
    )


@controller.delete("/<identifier>")
def discard(identifier: str):
    workflows.discard_session(session_id(identifier), g.access_token)
    return "", 204


@controller.post("/<identifier>/undo")
def undo(identifier: str):
    command = validated(Revision)
    session = workflows.get_session(session_id(identifier), g.access_token)
    previous = session["previous_result"]
    if previous is None or session["revision"] != command.expected_revision:
        raise APIError(409, "There is no previous draft for this revision.")
    updated = workflows.change_session(
        session,
        {
            "result": previous,
            "previous_result": None,
            "previous_messages": None,
            "messages": session["previous_messages"] or [],
            "last_request": None,
            "revision": session["revision"] + 1,
        },
        conditions=unlocked(),
    )
    if not updated:
        raise APIError(409, "This draft changed before undo could be saved.")
    return jsonify(public_session(updated))
