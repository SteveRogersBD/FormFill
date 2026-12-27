from typing import Literal

from pydantic import ConfigDict, Field

from .contracts import Contract, ParagraphText


class ExtractedFact(Contract):
    field: Literal[
        "fullName",
        "email",
        "phone",
        "location",
        "linkedin",
        "github",
        "portfolio",
        "education",
        "skills",
        "experience",
        "projects",
        "achievements",
        "other",
    ]
    value: str
    quote: str


class ResumeFacts(Contract):
    facts: list[ExtractedFact]
    missing_fields: list[str]


class DraftField(Contract):
    id: str
    text: ParagraphText
    fact_ids: list[str]


class DocumentDraft(Contract):
    fields: list[DraftField]
    notes: list[str]


class LatexEdit(Contract):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)

    before: str = Field(min_length=1, max_length=500)
    after: str = Field(min_length=1, max_length=700)
    fact_ids: list[str]


class LatexResumeEdits(Contract):
    edits: list[LatexEdit] = Field(max_length=40)
    notes: list[str] = Field(max_length=10)


class ResumeEntry(Contract):
    heading: str
    details: str
    bullets: list[str]


class ResumeSkillGroup(Contract):
    label: str
    technologies: list[str]


class LatexResumeContent(Contract):
    education: list[ResumeEntry]
    skills: list[ResumeSkillGroup]
    experience: list[ResumeEntry]
    projects: list[ResumeEntry]
    achievements: list[str]


class ProposedAnswer(Contract):
    field_id: str
    status: Literal["proposed", "needs_input", "manual"]
    value: str | list[str] | None
    fact_ids: list[str]
    reason: str


class ApplicationAnswers(Contract):
    answers: list[ProposedAnswer]


class JobReply(Contract):
    text: str
    fact_ids: list[str]


class ExtractedQuestion(Contract):
    sourceIds: list[str]
    label: str
    description: str
    required: bool


class ExtractedApplication(Contract):
    company: str
    role: str
    description: str
    fields: list[ExtractedQuestion]
