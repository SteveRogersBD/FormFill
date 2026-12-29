import json
from pathlib import Path
from urllib.parse import urlparse

from jsonschema import Draft202012Validator

SCHEMA_PATH = (
    Path(__file__).resolve().parents[2] / "shared" / "resume-sections.schema.json"
)
SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
SECTION_ORDER = tuple(
    SCHEMA["properties"]["sections"]["items"]["properties"]["section"]["enum"]
)
VALIDATOR = Draft202012Validator(SCHEMA)


class ResumeValidationError(ValueError):
    """The resume data does not match the shared parser/builder schema."""


def _validate_shape(payload) -> None:
    errors = sorted(VALIDATOR.iter_errors(payload), key=lambda error: list(error.path))
    if not errors:
        return
    first = errors[0]
    where = ".".join(str(part) for part in first.path) or "document"
    raise ResumeValidationError(f"{where}: {first.message}")


def _clean_links(links: list[dict], where: str) -> list[dict]:
    cleaned = []
    for link in links:
        label = link["label"].strip()
        url = link["url"].strip()
        parsed = urlparse(url)
        valid_url = (
            not any(char.isspace() for char in url)
            and parsed.scheme in {"http", "https"}
            and bool(parsed.hostname)
        )
        if valid_url:
            try:
                parsed.port
            except ValueError:
                valid_url = False
        if not label or not valid_url:
            raise ResumeValidationError(
                f"{where}: links need a label and an http or https URL."
            )
        cleaned.append({"label": label, "url": url})
    return cleaned


ALLOWED_FIELDS = {
    "education": ("title", "subtitle", "location", "start_date", "end_date", "text"),
    "skills": ("title", "text"),
    "experience": (
        "title",
        "subtitle",
        "location",
        "start_date",
        "end_date",
        "text",
        "bullets",
    ),
    "projects": ("title", "start_date", "end_date", "bullets", "links"),
    "achievements": ("title",),
}


def _check_entry(row: dict, where: str) -> None:
    section = row["section"]
    required = {
        "education": ("title", "subtitle"),
        "skills": ("title", "text"),
        "experience": ("title", "subtitle"),
        "projects": ("title",),
        "achievements": ("title",),
    }[section]
    missing = [field for field in required if not row[field]]
    if missing:
        raise ResumeValidationError(
            f"{where}: {section} needs {', '.join(missing)}."
        )
    allowed = set(ALLOWED_FIELDS[section])
    unused = [
        field
        for field, value in row.items()
        if field != "section" and field not in allowed and value
    ]
    if unused:
        raise ResumeValidationError(
            f"{where}: {section} does not use {', '.join(unused)}."
        )


def normalize_resume_document(payload) -> dict:
    _validate_shape(payload)
    rows = []
    for index, raw in enumerate(payload["sections"]):
        where = f"sections.{index}"
        row = {
            key: raw[key].strip()
            for key in (
                "section",
                "title",
                "subtitle",
                "location",
                "start_date",
                "end_date",
                "text",
            )
        }
        row["bullets"] = [bullet.strip() for bullet in raw["bullets"]]
        if any(not bullet for bullet in row["bullets"]):
            raise ResumeValidationError(f"{where}: bullets cannot be empty.")
        row["links"] = _clean_links(raw["links"], where)
        if row["section"] == "skills":
            row["title"] = row["title"].rstrip(":").strip()
        _check_entry(row, where)
        rows.append(row)
    if not rows:
        raise ResumeValidationError("sections: the resume has no section rows.")
    rows.sort(key=lambda row: SECTION_ORDER.index(row["section"]))
    return {"sections": rows}
