from werkzeug.exceptions import HTTPException


class APIError(HTTPException):
    def __init__(self, status: int, message: str):
        super().__init__(description=message)
        self.code = status
