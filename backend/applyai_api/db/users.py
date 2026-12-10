from .client import api_request


def get_profile(user_id: str, token: str) -> dict | None:
    rows = api_request(
        "GET",
        "/rest/v1/profiles",
        token=token,
        params={"id": f"eq.{user_id}", "select": "data,updated_at", "limit": 1},
    )
    return rows[0] if rows else None


def update_profile(changes: dict, token: str) -> dict:
    return api_request(
        "POST",
        "/rest/v1/rpc/update_my_profile",
        token=token,
        headers={"Accept": "application/vnd.pgrst.object+json"},
        json={"changes": changes},
    )
