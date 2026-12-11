from .client import api_request
from .workflows import private_request

VERSIONS = "/rest/v1/document_versions"


def list_versions(token: str, kind: str, offset: int) -> list[dict]:
    return api_request(
        "GET",
        VERSIONS,
        token=token,
        params={
            "kind": f"eq.{kind}",
            "order": "created_at.desc,id.desc",
            "offset": offset,
            "limit": 25,
            "select": "id,name,kind,revision,job,is_default,pdf_file_id,docx_file_id,created_at",
        },
    )


def get_version(token: str, identifier: str) -> dict | None:
    rows = api_request(
        "GET", VERSIONS, token=token, params={"id": f"eq.{identifier}", "limit": 1}
    )
    return rows[0] if rows else None


def save_version(owner: str, entry: dict) -> dict:
    rows = private_request(
        "POST",
        VERSIONS,
        headers={"Prefer": "return=representation"},
        json={**entry, "user_id": owner},
    )
    return rows[0]


def set_default(owner: str, identifier: str) -> bool:
    return (
        private_request(
            "POST",
            "/rest/v1/rpc/set_default_document_version",
            json={"owner_id": owner, "version_id": identifier},
        )
        is True
    )


def delete_version(token: str, identifier: str) -> None:
    api_request("DELETE", VERSIONS, token=token, params={"id": f"eq.{identifier}"})
