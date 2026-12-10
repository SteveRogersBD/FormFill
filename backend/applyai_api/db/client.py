from typing import Any

import httpx
from flask import current_app, g

from ..errors import APIError


class SupabaseError(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(f"Supabase returned HTTP {status}")
        self.status = status
        self.code = code


def supabase() -> httpx.Client:
    if "supabase" not in g:
        url = current_app.config["SUPABASE_URL"]
        key = current_app.config["SUPABASE_PUBLISHABLE_KEY"]
        if not url or not key:
            raise APIError(503, "Supabase credentials are not configured.")

        try:
            project_url = httpx.URL(url)
        except httpx.InvalidURL:
            raise APIError(503, "The Supabase project URL is invalid.") from None

        local = project_url.host in {"localhost", "127.0.0.1", "::1"}
        valid_scheme = project_url.scheme == "https" or (
            local and project_url.scheme == "http"
        )
        if (
            not project_url.host
            or project_url.userinfo
            or project_url.raw_path not in {b"", b"/"}
            or project_url.fragment
            or not valid_scheme
        ):
            raise APIError(503, "Use the Supabase project base URL.")

        g.supabase = httpx.Client(
            base_url=url,
            headers={"apikey": key},
            timeout=10.0,
        )
    return g.supabase


def close_supabase(_error: BaseException | None) -> None:
    client = g.pop("supabase", None)
    if client is not None:
        client.close()


def api_request(
    method: str,
    path: str,
    *,
    token: str | None = None,
    headers: dict[str, str] | None = None,
    **kwargs: Any,
) -> Any:
    request_headers = dict(headers or {})
    if token:
        request_headers["Authorization"] = f"Bearer {token}"
    try:
        response = supabase().request(method, path, headers=request_headers, **kwargs)
    except httpx.TimeoutException:
        raise APIError(504, "Supabase did not respond in time.") from None
    except httpx.RequestError:
        raise APIError(502, "Unable to reach Supabase.") from None

    if response.is_success:
        if not response.content:
            return None
        try:
            return response.json()
        except ValueError:
            raise APIError(502, "Supabase returned an invalid response.") from None

    try:
        payload = response.json()
    except ValueError:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    code = payload.get("error_code") or payload.get("code") or payload.get("error")
    status = response.status_code
    if path.startswith("/storage/") and status == 400:
        reported_status = str(payload.get("statusCode", ""))
        if reported_status in {"401", "403", "404", "409", "413", "415", "429"}:
            status = int(reported_status)
    raise SupabaseError(status, str(code or ""))
