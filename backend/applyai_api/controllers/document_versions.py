from flask import Blueprint, g, jsonify, request

from ..db import documents, files, workflows
from ..errors import APIError
from ..graphs.contracts import SaveDocument
from .files import user_path
from .workflow_inputs import authenticate, session_id, validated

controller = Blueprint(
    "document_versions", __name__, url_prefix="/api/document-versions"
)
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
    return jsonify(
        {
            "versions": rows,
            "next_offset": offset + 25 if len(rows) == 25 else None,
        }
    )


@controller.post("")
def save_version():
    command = validated(SaveDocument)
    session = workflows.get_session(str(command.session_id), g.access_token)
    result = session["result"] or {}
    if result.get("kind") not in {"resume_draft", "cover_letter_draft"}:
        raise APIError(400, "Choose a generated resume or cover letter draft.")
    if session["revision"] != command.expected_revision:
        raise APIError(409, "A newer draft revision is available.")
    for file_id, suffix in (
        (command.pdf_file_id, "pdf"),
        (command.docx_file_id, "docx"),
    ):
        if file_id:
            path = user_path(file_id)
            if not path.endswith(f".{suffix}"):
                raise APIError(
                    400, f"Choose a .{suffix} file for this document version."
                )
            files.create_download_url(path, g.access_token)

    entry = {
        "kind": session["workflow"],
        "workflow_session_id": session["id"],
        "revision": session["revision"],
        "name": command.name,
        "document": result,
        "job": session["context"]["job"],
        "pdf_file_id": command.pdf_file_id,
        "docx_file_id": command.docx_file_id,
    }
    return jsonify(documents.save_version(g.user_id, entry)), 201


@controller.get("/<identifier>")
def read_version(identifier: str):
    version = documents.get_version(g.access_token, session_id(identifier))
    if version is None:
        raise APIError(404, "Document version not found.")
    return jsonify(version)


@controller.post("/<identifier>/default")
def make_default(identifier: str):
    if not documents.set_default(g.user_id, session_id(identifier)):
        raise APIError(404, "Document version not found.")
    return "", 204


@controller.delete("/<identifier>")
def delete_version(identifier: str):
    documents.delete_version(g.access_token, session_id(identifier))
    return "", 204
