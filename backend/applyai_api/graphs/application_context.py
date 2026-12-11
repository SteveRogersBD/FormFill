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


def approved_answers(context: dict, token: str, *, share: bool) -> dict:
    allowed = {
        label_key(item["label"])
        for item in context["questions"]
        if not item["sensitive"] or share
    }
    scope = context["job_scope"]
    memory = applications.remembered_answers(token, scope) if scope else {}
    provided = context.get("provided_answers", context.get("approved_answers", {}))
    approved = {**memory, **provided}
    return {key: value for key, value in approved.items() if key in allowed}


def with_current_evidence(context: dict, profile: dict, token: str) -> dict:
    facts, share = eligible_facts(
        profile, allow_sensitive=context.get("sensitive_requested", False)
    )
    return {
        **context,
        "facts": facts,
        "approved_answers": approved_answers(context, token, share=share),
        "share_sensitive": share,
    }
