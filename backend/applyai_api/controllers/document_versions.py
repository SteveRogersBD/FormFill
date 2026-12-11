from flask import Blueprint, g, jsonify, request

from ..db import documents, files, workflows
from ..errors import APIError
from ..graphs.contracts import SaveDocument
from .files import user_path
from .workflow_inputs import authenticate, session_id, validated

controller = Blueprint("document_versions", __name__, url_prefix="/api/document-versions")
controller.before_request(authenticate)
