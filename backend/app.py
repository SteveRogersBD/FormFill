from flask import Flask, current_app, jsonify, request
from werkzeug.exceptions import HTTPException

from applyai_api.config import configure
from applyai_api.controllers.auth import controller as auth_controller
from applyai_api.controllers.files import controller as files_controller
from applyai_api.controllers.users import controller as users_controller
from applyai_api.db.client import SupabaseError, close_supabase

AUTH_MESSAGES = {
    "email_not_confirmed": (403, "Confirm your email before signing in."),
    "invalid_credentials": (401, "Email or password is incorrect."),
    "invalid_grant": (401, "Credentials or session token are invalid."),
    "refresh_token_already_used": (401, "This refresh token has already been used."),
    "refresh_token_not_found": (401, "The refresh token is invalid or expired."),
    "signup_disabled": (403, "Account signup is disabled."),
    "weak_password": (400, "The password does not meet the project's requirements."),
}
