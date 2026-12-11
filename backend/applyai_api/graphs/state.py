from typing import TypedDict

from .model import ModelRun


class State(TypedDict, total=False):
    context: dict
    turn: dict
    current: dict | None
    run: ModelRun
    result: dict
    pending: list[dict]
    answers: dict
    generated: list
