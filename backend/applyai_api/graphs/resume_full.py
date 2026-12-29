from uuid import uuid4

from ..errors import APIError
from ..resume_schema import ResumeValidationError, normalize_resume_document
from .context import prompt
from .model import ModelRun, generate
from .output import ResumeSectionsDraft

RULES = prompt("resume_full.txt")
DEFAULT_INSTRUCTION = "Tailor this resume for the job in the job description."


def _retryable(error: APIError) -> bool:
    # Incomplete model output is the only provider error known to be invalid output.
    # Other 502 errors can be configuration or provider failures.
    return error.code == 422


def tailor_sections(
    run: ModelRun, job: dict, document: dict, instruction: str
) -> dict:
    context = {"job": job, "resume": document}
    turn = {"instruction": instruction.strip() or DEFAULT_INSTRUCTION}
    for attempt in range(2):
        # Each model call uses a new request ID so usage is reserved per call.
        attempt_run = ModelRun(run.owner, str(uuid4()), run.workflow)
        try:
            output = generate(
                attempt_run, RULES, context, turn, ResumeSectionsDraft
            )
            return normalize_resume_document(output.model_dump())
        except ResumeValidationError as error:
            if attempt:
                raise APIError(
                    422, f"AI could not return a valid resume. {error}"
                ) from None
            turn = {
                **turn,
                "repair": {
                    "problem": str(error),
                    "previous_output": output.model_dump(),
                },
            }
        except APIError as error:
            if attempt or not _retryable(error):
                raise
            turn = {**turn, "repair": {"problem": error.description}}
    raise APIError(422, "AI could not return a valid resume.")
