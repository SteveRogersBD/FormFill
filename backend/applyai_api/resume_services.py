import httpx
from flask import current_app, has_request_context, request

from .ai_models import MODEL_HEADER, resolve_model
from .errors import APIError
from .resume_schema import ResumeValidationError, normalize_resume_document

MAX_PDF_BYTES = 5 * 1024 * 1024


def _service_url(config_key: str, label: str) -> str:
    value = str(current_app.config.get(config_key) or "").strip().rstrip("/")
    if not value:
        raise APIError(503, f"The {label} service is not configured.")
    return value


def _timeout() -> float:
    return float(current_app.config.get("RESUME_SERVICE_TIMEOUT", 180))


def _post(
    url: str,
    *,
    json: dict,
    headers: dict | None = None,
    service: str,
) -> httpx.Response:
    try:
        return httpx.post(url, json=json, headers=headers, timeout=_timeout())
    except httpx.TimeoutException:
        raise APIError(504, f"The {service} timed out. Try again.") from None
    except httpx.HTTPError:
        raise APIError(
            503,
            f"The {service} is not reachable. "
            f"Start the {service} service, then try again.",
        ) from None


def _error(response: httpx.Response, service: str) -> APIError:
    try:
        message = response.json().get("error")
    except (ValueError, AttributeError):
        message = None
    if not isinstance(message, str) or not message.strip():
        message = f"The {service} service failed."
    if 400 <= response.status_code < 500:
        return APIError(response.status_code, message)
    return APIError(502, message)


def parser_model() -> str:
    requested = request.headers.get(MODEL_HEADER) if has_request_context() else None
    choice = resolve_model(current_app.config, requested)
    return choice.id if choice.provider in {"openai", "ollama"} else ""


def parse_resume_source(text: str, source_format: str | None) -> dict:
    url = _service_url("RESUME_PARSER_URL", "resume parser")
    headers = {"Content-Type": "application/json"}
    model = parser_model()
    if model:
        headers[MODEL_HEADER] = model
    payload = {"text": text}
    if source_format:
        payload["format"] = source_format
    response = _post(
        f"{url}/parse", json=payload, headers=headers, service="resume parser"
    )
    if response.status_code != 200:
        raise _error(response, "resume parser")
    try:
        document = normalize_resume_document(response.json())
    except (ValueError, ResumeValidationError) as error:
        raise APIError(502, f"The resume parser returned invalid JSON. {error}") from None
    return document


def _builder_payload(document: dict) -> dict:
    return normalize_resume_document(document)


def render_resume(document: dict) -> str:
    url = _service_url("RESUME_BUILDER_URL", "resume builder")
    response = _post(
        f"{url}/render",
        json=_builder_payload(document),
        service="resume builder",
    )
    if response.status_code != 200:
        raise _error(response, "resume builder")
    try:
        latex = response.json()["latex"]
    except (ValueError, KeyError, TypeError):
        raise APIError(502, "The resume builder returned invalid LaTeX.") from None
    if (
        not isinstance(latex, str)
        or len(latex) > 100_000
        or not latex.strip().startswith("\\documentclass")
    ):
        raise APIError(502, "The resume builder returned invalid LaTeX.")
    return latex


def build_resume_pdf(document: dict) -> bytes:
    url = _service_url("RESUME_BUILDER_URL", "resume builder")
    response = _post(
        f"{url}/build",
        json=_builder_payload(document),
        service="resume builder",
    )
    if response.status_code != 200:
        raise _error(response, "resume builder")
    if not response.headers.get("content-type", "").startswith("application/pdf"):
        raise APIError(502, "The resume builder did not return a PDF.")
    pdf = response.content
    if pdf[:5] != b"%PDF-":
        raise APIError(502, "The resume builder did not return a PDF.")
    if len(pdf) > MAX_PDF_BYTES:
        raise APIError(413, "The built resume PDF is larger than 5 MB.")
    return pdf
