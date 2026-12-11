import os
import re
from pathlib import Path

PROMPTS = Path(__file__).with_name("prompts")
PROFILE_FIELDS = (
    "fullName",
    "preferredName",
    "email",
    "phone",
    "linkedin",
    "github",
    "portfolio",
    "streetAddress",
    "city",
    "state",
    "postalCode",
    "country",
    "university",
    "degree",
    "major",
    "graduationDate",
    "gpa",
    "currentCompany",
    "currentTitle",
    "targetRole",
    "skills",
    "workExperience",
    "projects",
    "achievements",
)
SENSITIVE_LABEL = re.compile(
    r"\brace\b|raceEthnicity|ethnic|veteran|disabilit|gender|sexual\s*orientation|"
    r"hispanic|demographic|pronouns|lgbtq|latino|nonbinary",
    re.IGNORECASE,
)


def prompt(name: str) -> str:
    return (PROMPTS / name).read_text(encoding="utf-8")


def reference_prompt(workflow: str) -> str:
    key = {
        "resume": "RESUME_REFERENCE_PROMPT",
        "cover_letter": "COVER_LETTER_REFERENCE_PROMPT",
    }[workflow]
    value = os.getenv(key, "").strip()
    if value:
        return value
    private_file = PROMPTS.parents[2] / "private-prompts" / f"{workflow}.txt"
    return private_file.read_text(encoding="utf-8") if private_file.is_file() else ""


def profile_facts(profile: dict, *, document: bool = False) -> dict:
    omit = {"streetAddress", "postalCode", "phone", "email"} if document else set()
    return {
        key: profile[key]
        for key in PROFILE_FIELDS
        if key not in omit and profile.get(key) not in (None, "", [], {})
    }


def cited_facts(ids: list[str], available: dict) -> list[str] | None:
    if any(fact_id not in available for fact_id in ids):
        return None
    return list(dict.fromkeys(ids))
