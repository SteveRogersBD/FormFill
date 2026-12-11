from flask import Blueprint, jsonify

from ..graphs.contracts import DraftDocument
from ..graphs.sessions import start
from .document_inputs import draft_context
from .workflow_inputs import authenticate, validated

controller = Blueprint("cover_letter", __name__, url_prefix="/api/cover-letters")
controller.before_request(authenticate)
