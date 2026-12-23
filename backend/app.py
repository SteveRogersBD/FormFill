from flask import Flask, current_app, jsonify, request
from werkzeug.exceptions import HTTPException

from applyai_api.config import configure
from applyai_api.controllers.applications import controller as application_controller
from applyai_api.controllers.auth import controller as auth_controller
from applyai_api.controllers.cover_letter import controller as cover_letter_controller
from applyai_api.controllers.document_versions import (
    controller as document_versions_controller,
)
from applyai_api.controllers.files import controller as files_controller
from applyai_api.controllers.models import controller as models_controller
from applyai_api.controllers.resume import controller as resume_controller
from applyai_api.controllers.users import controller as users_controller
from applyai_api.controllers.workflow_sessions import (
    controller as workflow_sessions_controller,
)
from applyai_api.db.client import SupabaseError, close_supabase

AUTH_MESSAGES = {
    "bad_jwt": (401, "Credentials or session token are invalid."),
    "email_not_confirmed": (403, "Confirm your email before signing in."),
    "invalid_credentials": (401, "Email or password is incorrect."),
    "invalid_grant": (401, "Credentials or session token are invalid."),
    "refresh_token_already_used": (401, "This refresh token has already been used."),
    "refresh_token_not_found": (401, "The refresh token is invalid or expired."),
    "signup_disabled": (403, "Account signup is disabled."),
    "weak_password": (400, "The password does not meet the project's requirements."),
}


def handle_supabase_error(error: SupabaseError):
    if error.code in {"42703", "PGRST204"} and request.endpoint in {
        "applications.create_history",
        "applications.update_history",
    }:
        return jsonify(
            {"error": "Application history needs Supabase migration 013 before it can save answers and document versions."}
        ), 503
    if error.status == 429:
        return jsonify({"error": "Too many requests. Try again later."}), 429
    if error.status >= 500:
        return jsonify({"error": "Supabase is temporarily unavailable."}), 502
    if error.code in AUTH_MESSAGES:
        status, message = AUTH_MESSAGES[error.code]
        return jsonify({"error": message}), status
    if error.status == 401:
        return jsonify({"error": "Credentials or session token are invalid."}), 401
    if error.status == 403:
        return jsonify({"error": "This account cannot perform that action."}), 403
    if error.status == 404 and request.blueprint == "files":
        return jsonify({"error": "File or storage bucket not found."}), 404
    if error.status in {400, 409, 413, 415, 422}:
        return jsonify({"error": "Supabase rejected the request."}), error.status
    return jsonify({"error": "Unable to complete the Supabase request."}), 502


def handle_http_error(error: HTTPException):
    response = error.get_response()
    response.set_data(current_app.json.dumps({"error": error.description}))
    response.content_type = "application/json"
    return response


def set_response_headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.vary.add("Origin")
    origin = request.headers.get("Origin")
    if origin in current_app.config["ALLOWED_ORIGINS"]:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Headers"] = (
            "Authorization, Content-Type, X-ApplyAI-Model"
        )
        response.headers["Access-Control-Allow-Methods"] = (
            "GET, POST, PATCH, DELETE, OPTIONS"
        )
    return response


def health():
    return jsonify({"ok": True})


def create_app() -> Flask:
    app = Flask(__name__, static_folder=None)
    configure(app)
    app.teardown_appcontext(close_supabase)
    app.register_error_handler(SupabaseError, handle_supabase_error)
    app.register_error_handler(HTTPException, handle_http_error)
    app.after_request(set_response_headers)

    app.add_url_rule("/health", view_func=health)
    app.register_blueprint(auth_controller)
    app.register_blueprint(users_controller)
    app.register_blueprint(models_controller)
    app.register_blueprint(files_controller)
    app.register_blueprint(document_versions_controller)
    app.register_blueprint(application_controller)
    app.register_blueprint(cover_letter_controller)
    app.register_blueprint(resume_controller)
    app.register_blueprint(workflow_sessions_controller)
    return app


app = create_app()
