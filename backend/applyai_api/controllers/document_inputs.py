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
