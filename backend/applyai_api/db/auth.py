from .client import api_request


def sign_up(email: str, password: str) -> dict:
    return api_request(
        "POST", "/auth/v1/signup", json={"email": email, "password": password}
    )


def log_in(email: str, password: str) -> dict:
    return api_request(
        "POST",
        "/auth/v1/token",
        params={"grant_type": "password"},
        json={"email": email, "password": password},
    )


def refresh_session(refresh_token: str) -> dict:
    return api_request(
        "POST",
        "/auth/v1/token",
        params={"grant_type": "refresh_token"},
        json={"refresh_token": refresh_token},
    )


def log_out(token: str) -> None:
    api_request("POST", "/auth/v1/logout", token=token, params={"scope": "local"})


def get_user(token: str) -> dict:
    return api_request("GET", "/auth/v1/user", token=token)
