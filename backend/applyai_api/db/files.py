import httpx

from ..errors import APIError
from .client import api_request, supabase

BUCKET = "resumes"
DOWNLOAD_TTL_SECONDS = 60
STORAGE_ROOT = "/storage/v1"


def storage_url(path: str) -> str:
    return f"{str(supabase().base_url).rstrip('/')}{STORAGE_ROOT}{path}"


def create_upload_url(path: str, token: str) -> str:
    result = api_request(
        "POST",
        f"{STORAGE_ROOT}/object/upload/sign/{BUCKET}/{path}",
        token=token,
        json={},
    )
    return storage_url(result["url"])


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
    return storage_url(result["signedURL"]) + "&download="


def delete_file(path: str, token: str) -> bool:
    removed = api_request(
        "DELETE",
        f"{STORAGE_ROOT}/object/{BUCKET}",
        token=token,
        json={"prefixes": [path]},
    )
    return bool(removed)


def read_file(path: str, token: str) -> bytes:
    endpoint = f"{STORAGE_ROOT}/object/authenticated/{BUCKET}/{path}"
    try:
        with supabase().stream(
            "GET", endpoint, headers={"Authorization": f"Bearer {token}"}
        ) as response:
            if response.status_code in {400, 403, 404}:
                raise APIError(404, "The resume file is missing or inaccessible.")
            if not response.is_success:
                raise APIError(502, "Supabase could not read the resume file.")
            content = bytearray()
            for chunk in response.iter_bytes(65_536):
                content.extend(chunk)
                if len(content) > 10 * 1024 * 1024:
                    raise APIError(413, "The resume file is larger than 10 MiB.")
            return bytes(content)
    except httpx.TimeoutException:
        raise APIError(504, "Supabase Storage did not respond in time.") from None
    except httpx.RequestError:
        raise APIError(502, "Unable to reach Supabase Storage.") from None
