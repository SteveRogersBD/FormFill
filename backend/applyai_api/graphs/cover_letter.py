from langgraph.graph import END, START, StateGraph

from .documents import document_fields, draft_document
from .state import State


def render(state: State) -> dict:
    context = state["context"]
    fields = document_fields(state)
    return {
        "result": {
            **state["result"],
            "kind": "cover_letter_draft",
            "source_revision": context["draft_revision"],
            "fields": fields,
            "text": "\n\n".join(field["text"] for field in fields if field["text"]),
        }
    }
