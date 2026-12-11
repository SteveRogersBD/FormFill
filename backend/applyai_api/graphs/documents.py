from ..errors import APIError
from .context import cited_facts
from .model import generate
from .output import DocumentDraft
from .state import State


def draft_document(state: State) -> dict:
    source = state["context"]
    model_context = {
        key: source[key] for key in (
            "job", "facts", "template", "reference", "paragraphs", "source_text"
        ) if key in source
    }
    draft = generate(
        state["run"], source["rules"], model_context, state["turn"], DocumentDraft
    )
    return {"generated": draft.fields, "result": {"notes": draft.notes[:10]}}


def document_fields(state: State) -> list[dict]:
    source = state["context"]
    originals = source["paragraphs"]
    previous = (state.get("current") or {}).get("fields", originals)
    baseline = {field["id"]: field for field in previous}
    target = state["turn"].get("paragraph_id")
    editable = {
        field["id"] for field in originals
        if field["editable"] and (target is None or field["id"] == target)
    }
    if target and target not in editable:
        raise APIError(400, "That paragraph is not editable.")

    updates = {}
    for field in state["generated"]:
        references = cited_facts(field.fact_ids, source["facts"])
        if field.id in updates or field.id not in editable or references is None:
            raise APIError(422, "The draft included an invalid edit or fact reference.")
        if len(field.text) > 8_000:
            raise APIError(422, "A generated section exceeded the allowed length.")
        if field.text and not references and source["workflow"] == "resume":
            raise APIError(422, "A resume section was returned without supporting evidence.")
        updates[field.id] = {"id": field.id, "text": field.text, "fact_ids": references}

    if editable.difference(updates):
        raise APIError(422, "The model omitted an editable section. The draft was preserved.")
    return [updates.get(field["id"], baseline[field["id"]]) for field in originals]
