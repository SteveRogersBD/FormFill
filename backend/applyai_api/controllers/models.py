from flask import Blueprint

from .workflow_inputs import authenticate

controller = Blueprint("models", __name__, url_prefix="/api")
controller.before_request(authenticate)
