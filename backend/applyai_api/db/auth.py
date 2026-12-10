from .client import api_request


def sign_up(email: str, password: str) -> dict:
    return api_request("POST", "/auth/v1/signup", json={"email": email, "password": password})
