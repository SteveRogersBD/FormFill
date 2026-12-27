import re
from collections import Counter

NUMBER = re.compile(r"\d+(?:\.\d+)?")
LINK = re.compile(
    r"(?:https?://[^\s,;)}]+|www\.[^\s,;)}]+|(?:github|linkedin)\.com/[^\s,;)}]+"
    r"|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})",
    re.I,
)


def number_problem(before: str, after: str, source_numbers: set[str]) -> str | None:
    before_numbers = Counter(NUMBER.findall(before))
    after_numbers = Counter(NUMBER.findall(after))
    if any(after_numbers[number] < count for number, count in before_numbers.items()):
        return "changed or removed a number"
    if any(
        number not in before_numbers and number not in source_numbers
        for number in after_numbers
    ):
        return "added an unsupported number"
    return None


def link_problem(before: str, after: str) -> str | None:
    if Counter(LINK.findall(before)) != Counter(LINK.findall(after)):
        return "changed a link or contact detail"
    return None
