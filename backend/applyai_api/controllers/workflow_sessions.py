from flask import Blueprint, g, jsonify

from ..db import workflows
from ..errors import APIError
from ..graphs.contracts import EditTurn
from ..graphs.sessions import public_session, run_turn
from .workflow_inputs import authenticate, session_id, validated

controller = Blueprint("workflow_sessions", __name__, url_prefix="/api/workflow-sessions")
controller.before_request(authenticate)
