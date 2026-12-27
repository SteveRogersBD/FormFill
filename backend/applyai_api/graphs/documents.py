import re

from ..errors import APIError
from .context import cited_facts
from .edit_guards import NUMBER, link_problem, number_problem
from .model import generate
from .output import DocumentDraft
from .state import State


def draft_document(state: State) -> dict:
    source = state["context"]
    if source.get("edit_existing"):
        # The paragraphs already contain the resume text. Send only their IDs
        # as evidence keys so the resume is not duplicated in the prompt.
        model_context = {
            "job": source["job"],
            "paragraphs": source["paragraphs"],
            "fact_ids": list(source["facts"]),
        }
    else:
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
            for problem in (
                number_problem(previous_text, field.text, source_numbers),
                link_problem(previous_text, field.text),
            ):
                if problem:
                    raise APIError(422, f"A light resume edit {problem}.")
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
