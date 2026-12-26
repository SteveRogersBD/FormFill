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
    "full name": "fullName",
    "legal name": "fullName",
    "preferred name": "preferredName",
    "phone": "phone",
    "phone number": "phone",
    "mobile number": "phone",
    "contact number": "phone",
    "contact phone": "phone",
    "email": "email",
    "email address": "email",
    "personal email": "email",
    "linkedin": "linkedin",
    "github": "github",
    "portfolio": "portfolio",
    "postal code": "postalCode",
    "zip code": "postalCode",
}


def label_key(label: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", label.casefold()))


def fits(question: dict, value: str | list[str] | None) -> bool:
    kind = question["kind"]
    options = question["options"]
    if kind == "multi_choice":
        return (
            isinstance(value, list)
            and bool(value)
            and all(isinstance(item, str) for item in value)
            and len(set(value)) == len(value)
            and all(item in options for item in value)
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
            return (
                Decimal(value).is_finite()
                if kind == "number"
                else (date.fromisoformat(value).isoformat() == value)
            )
        except (ValueError, InvalidOperation):
            return False
    return kind == "text"


def answer(question: dict, status: str, value=None, *, fact_ids=(), reason="") -> dict:
    return {
        "field_id": question["id"],
        "status": status,
        "value": value,
        "fact_ids": list(fact_ids),
        "reason": reason,
        "approved": False,
    }


def prepare(state: State) -> dict:
    context = state["context"]
    target = state["turn"].get("field_id")
    questions = context["questions"]
    if target and state.get("current") is None:
        raise APIError(409, "Generate the application plan before revising one answer.")
    if target and not any(q["id"] == target for q in questions):
        raise APIError(404, "Question not found.")
    previous = (state.get("current") or {}).get("answers", [])
    answers = {item["field_id"]: item for item in previous}
    pending = []
    for question in questions:
        field_id = question["id"]
        if target and field_id != target:
            continue
        if question["kind"] == "file" or (
            question["sensitive"] and not context["share_sensitive"]
        ):
            if field_id in answers:
                continue
            answers[field_id] = answer(
                question, "manual", reason="Complete this field yourself."
            )
            continue
        if target:
            pending.append(question)
            continue
        if field_id in answers and answers[field_id]["status"] in {
            "existing",
            "edited",
        }:
            continue
        if field_id in answers and answers[field_id]["approved"]:
            continue
        value = question["current_value"]
        if value not in (None, "", []):
            answers[field_id] = answer(question, "existing", value)
            continue
        label = label_key(question["label"])
        key = "preferredName" if "preferred name" in label else ALIASES.get(label)
        value = context["approved_answers"].get(label, context["facts"].get(key))
        if (
            isinstance(value, (str, list))
            and all(isinstance(x, str) for x in value)
            and (fits(question, value))
        ):
            fact_ids = (
                [key]
                if key in context["facts"] and label not in context["approved_answers"]
                else []
            )
            answers[field_id] = answer(question, "proposed", value, fact_ids=fact_ids)
        elif key == "preferredName":
            answers[field_id] = answer(
                question, "needs_input", reason="Save or confirm your preferred name."
            )
        else:
            pending.append(question)
    return {"pending": pending, "answers": answers}


def draft(state: State) -> dict:
    context = state["context"]
    result = generate(
        state["run"],
        context["rules"],
        {
            "job": context["job"],
            "facts": context["facts"],
            "approved_answers": context["approved_answers"],
        },
        {**state["turn"], "requested_questions": state["pending"]},
        ApplicationAnswers,
    )
    return {"generated": result.answers}


def finalize(state: State) -> dict:
    context = state["context"]
    by_id = {q["id"]: q for q in state["pending"]}
    answers = dict(state["answers"])
    choices = {}
    duplicates = set()
    for item in state.get("generated", []):
        if item.field_id in choices:
            duplicates.add(item.field_id)
        choices[item.field_id] = item

    for field_id, question in by_id.items():
        item = choices.get(field_id)
        reason = "The model did not provide a usable answer."
        if item and field_id not in duplicates:
            facts = context["facts"]
            references = cited_facts(item.fact_ids, facts)
            label = label_key(question["label"])
            key = "preferredName" if "preferred name" in label else ALIASES.get(label)
            approved = context["approved_answers"].get(label)
            exact = approved if approved is not None else facts.get(key)
            value = exact if key or approved is not None else item.value
            if (
                key is None
                and approved is None
                and question["kind"] in {"phone", "email"}
            ):
                contact_key = question["kind"]
                value = facts.get(contact_key) if references == [contact_key] else None
            if exact is not None:
                references = [key] if approved is None else []
            label_words = set(label.split())
            unsupported_work_contact = bool(
                {"work", "business", "office"} & label_words
                and {"email", "phone", "number"} & label_words
                and approved is None
            )
            if (
                item.status == "proposed"
                and (references or exact is not None)
                and not unsupported_work_contact
                and fits(question, value)
            ):
                answers[field_id] = answer(
                    question, "proposed", value, fact_ids=references
                )
                continue
            reason = item.reason[:500] or reason
        # Preserve an earlier draft if a requested revision could not be validated.
        if state["turn"].get("field_id") and field_id in answers:
            return {
                "result": {
                    "kind": "application_plan",
                    "answers": [answers[q["id"]] for q in context["questions"]],
                    "notes": [f"Revision could not be applied: {reason}"],
                }
            }
        answers[field_id] = answer(question, "needs_input", reason=reason)

    ordered = [answers[q["id"]] for q in context["questions"]]
    return {"result": {"kind": "application_plan", "answers": ordered, "notes": []}}


def chat(state: State) -> dict:
    context = state["context"]
    reply = generate(
        state["run"],
        context["rules"]
        + "\nAnswer the applicant's question about this job or their fit."
        + " Keep the reply short: at most 100 words, in plain text.",
        {"job": context["job"], "facts": context["facts"]},
        state["turn"],
        JobReply,
    )
    references = cited_facts(reply.fact_ids, context["facts"])
    if references is None:
        raise APIError(422, "The reply referenced unavailable profile evidence.")
    return {
        "result": {
            **(
                state.get("current")
                or {"kind": "application_plan", "answers": [], "notes": []}
            ),
            "reply": {"text": reply.text, "fact_ids": references},
        }
    }


def build_graph():
    graph = StateGraph(State)
    graph.add_node("prepare", prepare)
    graph.add_node("draft", draft)
    graph.add_node("finalize", finalize)
    graph.add_node("chat", chat)
    graph.add_conditional_edges(
        START,
        lambda state: "chat" if state["turn"].get("chat") else "prepare",
        ["chat", "prepare"],
    )
    graph.add_conditional_edges(
        "prepare",
        lambda state: "draft" if state["pending"] else "finalize",
        ["draft", "finalize"],
    )
    graph.add_edge("draft", "finalize")
    graph.add_edge("finalize", END)
    graph.add_edge("chat", END)
    return graph.compile()


graph = build_graph()
