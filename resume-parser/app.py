from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge

from resume_parser.errors import ParserError
from resume_parser.extract import MAX_SOURCE_CHARS, extract_source
from resume_parser.llm import parse_resume
from resume_parser.settings import Settings

MAX_UPLOAD_BYTES = 11 * 1024 * 1024
SUPPORTED_FORMATS = {"text", "tex"}


def read_source() -> tuple[str, str]:
    if request.files:
        upload = request.files.get("file")
        if upload is None or not upload.filename:
            raise ParserError(400, "Upload a resume file in the file field.")
        return extract_source(upload.filename, upload.read())
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ParserError(400, "Upload a resume file or send JSON with text.")
    extra = set(payload) - {"text", "format"}
    if extra:
        raise ParserError(400, f"Unknown fields: {', '.join(sorted(extra))}.")
    text = payload.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ParserError(400, "Provide resume text.")
    source_format = payload.get("format")
    if source_format is None:
        source_format = (
            "tex"
            if "\\documentclass" in text or "\\section" in text
            else "text"
        )
    if source_format not in SUPPORTED_FORMATS:
        raise ParserError(400, "Resume format must be text or tex.")
    text = text.strip()
    if len(text) > MAX_SOURCE_CHARS:
        raise ParserError(413, "The resume text is too long. Use a smaller document.")
    return text, source_format


def create_app() -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES

    @app.errorhandler(ParserError)
    def handle_parser_error(error: ParserError):
        return jsonify({"error": error.message}), error.status

    @app.errorhandler(RequestEntityTooLarge)
    def handle_too_large(_error):
        return jsonify({"error": "The resume file is too large."}), 413

    @app.errorhandler(HTTPException)
    def handle_http_error(error: HTTPException):
        return jsonify({"error": error.description}), error.code

    @app.get("/health")
    def health():
        return jsonify({"ok": True, "service": "resume-parser"})

    @app.post("/parse")
    def parse():
        text, source_format = read_source()
        model = request.headers.get("X-ApplyAI-Model", "").strip()
        return jsonify(parse_resume(text, source_format, model))

    return app


app = create_app()


if __name__ == "__main__":
    settings = Settings.from_env()
    app.run(host=settings.host, port=settings.port)
