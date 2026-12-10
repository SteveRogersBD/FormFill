from .client import api_request, supabase

BUCKET = "resumes"
DOWNLOAD_TTL_SECONDS = 60
STORAGE_ROOT = "/storage/v1"


def create_upload_url(path: str, token: str) -> str:
    result = api_request(
        "POST",
        f"{STORAGE_ROOT}/object/upload/sign/{BUCKET}/{path}",
        token=token,
        json={},
    )
    return f"{supabase().base_url}{STORAGE_ROOT.lstrip('/')}{result['url']}"


def list_files(user_id: str, token: str, limit: int, offset: int) -> list[dict]:
    return api_request(
        "POST",
        f"{STORAGE_ROOT}/object/list/{BUCKET}",
        token=token,
        json={
            "prefix": user_id,
            "limit": limit,
            "offset": offset,
            "sortBy": {"column": "name", "order": "asc"},
        },
    )


def create_download_url(path: str, token: str) -> str:
    result = api_request(
        "POST",
        f"{STORAGE_ROOT}/object/sign/{BUCKET}/{path}",
        token=token,
        json={"expiresIn": DOWNLOAD_TTL_SECONDS},
    )
    return f"{supabase().base_url}{STORAGE_ROOT.lstrip('/')}{result['signedURL']}&download="


def delete_file(path: str, token: str) -> bool:
    removed = api_request(
        "DELETE",
        f"{STORAGE_ROOT}/object/{BUCKET}",
        token=token,
        json={"prefixes": [path]},
    )
    return bool(removed)
