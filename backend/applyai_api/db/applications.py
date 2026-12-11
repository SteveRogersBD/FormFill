from .client import api_request

HISTORY = "/rest/v1/application_history"
MEMORY = "/rest/v1/approved_application_answers"


def list_history(token: str, limit: int, offset: int) -> list[dict]:
    return api_request(
        "GET",
        HISTORY,
        token=token,
        params={"order": "created_at.desc,id.desc", "limit": limit, "offset": offset},
    )


def save_application(token: str, record: dict) -> dict:
    rows = api_request(
        "POST",
        HISTORY,
        token=token,
        headers={"Prefer": "return=representation"},
        json=record,
    )
    return rows[0]


def change_status(token: str, identifier: str, status: str) -> dict | None:
    rows = api_request(
        "PATCH",
        HISTORY,
        token=token,
        headers={"Prefer": "return=representation"},
        params={"id": f"eq.{identifier}"},
        json={"status": status},
    )
    return rows[0] if rows else None


def delete_application(token: str, identifier: str) -> None:
    api_request("DELETE", HISTORY, token=token, params={"id": f"eq.{identifier}"})


def remembered_answers(token: str, scope: str) -> dict:
    rows = api_request(
        "GET",
        MEMORY,
        token=token,
        params={"scope": f"eq.{scope}", "select": "question,value", "limit": 100},
    )
    return {row["question"]: row["value"] for row in rows}


def remember_answer(token: str, scope: str, question: str, value) -> None:
    api_request(
        "POST",
        MEMORY,
        token=token,
        headers={"Prefer": "resolution=merge-duplicates"},
        json={"scope": scope, "question": question, "value": value},
    )
