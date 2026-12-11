from .client import api_request
from .workflows import private_request

VERSIONS = "/rest/v1/document_versions"


def list_versions(token: str, kind: str, offset: int) -> list[dict]:
    return api_request(
        "GET",
        VERSIONS,
        token=token,
        params={
            "kind": f"eq.{kind}", "order": "created_at.desc,id.desc",
            "offset": offset, "limit": 25,
            "select": "id,name,kind,revision,job,is_default,pdf_file_id,docx_file_id,created_at",
        },
    )
