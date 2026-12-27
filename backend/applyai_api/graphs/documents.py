import re
from collections import Counter

from ..errors import APIError
from .context import cited_facts
from .model import generate
from .output import DocumentDraft
from .state import State

NUMBER = re.compile(r"\d+(?:\.\d+)?")
LINK = re.compile(
    r"(?:https?://[^\s,;)]+|www\.[^\s,;)]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})",
    re.I,
)


def draft_document(state: State) -> dict:
    source = state["context"]
    model_context = {
        key: source[key]
        for key in (
            "job",
            "facts",
            "template",
            "reference",
            "paragraphs",
        )
        if key in source
    }
    target = state["turn"].get("paragraph_id")
    if target and not any(
        item["id"] == target and item["editable"] for item in source["paragraphs"]
    ):
        raise APIError(400, "That paragraph is not editable.")
    turn = {
        **state["turn"],
        "editable_field_ids": [
            item["id"]
            for item in source["paragraphs"]
            if item["editable"] and (target is None or item["id"] == target)
        ],
    }
    if source.get("edit_existing") and not target:
        turn["revision_mode"] = (
            "Return only the fields that change. Omitted fields keep their current "
            "text. Return an empty fields list if no change helps."
        )
    elif state.get("current") and not target:
        turn["revision_mode"] = (
            "Return only the fields that change. Omitted fields keep their current text."
        )
    else:
        turn["required_field_ids"] = turn["editable_field_ids"]
    draft = generate(state["run"], source["rules"], model_context, turn, DocumentDraft)
    return {"generated": draft.fields, "result": {"notes": draft.notes[:10]}}


def word_edits(context: dict, fields: list[dict]) -> list[dict]:
    original = {field["id"]: field["text"] for field in context["paragraphs"]}
    return [
        {"id": field["id"], "before": original[field["id"]], "after": field["text"]}
        for field in fields
        if field["text"] != original[field["id"]]
    ]


def document_fields(state: State) -> list[dict]:
    source = state["context"]
    originals = source["paragraphs"]
    previous = (state.get("current") or {}).get("fields", originals)
    baseline = {
        field["id"]: {
            "id": field["id"],
            "text": field["text"],
            "fact_ids": field.get("fact_ids", []),
        }
        for field in previous
    }
    target = state["turn"].get("paragraph_id")
    editable = {
        field["id"]
        for field in originals
        if field["editable"] and (target is None or field["id"] == target)
    }
    if target and target not in editable:
        raise APIError(400, "That paragraph is not editable.")

    source_text = "\n".join(field["text"] for field in originals)
    source_numbers = set(NUMBER.findall(source_text))
    updates = {}
    for field in state["generated"]:
        references = cited_facts(field.fact_ids, source["facts"])
        if field.id in updates or field.id not in editable or references is None:
            raise APIError(422, "The draft included an invalid edit or fact reference.")
        if len(field.text) > 8_000:
            raise APIError(422, "A generated section exceeded the allowed length.")
        previous_text = baseline[field.id]["text"]
        if source.get("edit_existing") and field.text != previous_text:
            before_numbers = Counter(NUMBER.findall(previous_text))
            after_numbers = Counter(NUMBER.findall(field.text))
            if any(
                after_numbers[number] < count
                for number, count in before_numbers.items()
            ):
                raise APIError(422, "A light resume edit changed or removed a number.")
            if any(
                number not in before_numbers and number not in source_numbers
                for number in after_numbers
            ):
                raise APIError(422, "A light resume edit added an unsupported number.")
            if Counter(LINK.findall(previous_text)) != Counter(LINK.findall(field.text)):
                raise APIError(
                    422, "A light resume edit changed a link or contact detail."
                )
        if source.get("word_snapshot"):
            before = baseline[field.id]["text"]
            if re.findall(r"[\t\n]", before) != re.findall(r"[\t\n]", field.text):
                raise APIError(
                    422, "A generated edit changed the Word paragraph layout."
                )
            if source.get("edit_existing") and before.strip() and not field.text.strip():
                raise APIError(422, "A light resume edit cannot remove a paragraph.")
        if field.text and not references and source["workflow"] == "resume":
            raise APIError(
                422, "A resume section was returned without supporting evidence."
            )
        updates[field.id] = {"id": field.id, "text": field.text, "fact_ids": references}

    missing = editable.difference(updates)
    if target and missing:
        raise APIError(
            422, "The model omitted the selected section. The draft was preserved."
        )
    if not state.get("current") and not source.get("edit_existing") and missing:
        raise APIError(
            422, "The model omitted an editable section. The draft was preserved."
        )
    return [
        {
            **updates.get(field["id"], baseline[field["id"]]),
            "editable": field["editable"],
        }
        for field in originals
    ]
