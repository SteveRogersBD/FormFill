import re
from hashlib import sha256

from flask import g

from ..db import files
from ..errors import APIError
from ..graphs.context import profile_facts, prompt, reference_prompt
from ..graphs.document_io import docx_paragraphs, extract_text
from .files import user_path
from .workflow_inputs import profile

LETTER_SLOTS = ("opening", "technical_evidence", "company_fit", "closing")
EDITABLE_SECTIONS = {
    "skills",
    "technical skills",
    "core skills",
    "key skills",
    "skills and tools",
    "technologies",
    "tools and technologies",
    "technical proficiencies",
    "technical skills and tools",
    "skills and experience",
    "experience",
    "work experience",
    "professional experience",
    "relevant experience",
    "technical experience",
    "engineering experience",
    "software experience",
    "employment",
    "employment history",
    "work history",
    "projects",
    "project experience",
    "personal projects",
    "selected projects",
    "academic projects",
    "key projects",
    "technical projects",
    "relevant projects",
    "side projects",
    "notable projects",
    "software projects",
    "open source",
}
BLOCKED_SECTIONS = {
    "education",
    "academic background",
    "achievements",
    "awards",
    "honors",
    "honors and awards",
    "awards and honors",
    "certifications",
    "licenses",
    "summary",
    "professional summary",
    "profile",
    "objective",
    "about",
    "publications",
    "leadership",
    "activities",
    "volunteer",
    "volunteering",
    "interests",
    "references",
    "languages",
    "coursework",
}
PROTECTED_LINE = re.compile(
    r"(?:\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}\b"
    r"|\b(?:19|20)\d{2}\s*[–—-]\s*(?:(?:19|20)\d{2}|present)\b"
    r"|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|https?://|www\.|(?:github|linkedin)\.com/)",
    re.I,
)


def uploaded_file(file_id: str) -> tuple[bytes, str]:
    path = user_path(file_id)
    return files.read_file(path, g.access_token), path.rsplit(".", 1)[1]


def starter_fields(applicant: dict) -> list[dict]:
    fields = [{"id": key, "text": "", "editable": True} for key in LETTER_SLOTS]
    fields.insert(
        0, {"id": "greeting", "text": "Dear Hiring Team,", "editable": False}
    )
    signature = "Sincerely,\n" + str(applicant.get("fullName") or "")
    fields.append({"id": "signature", "text": signature, "editable": False})
    return fields


def heading_key(text: str) -> str:
    clean = " ".join(text.replace("&", "and").split()).strip(" :|—-–").lower()
    return clean if len(clean) <= 40 else ""


def restrict_resume_paragraphs(paragraphs: list[dict]) -> None:
    section = None
    found_heading = False
    for item in paragraphs:
        text = item["text"]
        if not text.strip():
            item["editable"] = False
            continue
        heading = heading_key(text)
        if heading in EDITABLE_SECTIONS:
            section = True
            found_heading = True
            item["editable"] = False
            continue
        if heading in BLOCKED_SECTIONS:
            section = False
            found_heading = True
            item["editable"] = False
            continue
        prefix = heading_key(text.partition(":")[0]) if ":" in text else ""
        if prefix in EDITABLE_SECTIONS:
            item["editable"] = True
            found_heading = True
            continue
        if prefix in BLOCKED_SECTIONS:
            item["editable"] = False
            found_heading = True
            continue
        item["editable"] = bool(section) and not PROTECTED_LINE.search(text)
    if not found_heading:
        for item in paragraphs:
            item["editable"] = bool(item["text"].strip()) and not PROTECTED_LINE.search(
                item["text"]
            )


def draft_context(kind: str, command, *, format: str) -> dict:
    resume_tex = command.resume_tex if kind == "resume" and format == "latex" else ""
    if kind == "resume" and format == "latex":
        source = resume_tex.strip()
        if not source:
            raise APIError(400, "Supply the current LaTeX resume as resume_tex.")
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
    explicit_editable = any(
        "editable" in item.model_fields_set for item in command.paragraphs
    )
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
        if kind == "resume":
            raise APIError(400, "Supply an owned DOCX or editable paragraphs.")
        paragraphs = starter_fields(applicant)
    if len({item["id"] for item in paragraphs}) != len(paragraphs):
        raise APIError(400, "Paragraph IDs must be unique.")
    if not any(item["editable"] for item in paragraphs):
        raise APIError(400, "Provide at least one editable paragraph.")

    revision = (
        command.draft_revision or file_revision or sha256(repr(paragraphs).encode()).hexdigest()
    )
    edit_existing = kind == "resume" and format == "docx"
    if edit_existing:
        if not explicit_editable:
            restrict_resume_paragraphs(paragraphs)
            if not any(item["editable"] for item in paragraphs):
                raise APIError(
                    422, "No skills, experience, or project text was found to edit."
                )
        context = {
            "workflow": kind,
            "mode": "tailor",
            "format": format,
            "job": command.job.model_dump(),
            "facts": {
                f"document.{item['id']}": item["text"]
                for item in paragraphs
                if item["text"]
            },
            "rules": prompt("resume_edit.txt"),
            "paragraphs": paragraphs,
            "draft_revision": revision,
            "word_snapshot": word_snapshot,
            "edit_existing": True,
        }
        source_id = command.resume_file_id
        if source_id:
            data, suffix = uploaded_file(source_id)
            context["facts"]["uploadedResume"] = extract_text(data, suffix)
        return context

    context = {
        "workflow": kind,
        "mode": "tailor",
        "format": format,
        "job": command.job.model_dump(),
        "facts": profile_facts(applicant, document=True),
        "rules": prompt(f"{kind}.txt"),
        "paragraphs": paragraphs,
        "draft_revision": revision,
        "word_snapshot": word_snapshot,
    }
    source_id = command.resume_file_id
    if source_id:
        data, suffix = uploaded_file(source_id)
        context["facts"]["uploadedResume"] = extract_text(data, suffix)
    context["template"] = command.template or prompt("cover_letter.txt.template")
    context["reference"] = reference_prompt(kind)
    return context
