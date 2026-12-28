"""Run a live parser -> builder check against both resume services.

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

import httpx
from pypdf import PdfReader

REPO = Path(__file__).resolve().parents[1]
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


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--parser-url", default="http://127.0.0.1:8091")
    parser.add_argument("--builder-url", default="http://127.0.0.1:8092")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--model", default="openai:gpt-6-luna")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(tempfile.gettempdir()) / "applyai-resume-built.pdf",
    )
    args = parser.parse_args()

    source = args.input.read_bytes()
    with httpx.Client(timeout=180.0) as client:
        parsed = client.post(
            f"{args.parser_url.rstrip('/')}/parse",
            headers={"X-ApplyAI-Model": args.model},
            files={"file": (args.input.name, source, "application/octet-stream")},
        )
        if parsed.status_code != 200:
            print(parsed.text[:1000], file=sys.stderr)
            raise SystemExit(f"Parser failed with HTTP {parsed.status_code}.")
        document = parsed.json()
        counts = check_parsed(document)
        is_default_input = args.input.resolve() == DEFAULT_INPUT.resolve()
        if is_default_input and counts != EXPECTED_DEFAULT_COUNTS:
            raise SystemExit(
                f"Parser counts {dict(counts)} do not match expected "
                f"{dict(EXPECTED_DEFAULT_COUNTS)}."
            )

        built = client.post(
            f"{args.builder_url.rstrip('/')}/build",
            json=document,
        )
        if built.status_code != 200:
            print(built.text[:1000], file=sys.stderr)
            raise SystemExit(f"Builder failed with HTTP {built.status_code}.")
        if not built.headers.get("content-type", "").startswith("application/pdf"):
            raise SystemExit("Builder did not return a PDF.")
        if not built.content.startswith(b"%PDF-"):
            raise SystemExit("Builder response is not a PDF file.")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(built.content)
    reader = PdfReader(str(args.output))
    text = " ".join(
        " ".join((page.extract_text() or "") for page in reader.pages).split()
    )
    expected_text = list(EXPECTED_TEXT)
    expected_text += [
        heading
        for section, heading in SECTION_HEADINGS.items()
        if counts[section] and heading not in expected_text
    ]
    missing = [value for value in expected_text if value not in text]
    summary = {
        "input": str(args.input),
        "model": args.model,
        "sections": dict(counts),
        "total_rows": sum(counts.values()),
        "pdf": str(args.output),
        "pdf_bytes": len(built.content),
        "pages": len(reader.pages),
        "missing_text": missing,
    }
    print(json.dumps(summary, indent=2))
    if missing:
        raise SystemExit("Built PDF is missing expected resume text.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
