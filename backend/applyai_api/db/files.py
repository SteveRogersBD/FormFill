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
