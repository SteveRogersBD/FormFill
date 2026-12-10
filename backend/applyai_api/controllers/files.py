import re
from uuid import uuid4

from flask import Blueprint, g, jsonify, request
from werkzeug.utils import secure_filename

from ..db import files
from ..errors import APIError
from .request_auth import require_user
from .request_data import json_body

controller = Blueprint("files", __name__, url_prefix="/api/files")
FILE_ID = re.compile(r"[0-9a-f]{32}_[A-Za-z0-9_.-]{1,160}\.(?:pdf|docx)")
CONTENT_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

@controller.before_request
def authenticate() -> None:
    if request.method != "OPTIONS":
        require_user()


def user_path(file_id: str) -> str:
    if FILE_ID.fullmatch(file_id) is None:
        raise APIError(404, "File not found.")
    return f"{g.user_id}/{file_id}"
