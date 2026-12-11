from typing import Any

from flask import current_app

from ..errors import APIError
from .client import api_request

SESSIONS = "/rest/v1/workflow_sessions"
USAGE = "/rest/v1/workflow_usage"
