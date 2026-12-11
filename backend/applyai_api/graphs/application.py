import re
from datetime import date
from decimal import Decimal, InvalidOperation

from langgraph.graph import END, START, StateGraph

from ..errors import APIError
from .context import cited_facts
from .model import generate
from .output import ApplicationAnswers, JobReply
from .state import State

ALIASES = {
    "full name": "fullName", "legal name": "fullName", "preferred name": "preferredName",
    "phone": "phone", "phone number": "phone", "mobile number": "phone",
    "contact number": "phone", "email": "email", "email address": "email",
    "personal email": "email", "linkedin": "linkedin", "github": "github",
    "portfolio": "portfolio", "postal code": "postalCode", "zip code": "postalCode",
}


def label_key(label: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", label.casefold()))


def fits(question: dict, value: str | list[str] | None) -> bool:
    kind = question["kind"]
    options = question["options"]
    if kind == "multi_choice":
        return (
            isinstance(value, list) and bool(value)
            and len(set(value)) == len(value) and all(item in options for item in value)
        )
    if not isinstance(value, str) or not value.strip():
        return False
    if len(value) > (question.get("max_length") or 8_000):
        return False
    if kind == "choice":
        return value in options
    if kind == "email":
        return re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value) is not None
    if kind == "phone":
        digits = sum(char.isdigit() for char in value)
        return 7 <= digits <= 18 and re.fullmatch(r"[\d+().\s-]+", value) is not None
    if kind in {"number", "date"}:
        try:
            return Decimal(value).is_finite() if kind == "number" else (
                date.fromisoformat(value).isoformat() == value
            )
        except (ValueError, InvalidOperation):
            return False
    return kind == "text"


def answer(question: dict, status: str, value=None, *, fact_ids=(), reason="") -> dict:
    return {
        "field_id": question["id"], "status": status, "value": value,
        "fact_ids": list(fact_ids), "reason": reason, "approved": False,
    }
