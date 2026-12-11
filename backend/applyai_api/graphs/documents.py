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
