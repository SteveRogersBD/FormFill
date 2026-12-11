from .client import api_request

HISTORY = "/rest/v1/application_history"
MEMORY = "/rest/v1/approved_application_answers"


def list_history(token: str, limit: int, offset: int) -> list[dict]:
    return api_request(
        "GET", HISTORY, token=token,
        params={"order": "created_at.desc,id.desc", "limit": limit, "offset": offset},
    )


def save_application(token: str, record: dict) -> dict:
    rows = api_request(
        "POST", HISTORY, token=token, headers={"Prefer": "return=representation"},
        json=record,
    )
    return rows[0]
