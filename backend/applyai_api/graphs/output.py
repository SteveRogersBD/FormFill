from typing import Annotated, Literal

from pydantic import ConfigDict, Field, StringConstraints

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


class ResumeLinkOutput(Contract):
    label: str = Field(min_length=1, max_length=80)
    url: str = Field(min_length=1, max_length=2_000)


class ResumeSectionOutput(Contract):
    section: Literal[
        "education", "skills", "experience", "projects", "achievements"
    ]
    title: str = Field(max_length=500)
    subtitle: str = Field(max_length=500)
    location: str = Field(max_length=300)
    start_date: str = Field(max_length=100)
    end_date: str = Field(max_length=100)
    text: str = Field(max_length=4_000)
    bullets: list[Annotated[str, StringConstraints(max_length=2_000)]] = Field(
        max_length=40
    )
    links: list[ResumeLinkOutput] = Field(max_length=10)


class ResumeSectionsDraft(Contract):
    sections: list[ResumeSectionOutput] = Field(min_length=1, max_length=100)
