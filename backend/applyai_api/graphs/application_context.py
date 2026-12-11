from ..db import applications
from .application import label_key
from .context import SENSITIVE_LABEL, profile_facts


def eligible_facts(profile: dict, *, allow_sensitive: bool) -> tuple[dict, bool]:
    saved = profile.get("preferences")
    preferences = saved if isinstance(saved, dict) else {}
    share = allow_sensitive and preferences.get("eeoOptIn") is True
    facts = profile_facts(profile)
    facts.update(
        {
            f"preference.{key}": value
            for key, value in preferences.items()
            if key not in {"eeoOptIn", "updatedAt"}
            and (share or not SENSITIVE_LABEL.search(key))
            and value not in (None, "", [], {})
        }
    )
    return facts, share
