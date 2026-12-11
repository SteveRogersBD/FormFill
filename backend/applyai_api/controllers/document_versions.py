from flask import Blueprint, g, jsonify, request

from ..db import documents, files, workflows
from ..errors import APIError
from ..graphs.contracts import SaveDocument
from .files import user_path
from .workflow_inputs import authenticate, session_id, validated

controller = Blueprint("document_versions", __name__, url_prefix="/api/document-versions")
controller.before_request(authenticate)


@controller.get("")
def list_versions():
    kind = request.args.get("kind", "resume")
    if kind not in {"resume", "cover_letter"}:
        raise APIError(400, "Choose the resume or cover letter library.")
    try:
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        raise APIError(400, "Offset must be an integer.") from None
    if not 0 <= offset <= 2_147_483_647:
        raise APIError(400, "Offset must be a valid non-negative integer.")
    rows = documents.list_versions(g.access_token, kind, offset)
    return jsonify({
        "versions": rows,
        "next_offset": offset + 25 if len(rows) == 25 else None,
    })
