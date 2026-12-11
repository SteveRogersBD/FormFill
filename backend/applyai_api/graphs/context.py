import os
import re
from pathlib import Path

PROMPTS = Path(__file__).with_name("prompts")
PROFILE_FIELDS = (
    "fullName", "preferredName", "email", "phone", "linkedin", "github", "portfolio",
    "streetAddress", "city", "state", "postalCode", "country", "university", "degree",
    "major", "graduationDate", "gpa", "currentCompany", "currentTitle", "targetRole",
    "skills", "workExperience", "projects", "achievements",
)
SENSITIVE_LABEL = re.compile(
    r"race|ethnic|veteran|disabilit|gender|sexual orientation|hispanic|demographic",
    re.IGNORECASE,
)
