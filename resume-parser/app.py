from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge

from resume_parser.errors import ParserError
from resume_parser.llm import parse_resume
from resume_parser.settings import Settings

MAX_UPLOAD_BYTES = 11 * 1024 * 1024
SUPPORTED_FORMATS = {"text", "tex"}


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

    return app


app = create_app()


if __name__ == "__main__":
    settings = Settings.from_env()
    app.run(host=settings.host, port=settings.port)
