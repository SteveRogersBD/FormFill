from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
Instruction = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4_000)]
JobDescription = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=35_000)
]
DocumentText = Annotated[
    str, StringConstraints(strip_whitespace=False, max_length=45_000)
]
ParagraphText = Annotated[
    str, StringConstraints(strip_whitespace=False, max_length=8_000)
]
AnswerText = Annotated[str, StringConstraints(max_length=20_000)]
Workflow = Literal["resume", "cover_letter", "application"]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Job(Contract):
    company: ShortText = ""
    role: ShortText = ""
    description: JobDescription = ""
    url: str = Field(default="", max_length=3000)


class Start(Contract):
    session_id: UUID = Field(default_factory=uuid4)
    request_id: UUID = Field(default_factory=uuid4)
    instruction: Instruction = ""


class ExtractResume(Start):
    file_id: str | None = Field(default=None, min_length=1, max_length=220)
    text: str = Field(default="", max_length=100_000)


class DraftDocument(Start):
    job: Job
    file_id: str | None = Field(default=None, max_length=220)
    resume_file_id: str | None = Field(default=None, max_length=220)
    template: DocumentText = ""
    paragraphs: list[Paragraph] = Field(default_factory=list, max_length=250)
    draft_revision: ShortText = ""


class TailorResume(DraftDocument):
    format: Literal["latex", "docx"] = "latex"
    resume_tex: str = Field(default="", max_length=100_000)


class BuildResume(Contract):
    job: Job
    instruction: Instruction = ""
    name: ShortText = Field(default="My resume", min_length=1, max_length=120)
    resume_id: UUID | None = None
    document_version_id: UUID | None = None
    text: str = Field(default="", max_length=100_000)
    format: Literal["tex", "text"] | None = None
    file_id: str | None = Field(default=None, min_length=1, max_length=220)


class SaveResumeDocument(Contract):
    name: ShortText = Field(min_length=1, max_length=120)
    document: dict
    parent_id: UUID | None = None
    document_version_id: UUID | None = None
    pdf_file_id: str | None = Field(default=None, min_length=1, max_length=220)


class EditTurn(Contract):
    request_id: UUID = Field(default_factory=uuid4)
    expected_revision: int = Field(ge=0)
    instruction: Instruction = Field(min_length=1)
    field_id: ShortText | None = None
    paragraph_id: ShortText | None = None


class Question(Contract):
    id: ShortText = Field(min_length=1)
    label: ShortText = Field(min_length=1)
    description: str = Field(default="", max_length=4_000)
    section: ShortText = ""
    kind: Literal[
        "text", "email", "phone", "number", "date", "choice", "multi_choice", "file"
    ]
    options: list[ShortText] = Field(default_factory=list, max_length=200)
    required: bool = False
    sensitive: bool = False
    current_value: AnswerText | list[ShortText] | None = None
    max_length: int | None = Field(default=None, ge=1, le=20_000)


class AnalyzeApplication(Start):
    job: Job
    questions: list[Question] = Field(min_length=1, max_length=200)
    approved_answers: dict[ShortText, AnswerText | list[ShortText]] = Field(
        default_factory=dict, max_length=100
    )
    share_sensitive: bool = False


class AnswerEdit(Contract):
    expected_revision: int = Field(ge=1)
    value: AnswerText | list[ShortText] | None
    approved: bool = False
    remember: bool = False


class Paragraph(Contract):
    id: ShortText = Field(min_length=1)
    text: ParagraphText
    editable: bool = True


class ApplicationChat(Contract):
    request_id: UUID = Field(default_factory=uuid4)
    expected_revision: int = Field(ge=1)
    instruction: Instruction = Field(min_length=1)


class StartApplicationChat(Start):
    job: Job
    instruction: Instruction = Field(min_length=1)


class Revision(Contract):
    expected_revision: int = Field(ge=1)


class SubmittedAnswer(Contract):
    model_config = ConfigDict(str_strip_whitespace=False)

    field_id: str = Field(min_length=1, max_length=400)
    question: str = Field(min_length=1, max_length=4_000)
    section: str = Field(default="", max_length=500)
    answer: AnswerText | list[AnswerText] | bool | None


class SubmittedDocumentVersion(Contract):
    id: UUID | None = None
    name: ShortText = Field(min_length=1, max_length=120)
    pdf_file_id: str | None = Field(default=None, max_length=200)


class ApplicationDetails(Contract):
    questions: list[SubmittedAnswer] = Field(max_length=200)
    resume_version: SubmittedDocumentVersion | None = None
    cover_letter_version: SubmittedDocumentVersion | None = None
    job_description: JobDescription | None = None


class ApplicationStatus(Contract):
    status: Literal["in_progress", "submitted", "interview", "rejected", "offer"]
    details: ApplicationDetails | None = None


class ApplicationRecord(ApplicationStatus):
    company: ShortText = Field(min_length=1)
    role: ShortText = Field(min_length=1)
    url: str = Field(max_length=3000)
    status: Literal["in_progress", "submitted", "interview", "rejected", "offer"] = (
        "in_progress"
    )


class SaveDocument(Revision):
    session_id: UUID
    name: ShortText = Field(min_length=1, max_length=120)
    pdf_file_id: ShortText | None = None
    docx_file_id: ShortText | None = None
