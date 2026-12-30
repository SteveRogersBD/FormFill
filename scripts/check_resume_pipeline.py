"""Run a live parser -> builder check inside the backend app.

Example:
    backend/.venv/Scripts/python.exe scripts/check_resume_pipeline.py \
        --input backend/resume.tex --model openai:gpt-6-luna
"""

import argparse
import json
import sys
import tempfile
from collections import Counter
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from pypdf import PdfReader

REPO = Path(__file__).resolve().parents[1]
BACKEND = REPO / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app import create_app
from applyai_api.graphs import model as model_module
from applyai_api.graphs.document_io import extract_text
from applyai_api.graphs.model import ModelRun
from applyai_api.resume_services import build_resume_pdf, parse_resume_source

DEFAULT_INPUT = REPO / "backend" / "resume.tex"
SECTION_ORDER = ("education", "skills", "experience", "projects", "achievements")
EXPECTED_DEFAULT_COUNTS = Counter(
    education=1,
    skills=4,
    experience=3,
    projects=3,
    achievements=3,
)
SECTION_HEADINGS = {
    "education": "Education",
    "skills": "Technical Skills",
    "experience": "Professional Experience",
    "projects": "Projects",
    "achievements": "Achievements",
}
EXPECTED_TEXT = (
    "Education",
    "Truman State University",
    "Technical Skills",
    "Professional Experience",
    "Projects",
    "Achievements",
    "Souna",
    "Axon",
    "Third Prize, TigerHacks 2025",
)


def check_parsed(document: dict) -> Counter:
    sections = document.get("sections")
    if not isinstance(sections, list) or not sections:
        raise SystemExit("Parser returned no section rows.")
    positions = [SECTION_ORDER.index(row["section"]) for row in sections]
    if positions != sorted(positions):
        raise SystemExit("Parser returned sections out of template order.")
    return Counter(row["section"] for row in sections)


def read_source(path: Path) -> tuple[str, str]:
    suffix = path.suffix.lower().lstrip(".")
    raw = path.read_bytes()
    if suffix in {"pdf", "docx"}:
        return extract_text(raw, suffix), "text"
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise SystemExit("The input resume must use UTF-8.") from None
    return text, "tex" if suffix in {"tex", "latex"} else "text"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--model", default="openai:gpt-6-luna")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(tempfile.gettempdir()) / "applyai-resume-built.pdf",
    )
    args = parser.parse_args()

    text, source_format = read_source(args.input)
    application = create_app()
    with application.test_request_context(
        headers={"X-ApplyAI-Model": args.model}
    ), patch.object(
        model_module.workflows, "reserve_usage"
    ), patch.object(
        model_module.workflows, "record_usage"
    ):
        document = parse_resume_source(
            ModelRun("local-check", str(uuid4()), "resume"),
            text,
            source_format,
        )
        counts = check_parsed(document)
        is_default_input = args.input.resolve() == DEFAULT_INPUT.resolve()
        if is_default_input and counts != EXPECTED_DEFAULT_COUNTS:
            raise SystemExit(
                f"Parser counts {dict(counts)} do not match expected "
                f"{dict(EXPECTED_DEFAULT_COUNTS)}."
            )
        pdf = build_resume_pdf(document)

    if not pdf.startswith(b"%PDF-"):
        raise SystemExit("Builder did not return a PDF file.")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(pdf)
    reader = PdfReader(str(args.output))
    extracted = " ".join(
        " ".join((page.extract_text() or "") for page in reader.pages).split()
    )
    expected_text = list(EXPECTED_TEXT)
    expected_text += [
        heading
        for section, heading in SECTION_HEADINGS.items()
        if counts[section] and heading not in expected_text
    ]
    missing = [value for value in expected_text if value not in extracted]
    summary = {
        "input": str(args.input),
        "model": args.model,
        "sections": dict(counts),
        "total_rows": sum(counts.values()),
        "pdf": str(args.output),
        "pdf_bytes": len(pdf),
        "pages": len(reader.pages),
        "missing_text": missing,
    }
    print(json.dumps(summary, indent=2))
    if missing:
        raise SystemExit("Built PDF is missing expected resume text.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
