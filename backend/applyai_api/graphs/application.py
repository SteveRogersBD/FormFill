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


def prepare(state: State) -> dict:
    context = state["context"]
    target = state["turn"].get("field_id")
    questions = context["questions"]
    if target and not any(q["id"] == target for q in questions):
        raise APIError(404, "Question not found.")
    previous = (state.get("current") or {}).get("answers", [])
    answers = {item["field_id"]: item for item in previous}
    pending = []
    for question in questions:
        field_id = question["id"]
        if target and field_id != target:
            continue
        if question["kind"] == "file" or (question["sensitive"] and not context["share_sensitive"]):
            answers[field_id] = answer(question, "manual", reason="Complete this field yourself.")
            continue
        if target:
            pending.append(question)
            continue
        if field_id in answers and answers[field_id]["status"] in {"existing", "edited"}:
            continue
        if field_id in answers and answers[field_id]["approved"]:
            continue
        value = question["current_value"]
        if value not in (None, "", []):
            answers[field_id] = answer(question, "existing", value)
            continue
        label = label_key(question["label"])
        key = ALIASES.get(label)
        value = context["approved_answers"].get(label, context["facts"].get(key))
        if isinstance(value, (str, list)) and all(isinstance(x, str) for x in value) and (
            fits(question, value)
        ):
            fact_ids = [key] if key in context["facts"] else []
            answers[field_id] = answer(question, "proposed", value, fact_ids=fact_ids)
        else:
            pending.append(question)
    return {"pending": pending, "answers": answers}


def draft(state: State) -> dict:
    context = state["context"]
    result = generate(
        state["run"],
        context["rules"],
        {"job": context["job"], "facts": context["facts"],
         "approved_answers": context["approved_answers"]},
        {**state["turn"], "requested_questions": state["pending"]},
        ApplicationAnswers,
    )
    return {"generated": result.answers}
