from flask import Blueprint, jsonify

from ..graphs.contracts import ExtractResume, TailorResume
from ..graphs.document_io import extract_text
from ..graphs.sessions import start
from .document_inputs import draft_context, uploaded_file
from .workflow_inputs import authenticate, validated

controller = Blueprint("resume", __name__, url_prefix="/api/resumes")
controller.before_request(authenticate)
