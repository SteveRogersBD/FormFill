from dataclasses import dataclass

MODEL_HEADER = "X-ApplyAI-Model"
LOCAL_PROVIDER = "ollama"
CLOUD_PROVIDER = "openai"


@dataclass(frozen=True)
class ModelChoice:
    id: str
    provider: str
    model: str
    label: str


def model_id(provider: str, model: str) -> str:
    return f"{provider}:{model}"
