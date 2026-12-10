from uuid import UUID

from flask import g, request

from ..db import auth
from ..errors import APIError


def bearer_token() -> str:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token or any(char.isspace() for char in token):
        raise APIError(401, "A Supabase access token is required.")
    return token
