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


@controller.post("/upload-url")
def new_upload():
    filename = json_body().get("filename")
    if not isinstance(filename, str) or len(filename) > 255:
        raise APIError(400, "Provide a valid filename.")
    stem, dot, extension = secure_filename(filename).rpartition(".")
    extension = extension.lower()
    if not dot or not stem or extension not in CONTENT_TYPES:
        raise APIError(400, "Choose a PDF or DOCX file.")

    file_id = f"{uuid4().hex}_{stem[:160]}.{extension}"
    url = files.create_upload_url(user_path(file_id), g.access_token)
    return jsonify(
        {"id": file_id, "upload_url": url, "content_type": CONTENT_TYPES[extension]}
    ), 201


@controller.get("")
def list_files():
    try:
        limit = int(request.args.get("limit", "25"))
        offset = int(request.args.get("offset", "0"))
    except ValueError:
        raise APIError(400, "Limit and offset must be integers.") from None
    if not 1 <= limit <= 100 or not 0 <= offset <= 2_147_483_647:
        raise APIError(
            400, "Limit must be 1 to 100 and offset a valid non-negative integer."
        )

    rows = files.list_files(g.user_id, g.access_token, limit, offset)
    items = []
    for row in rows:
        file_id = row["name"]
        if FILE_ID.fullmatch(file_id):
            items.append(
                {
                    "id": file_id,
                    "filename": file_id.split("_", 1)[1],
                    "size": (row.get("metadata") or {}).get("size"),
                    "created_at": row.get("created_at"),
                }
            )
    return jsonify(
        {"files": items, "next_offset": offset + limit if len(rows) == limit else None}
    )


@controller.get("/<file_id>/download-url")
def download(file_id: str):
    url = files.create_download_url(user_path(file_id), g.access_token)
    return jsonify({"download_url": url, "expires_in": files.DOWNLOAD_TTL_SECONDS})


@controller.delete("/<file_id>")
def remove(file_id: str):
    if not files.delete_file(user_path(file_id), g.access_token):
        raise APIError(404, "File not found.")
    return "", 204
