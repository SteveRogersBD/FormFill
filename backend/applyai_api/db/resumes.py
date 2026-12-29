from typing import Any

from .workflows import private_request

RESUMES = "/rest/v1/resumes"
SECTIONS = "/rest/v1/resume_sections"
TEXT_FIELDS = (
    "section",
    "title",
    "subtitle",
    "location",
    "start_date",
    "end_date",
    "text",
)


def _section_document(rows: list[dict]) -> dict:
    ordered = sorted(rows, key=lambda row: row["position"])
    return {
        "sections": [
            {
                **{key: row[key] for key in TEXT_FIELDS},
                "bullets": row["bullets"],
                "links": row["links"],
            }
            for row in ordered
        ]
    }


def _load_sections(resume_id: str) -> list[dict]:
    return private_request(
        "GET",
        SECTIONS,
        params={
            "resume_id": f"eq.{resume_id}",
            "order": "position.asc",
            "select": (
                "position,section,title,subtitle,location,start_date,end_date,"
                "text,bullets,links"
            ),
        },
    )


def _with_document(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "parent_id": row.get("parent_id"),
        "document_version_id": row.get("document_version_id"),
        "pdf_path": row.get("pdf_path"),
        "document": _section_document(_load_sections(row["id"])),
    }


def get_document(owner: str, resume_id: str) -> dict | None:
    rows = private_request(
        "GET",
        RESUMES,
        params={
            "user_id": f"eq.{owner}",
            "id": f"eq.{resume_id}",
            "limit": 1,
        },
    )
    return _with_document(rows[0]) if rows else None


def get_document_for_version(owner: str, version_id: str) -> dict | None:
    rows = private_request(
        "GET",
        RESUMES,
        params={
            "user_id": f"eq.{owner}",
            "document_version_id": f"eq.{version_id}",
            "limit": 1,
        },
    )
    return _with_document(rows[0]) if rows else None


def _delete(owner: str, resume_id: str) -> None:
    private_request(
        "DELETE",
        RESUMES,
        params={"user_id": f"eq.{owner}", "id": f"eq.{resume_id}"},
    )


def save_document(
    owner: str,
    *,
    name: str,
    document: dict,
    parent_id: str | None = None,
    document_version_id: str | None = None,
    pdf_path: str | None = None,
    pdf_sha256: str | None = None,
) -> dict:
    entry: dict[str, Any] = {
        "user_id": owner,
        "name": name,
        "parent_id": parent_id,
        "document_version_id": document_version_id,
        "pdf_path": pdf_path,
        "pdf_sha256": pdf_sha256,
    }
    rows = private_request(
        "POST",
        RESUMES,
        headers={"Prefer": "return=representation"},
        json=entry,
    )
    if not rows:
        raise RuntimeError("Supabase did not return the saved resume row.")
    resume = rows[0]
    sections = [
        {
            "resume_id": resume["id"],
            "position": index,
            **{key: row[key] for key in TEXT_FIELDS},
            "bullets": row["bullets"],
            "links": row["links"],
        }
        for index, row in enumerate(document["sections"])
    ]
    try:
        private_request("POST", SECTIONS, json=sections)
    except Exception:
        _delete(owner, resume["id"])
        raise
    return _with_document(resume)
