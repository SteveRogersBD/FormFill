from hashlib import sha256

from flask import g

from ..db import files
from ..errors import APIError
from ..graphs.context import profile_facts, prompt, reference_prompt
from ..graphs.document_io import docx_paragraphs, extract_text
from .files import user_path
from .workflow_inputs import profile

RESUME_SLOTS = ("education", "skills", "experience", "projects", "achievements")
LETTER_SLOTS = ("opening", "technical_evidence", "company_fit", "closing")


def uploaded_file(file_id: str) -> tuple[bytes, str]:
    path = user_path(file_id)
    return files.read_file(path, g.access_token), path.rsplit(".", 1)[1]


def starter_fields(kind: str, applicant: dict) -> list[dict]:
    slots = RESUME_SLOTS if kind == "resume" else LETTER_SLOTS
    fields = [{"id": key, "text": "", "editable": True} for key in slots]
    if kind == "cover_letter":
        fields.insert(
            0, {"id": "greeting", "text": "Dear Hiring Team,", "editable": False}
        )
        signature = "Sincerely,\n" + str(applicant.get("fullName") or "")
        fields.append({"id": "signature", "text": signature, "editable": False})
    return fields


def selected_resume_entries(applicant: dict, command) -> dict:
    selected = {}
    for key, ids, legacy_prefix in (
        ("projects", command.project_ids, "imported-project-"),
        ("workExperience", command.experience_ids, "imported-"),
    ):
        if not ids:
            continue
        entries = applicant.get(key) or []
        indexed = {
            entry.get("id") if isinstance(entry, dict) else f"{legacy_prefix}{index}": entry
            for index, entry in enumerate(entries)
            if isinstance(entry, (dict, str))
        }
        if any(identifier not in indexed for identifier in ids):
            raise APIError(409, "A selected profile entry changed. Reopen the resume editor to refresh your choices.")
        selected[key] = [indexed[identifier] for identifier in dict.fromkeys(ids)]
    return selected


def draft_context(kind: str, command, *, format: str) -> dict:
    resume_tex = command.resume_tex if kind == "resume" and format == "latex" else ""
    if resume_tex.strip():
        source = resume_tex.strip()
        return {
            "workflow": kind,
            "mode": "edit",
            "format": format,
            "job": command.job.model_dump(),
            "resume_tex": source,
            "facts": {"resume": source},
            "draft_revision": command.draft_revision
            or sha256(source.encode()).hexdigest(),
        }
    applicant = profile()
    paragraphs = [item.model_dump() for item in command.paragraphs]
    file_revision = None
    word_snapshot = bool(paragraphs and format == "docx")
    if not paragraphs and command.file_id and format == "docx":
        data, suffix = uploaded_file(command.file_id)
        if suffix != "docx":
            raise APIError(400, "Choose a DOCX file to edit its paragraphs.")
        paragraphs = docx_paragraphs(data)
        file_revision = sha256(data).hexdigest()
        word_snapshot = True
        if not paragraphs:
            raise APIError(422, "The document has no editable paragraphs.")

    if not paragraphs:
        if kind == "resume" and format == "docx":
            raise APIError(400, "Supply an owned DOCX or editable paragraphs.")
        paragraphs = starter_fields(kind, applicant)
    if len({item["id"] for item in paragraphs}) != len(paragraphs):
        raise APIError(400, "Paragraph IDs must be unique.")
    if not any(item["editable"] for item in paragraphs):
        raise APIError(400, "Provide at least one editable paragraph.")
    if (
        kind == "resume"
        and format == "latex"
        and (tuple(item["id"] for item in paragraphs) != RESUME_SLOTS)
    ):
        raise APIError(400, "LaTeX resumes must use the template's five section IDs.")

    revision = (
        command.draft_revision
        or file_revision
        or sha256((resume_tex or repr(paragraphs)).encode()).hexdigest()
    )
    edit_existing = kind == "resume" and format == "docx"
    context = {
        "workflow": kind,
        "mode": "tailor",
        "format": format,
        "job": command.job.model_dump(),
        "facts": {} if edit_existing else profile_facts(applicant, document=True),
        "rules": prompt("resume_edit.txt" if edit_existing else f"{kind}.txt"),
        "paragraphs": paragraphs,
        "draft_revision": revision,
        "word_snapshot": word_snapshot,
    }
    if edit_existing:
        context["edit_existing"] = True
    source_id = command.resume_file_id or (
        command.file_id if format == "latex" else None
    )
    if source_id:
        data, suffix = uploaded_file(source_id)
        context["facts"]["uploadedResume"] = extract_text(data, suffix)
    if format != "latex" and not edit_existing:
        context["template"] = command.template or prompt(
            "resume.tex" if kind == "resume" else "cover_letter.txt.template"
        )
        context["reference"] = reference_prompt(kind)
    if format == "docx" and kind == "resume":
        context["facts"].update(
            {
                f"document.{item['id']}": item["text"]
                for item in paragraphs
                if item["text"]
            }
        )
    if format == "latex":
        context["structured_resume"] = True
        if resume_tex:
            context["resume_tex"] = resume_tex
        elif source_id:
            context["facts"] = {
                key: context["facts"][key]
                for key in ("uploadedResume", "projects", "workExperience")
                if key in context["facts"]
            }
        context["selected_entries"] = selected_resume_entries(applicant, command)
        context["contact"] = {
            key: applicant[key]
            for key in (
                "fullName",
                "city",
                "state",
                "email",
                "phone",
                "github",
                "linkedin",
                "portfolio",
            )
            if applicant.get(key)
        }
    return context
