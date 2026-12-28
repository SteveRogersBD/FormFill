import json
from pathlib import Path

from jsonschema import Draft202012Validator

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "shared" / "resume-sections.schema.json"
SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
SECTION_ORDER = tuple(
    SCHEMA["properties"]["sections"]["items"]["properties"]["section"]["enum"]
)
VALIDATOR = Draft202012Validator(SCHEMA)


class ResumeValidationError(ValueError):
    """The resume data does not match the shared parser/builder schema."""


def validate_shape(payload) -> None:
    errors = sorted(VALIDATOR.iter_errors(payload), key=lambda error: list(error.path))
    if not errors:
        return
    first = errors[0]
    where = ".".join(str(part) for part in first.path) or "document"
    raise ResumeValidationError(f"{where}: {first.message}")
