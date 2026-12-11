from flask import Blueprint, jsonify

from ..graphs.contracts import ExtractResume, TailorResume
from ..graphs.document_io import extract_text
from ..graphs.sessions import start
from .document_inputs import draft_context, uploaded_file
from .workflow_inputs import authenticate, validated

controller = Blueprint("resume", __name__, url_prefix="/api/resumes")
controller.before_request(authenticate)


@controller.post("/extract")
def extract():
    command = validated(ExtractResume)
    raw, suffix = uploaded_file(command.file_id)
    context = {"mode": "extract", "source_text": extract_text(raw, suffix)}
    return jsonify(start("resume", command, context)), 201


@controller.post("/tailor")
def tailor():
    command = validated(TailorResume)
    context = draft_context("resume", command, format=command.format)
    return jsonify(start("resume", command, context)), 201
