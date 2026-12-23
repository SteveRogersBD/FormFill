from flask import Blueprint, current_app, jsonify

from ..ai_models import (
    LOCAL_PROVIDER,
    configured_models,
    default_model_id,
    ollama_availability,
)
from .workflow_inputs import authenticate

controller = Blueprint("models", __name__, url_prefix="/api")
controller.before_request(authenticate)


@controller.get("/models")
def list_models():
    settings = current_app.config
    models = []
    for choice in configured_models(settings):
        available = True
        detail = ""
        if choice.provider == LOCAL_PROVIDER:
            available, detail = ollama_availability(settings, choice.model)
        item = {
            "id": choice.id,
            "provider": choice.provider,
            "model": choice.model,
            "label": choice.label,
            "available": available,
        }
        if detail:
            item["detail"] = detail
        models.append(item)
    return jsonify({"models": models, "default": default_model_id(settings)})
