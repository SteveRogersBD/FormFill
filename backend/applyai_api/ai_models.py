from dataclasses import dataclass

import httpx

from .errors import APIError

MODEL_HEADER = "X-ApplyAI-Model"
LOCAL_PROVIDER = "ollama"
CLOUD_PROVIDER = "openai"
OPENROUTER_PROVIDER = "openrouter"


@dataclass(frozen=True)
class ModelChoice:
    id: str
    provider: str
    model: str
    label: str


def model_id(provider: str, model: str) -> str:
    return f"{provider}:{model}"


def configured_models(settings) -> list[ModelChoice]:
    choices: list[ModelChoice] = []
    local_model = str(settings.get("OLLAMA_MODEL") or "").strip()
    if local_model:
        choices.append(
            ModelChoice(
                model_id(LOCAL_PROVIDER, local_model),
                LOCAL_PROVIDER,
                local_model,
                f"{local_model} (local, Ollama)",
            )
        )
    cloud_model = str(settings.get("OPENAI_MODEL") or "").strip()
    if cloud_model and str(settings.get("OPENAI_API_KEY") or "").strip():
        choices.append(
            ModelChoice(
                model_id(CLOUD_PROVIDER, cloud_model),
                CLOUD_PROVIDER,
                cloud_model,
                f"{cloud_model} (OpenAI)",
            )
        )
    router_model = str(settings.get("OPENROUTER_MODEL") or "").strip()
    if router_model and str(settings.get("OPENROUTER_API_KEY") or "").strip():
        choices.append(
            ModelChoice(
                model_id(OPENROUTER_PROVIDER, router_model),
                OPENROUTER_PROVIDER,
                router_model,
                f"{router_model} (OpenRouter)",
            )
        )
    return choices


def default_model_id(settings) -> str:
    choices = configured_models(settings)
    for choice in choices:
        if choice.provider == LOCAL_PROVIDER:
            return choice.id
    return choices[0].id if choices else ""


def resolve_model(settings, requested: str | None) -> ModelChoice:
    choices = configured_models(settings)
    wanted = (requested or "").strip() or default_model_id(settings)
    if not wanted:
        raise APIError(503, "No AI model is configured.")
    for choice in choices:
        if choice.id == wanted:
            return choice
    raise APIError(
        400, "The selected AI model is not available. Choose another model and try again."
    )


def ollama_availability(settings, model: str) -> tuple[bool, str]:
    try:
        response = httpx.get(f"{settings['OLLAMA_BASE_URL']}/api/tags", timeout=2.0)
        response.raise_for_status()
        payload = response.json()
        entries = payload.get("models") if isinstance(payload, dict) else None
        if not isinstance(entries, list):
            entries = []
    except (httpx.HTTPError, ValueError):
        return False, "Ollama is not reachable. Start Ollama, then choose Refresh models."
    names = {
        str(entry.get("name") or entry.get("model") or "")
        for entry in entries
        if isinstance(entry, dict)
    }
    if model not in names:
        return False, f"Model {model} is not installed. Run: ollama pull {model}, then choose Refresh models."
    return True, ""
