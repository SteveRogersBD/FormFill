import base64
from hashlib import sha256
from uuid import uuid4

from flask import Blueprint, g, jsonify

from ..db import documents, files, resumes
from ..errors import APIError
from ..graphs.contracts import (
    BuildResume,
    ExtractResume,
    SaveResumeDocument,
    TailorResume,
)
from ..graphs.document_io import extract_text
from ..graphs.model import ModelRun
from ..graphs.resume_full import tailor_sections
from ..graphs.sessions import start
from ..resume_schema import ResumeValidationError, normalize_resume_document
from ..resume_services import (
    build_resume_pdf,
    parse_resume_source,
    render_resume,
)
from .document_inputs import draft_context, uploaded_file
from .files import user_path
from .workflow_inputs import authenticate, validated

controller = Blueprint("resume", __name__, url_prefix="/api/resumes")
controller.before_request(authenticate)


@controller.post("/extract")
def extract():
    command = validated(ExtractResume)
    if bool(command.file_id) == bool(command.text):
        raise APIError(400, "Choose one resume file or provide the extracted text.")
    text = command.text
    if command.file_id:
        raw, suffix = uploaded_file(command.file_id)
        text = extract_text(raw, suffix)
    context = {"mode": "extract", "source_text": text}
    return jsonify(start("resume", command, context)), 201


@controller.post("/tailor")
def tailor():
    command = validated(TailorResume)
    context = draft_context("resume", command, format=command.format)
    return jsonify(start("resume", command, context)), 201


def _checked_document(stored: dict) -> dict:
    try:
        return {**stored, "document": normalize_resume_document(stored["document"])}
    except ResumeValidationError as error:
        raise APIError(422, f"The stored resume JSON is invalid. {error}") from None


def _load_stored(owner: str, resume_id: str) -> dict:
    stored = resumes.get_document(owner, resume_id)
    if stored is None:
        raise APIError(404, "The stored resume JSON was not found.")
    return _checked_document(stored)


def _source(command: BuildResume) -> tuple[str, str | None]:
    has_text = bool(command.text.strip())
    if command.file_id and has_text:
        raise APIError(400, "Choose one resume source.")
    if command.file_id:
        raw, suffix = uploaded_file(command.file_id)
        if suffix not in {"pdf", "docx"}:
            raise APIError(400, "Choose a PDF or DOCX resume file.")
        return extract_text(raw, suffix), "text"
    if has_text:
        return command.text.strip(), command.format
    raise APIError(400, "Supply the current resume text or a resume file.")


def _owned_version(identifier) -> dict:
    version = documents.get_version(g.access_token, str(identifier))
    if version is None or version["kind"] != "resume":
        raise APIError(404, "Resume version not found.")
    return version


@controller.post("/build")
def build():
    command = validated(BuildResume)
    stored = None
    if command.resume_id:
        stored = _load_stored(g.user_id, str(command.resume_id))
    else:
        if command.document_version_id:
            version = _owned_version(command.document_version_id)
            existing = resumes.get_document_for_version(
                g.user_id, str(command.document_version_id)
            )
            if existing is not None:
                supplied = command.text.strip()
                source = version.get("document") or {}
                stored_source = source.get("latexSource") or source.get("latex")
                if (
                    supplied
                    and isinstance(stored_source, str)
                    and stored_source.strip()
                    and stored_source.strip() != supplied
                ):
                    raise APIError(
                        409,
                        "The resume text changed after its JSON was stored. "
                        "Reopen the saved resume or save a new version before building.",
                    )
                stored = _checked_document(existing)
        if stored is None:
            text, source_format = _source(command)
            document = parse_resume_source(
                ModelRun(g.user_id, str(uuid4()), "resume"),
                text,
                source_format,
            )
            stored = resumes.save_document(
                g.user_id,
                name=command.name,
                document=document,
                document_version_id=(
                    str(command.document_version_id)
                    if command.document_version_id
                    else None
                ),
            )
            stored["document"] = document
    tailored = tailor_sections(
        ModelRun(g.user_id, str(uuid4()), "resume"),
        command.job.model_dump(),
        stored["document"],
        command.instruction,
    )
    latex = render_resume(tailored)
    pdf = build_resume_pdf(tailored)
    return jsonify(
        {
            "resume": tailored,
            "latex": latex,
            "pdf_base64": base64.b64encode(pdf).decode("ascii"),
            "base_resume_id": stored["id"],
        }
    )


@controller.post("")
def save():
    command = validated(SaveResumeDocument)
    try:
        document = normalize_resume_document(command.document)
    except ResumeValidationError as error:
        raise APIError(400, f"Invalid resume sections. {error}") from None
    version = (
        _owned_version(command.document_version_id)
        if command.document_version_id
        else None
    )
    if command.parent_id and resumes.get_document(
        g.user_id, str(command.parent_id)
    ) is None:
        raise APIError(400, "The parent resume JSON was not found.")
    pdf_path = None
    pdf_sha256 = None
    if command.pdf_file_id:
        path = user_path(command.pdf_file_id)
        if not path.endswith(".pdf"):
            raise APIError(400, "Choose a PDF for the resume JSON.")
        if version is not None and version.get("pdf_file_id") != path:
            raise APIError(400, "The PDF must match the saved resume version.")
        raw = files.read_file(path, g.access_token)
        pdf_path = path
        pdf_sha256 = sha256(raw).hexdigest()
    saved = resumes.save_document(
        g.user_id,
        name=command.name,
        document=document,
        parent_id=str(command.parent_id) if command.parent_id else None,
        document_version_id=(
            str(command.document_version_id)
            if command.document_version_id
            else None
        ),
        pdf_path=pdf_path,
        pdf_sha256=pdf_sha256,
    )
    return jsonify({"id": saved["id"], "name": saved["name"]}), 201
