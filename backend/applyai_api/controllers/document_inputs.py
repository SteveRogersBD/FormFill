from hashlib import sha256

from flask import g

from ..db import files
from ..errors import APIError
from ..graphs.context import profile_facts, prompt, reference_prompt
from ..graphs.document_io import docx_paragraphs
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
        fields.insert(0, {"id": "greeting", "text": "Dear Hiring Team,", "editable": False})
        signature = "Sincerely,\n" + str(applicant.get("fullName") or "")
        fields.append({"id": "signature", "text": signature, "editable": False})
    return fields
