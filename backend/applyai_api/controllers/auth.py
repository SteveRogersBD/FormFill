from flask import Blueprint, g, jsonify

from ..db import auth
from ..errors import APIError
from .request_auth import require_user
from .request_data import json_body

controller = Blueprint("auth", __name__, url_prefix="/api/auth")
