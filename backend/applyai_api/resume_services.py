import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from flask import current_app

from .errors import APIError
from .graphs.context import prompt
from .graphs.model import ModelRun, generate
from .graphs.output import ResumeSectionsDraft
from .resume_schema import (
    SECTION_ORDER,
    ResumeValidationError,
    normalize_resume_document,
)

PARSE_RULES = prompt("resume_parse.txt")
MAX_PDF_BYTES = 5 * 1024 * 1024
TEMPLATE = (
    Path(__file__).with_name("templates") / "resume.tex"
).read_text(encoding="utf-8")
PLACEHOLDER = "%%RESUME_SECTIONS%%"

ESCAPES = {
    "\\": "\\textbackslash{}",
    "{": "\\{",
    "}": "\\}",
    "&": "\\&",
    "%": "\\%",
    "$": "\\$",
    "#": "\\#",
    "_": "\\_",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
    "|": "$\\mid$",
    "<": "\\textless{}",
    ">": "\\textgreater{}",
    "\u2013": "--",
    "\u2014": "---",
    "\u2018": "`",
    "\u2019": "'",
    "\u201c": "``",
    "\u201d": "''",
    "\u2026": "\\ldots{}",
    "\u00a0": "~",
    "\u2022": "\\textbullet{}",
    "\u2192": "$\\rightarrow$",
    "\u00ae": "\\textregistered{}",
    "\u00a9": "\\textcopyright{}",
    "\u2122": "\\texttrademark{}",
    "\r": " ",
    "\n": " ",
    "\t": " ",
}


def escape_latex(value) -> str:
    text = "" if value is None else str(value)
    return "".join(ESCAPES.get(char, char) for char in text)


def escape_latex_url(value) -> str:
    raw = ("" if value is None else str(value)).strip()
    parsed = urlsplit(raw)
    valid = (
        not any(char.isspace() for char in raw)
        and parsed.scheme in {"http", "https"}
        and bool(parsed.hostname)
    )
    if valid:
        try:
            parsed.port
        except ValueError:
            valid = False
    if not valid:
        raise ValueError("Links must use http or https.")
    return re.sub(r"([\\%#{}])", r"\\\1", raw)


def join_mid(parts: list[str]) -> str:
    return " $\\mid$ ".join(part for part in parts if part)


def date_range(start: str, end: str) -> str:
    return "--".join(part for part in (start, end) if part)


def render_bullets(bullets: list[str]) -> list[str]:
    if not bullets:
        return []
    return [
        "\\begin{itemize}",
        *(f"\\item {escape_latex(bullet)}" for bullet in bullets),
        "\\end{itemize}",
    ]


def render_education(rows: list[dict]) -> str:
    blocks = []
    for row in rows:
        right = join_mid(
            [
                escape_latex(row["location"]),
                date_range(
                    escape_latex(row["start_date"]),
                    escape_latex(row["end_date"]),
                ),
            ]
        )
        lines = [f"\\entry{{{escape_latex(row['subtitle'])}}}{{{right}}}"]
        degree = join_mid(
            [escape_latex(row["title"]), escape_latex(row["text"])]
        )
        if degree:
            lines.append(degree)
        blocks.append("\n".join(lines))
    return "\\section*{Education}\n" + "\n\n".join(blocks)


def render_skills(rows: list[dict]) -> str:
    lines = []
    for index, row in enumerate(rows):
        line = (
            f"\\textbf{{{escape_latex(row['title'])}:}} "
            f"{escape_latex(row['text'])}"
        )
        lines.append(line if index == len(rows) - 1 else line + "\\\\")
    return "\\section*{Technical Skills}\n" + "\n".join(lines)


def render_experience(rows: list[dict]) -> str:
    blocks = []
    for row in rows:
        left = join_mid(
            [escape_latex(row["subtitle"]), escape_latex(row["title"])]
        )
        right = join_mid(
            [
                escape_latex(row["location"]),
                date_range(
                    escape_latex(row["start_date"]),
                    escape_latex(row["end_date"]),
                ),
            ]
        )
        lines = [f"\\entry{{{left}}}{{{right}}}"]
        if row["text"]:
            lines.append(escape_latex(row["text"]))
        lines.extend(render_bullets(row["bullets"]))
        blocks.append("\n".join(lines))
    return "\\section*{Professional Experience}\n" + "\n\n".join(blocks)


def render_links(links: list[dict]) -> list[str]:
    return [
        f"\\href{{{escape_latex_url(link['url'])}}}"
        f"{{{escape_latex(link['label'])}}}"
        for link in links
    ]


def render_projects(rows: list[dict]) -> str:
    blocks = []
    for row in rows:
        left = join_mid(
            [escape_latex(row["title"]), *render_links(row["links"])]
        )
        right = date_range(
            escape_latex(row["start_date"]), escape_latex(row["end_date"])
        )
        lines = [f"\\entry{{{left}}}{{{right}}}"]
        lines.extend(render_bullets(row["bullets"]))
        blocks.append("\n".join(lines))
    return "\\section*{Projects}\n" + "\n\n".join(blocks)


def render_achievements(rows: list[dict]) -> str:
    line = " $\\mid$ ".join(escape_latex(row["title"]) for row in rows)
    return f"\\section*{{Achievements}}\n{line}"


RENDERERS = {
    "education": render_education,
    "skills": render_skills,
    "experience": render_experience,
    "projects": render_projects,
    "achievements": render_achievements,
}


def render_sections(sections: list[dict]) -> str:
    blocks = []
    for section in SECTION_ORDER:
        rows = [row for row in sections if row["section"] == section]
        if rows:
            blocks.append(RENDERERS[section](rows))
    return "\n\n".join(blocks)


def render_resume(document: dict) -> str:
    try:
        normalized = normalize_resume_document(document)
    except ResumeValidationError as error:
        raise APIError(400, str(error)) from None
    if TEMPLATE.count(PLACEHOLDER) != 1:
        raise RuntimeError(
            "The resume template needs one %%RESUME_SECTIONS%% placeholder."
        )
    return TEMPLATE.replace(
        PLACEHOLDER, render_sections(normalized["sections"])
    )


def parse_resume_source(
    run: ModelRun, text: str, source_format: str | None
) -> dict:
    source_format = source_format or (
        "tex" if "\\documentclass" in text or "\\section" in text else "text"
    )
    turn = {"source_format": source_format, "resume": text}
    output = generate(run, PARSE_RULES, {}, turn, ResumeSectionsDraft)
    try:
        return normalize_resume_document(output.model_dump())
    except ResumeValidationError as error:
        raise APIError(
            422, f"The parsed resume does not match the shared schema. {error}"
        ) from None


def is_tectonic(compiler: str) -> bool:
    return "tectonic" in Path(str(compiler)).name.lower()


def _compiler_works(compiler: str) -> bool:
    try:
        result = subprocess.run(
            [compiler, "--version"],
            capture_output=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return result.returncode == 0


def find_compiler(settings) -> str | None:
    configured = str(settings.get("LATEX_BIN") or "").strip()
    candidates = [configured] if configured else ["pdflatex", "tectonic"]
    for candidate in candidates:
        if _compiler_works(candidate):
            return candidate
    return None


def compiler_args(compiler: str, directory: str, source_path: str) -> list[str]:
    if is_tectonic(compiler):
        return ["--outdir", directory, source_path]
    return [
        "-no-shell-escape",
        "-no-mktex=tex",
        "-no-mktex=tfm",
        "-no-mktex=pk",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-file-line-error",
        "resume.tex",
    ]


def compile_message(stdout: str | None, stderr: str | None) -> str:
    output = "\n".join(part for part in (stdout, stderr) if part)
    for item in output.split("\n"):
        line = item.strip()
        if re.match(r"^(?:\./)?resume\.tex:\d+:|^!|^error:", line):
            return line[:280]
    return "LaTeX could not build the PDF. Check the resume text."


def compile_pdf(source: str, compiler: str, settings) -> bytes:
    timeout = float(settings.get("LATEX_TIMEOUT_MS") or 30000) / 1000
    directory = tempfile.mkdtemp(prefix="applyai-resume-")
    try:
        source_path = os.path.join(directory, "resume.tex")
        with open(source_path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(source)
        env = {**os.environ, "openin_any": "p", "openout_any": "p"}
        try:
            result = subprocess.run(
                [compiler, *compiler_args(compiler, directory, source_path)],
                cwd=directory,
                env=env,
                capture_output=True,
                text=True,
                errors="replace",
                timeout=timeout,
                check=False,
            )
        except FileNotFoundError:
            raise APIError(
                503,
                "The LaTeX compiler is not installed. "
                "Set LATEX_BIN to pdflatex or tectonic.",
            ) from None
        except subprocess.TimeoutExpired:
            raise APIError(
                422,
                "LaTeX compilation took too long. Shorten the resume or retry.",
            ) from None
        except OSError:
            raise APIError(
                503,
                "The LaTeX compiler could not start. "
                "Set LATEX_BIN to pdflatex or tectonic.",
            ) from None
        if result.returncode != 0:
            raise APIError(
                422, compile_message(result.stdout, result.stderr)
            )
        output = os.path.join(directory, "resume.pdf")
        if not os.path.isfile(output):
            raise APIError(
                422,
                "LaTeX produced no PDF. Check the resume text and template.",
            )
        if os.path.getsize(output) > MAX_PDF_BYTES:
            raise APIError(413, "The compiled PDF exceeds 5 MB.")
        with open(output, "rb") as handle:
            pdf = handle.read()
        if pdf[:5] != b"%PDF-":
            raise APIError(422, "LaTeX did not return a PDF.")
        return pdf
    finally:
        shutil.rmtree(directory, ignore_errors=True)


def build_resume_pdf(document: dict) -> bytes:
    source = render_resume(document)
    settings = current_app.config
    compiler = find_compiler(settings)
    if not compiler:
        raise APIError(
            503,
            "No LaTeX compiler is installed. "
            "Set LATEX_BIN to pdflatex or tectonic.",
        )
    return compile_pdf(source, compiler, settings)
