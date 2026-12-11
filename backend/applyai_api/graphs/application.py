import re
from datetime import date
from decimal import Decimal, InvalidOperation

from langgraph.graph import END, START, StateGraph

from ..errors import APIError
from .context import cited_facts
from .model import generate
from .output import ApplicationAnswers, JobReply
from .state import State

ALIASES = {
    "full name": "fullName", "legal name": "fullName", "preferred name": "preferredName",
    "phone": "phone", "phone number": "phone", "mobile number": "phone",
    "contact number": "phone", "email": "email", "email address": "email",
    "personal email": "email", "linkedin": "linkedin", "github": "github",
    "portfolio": "portfolio", "postal code": "postalCode", "zip code": "postalCode",
}


def label_key(label: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", label.casefold()))
