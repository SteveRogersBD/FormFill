import re
from io import BytesIO
from urllib.parse import quote, urlsplit
from zipfile import BadZipFile, ZipFile

from docx import Document
from docx.opc.exceptions import OpcError
from lxml.etree import XMLSyntaxError
from pypdf import PdfReader
from pypdf.errors import PyPdfError

from ..errors import APIError

FILE_ERRORS = (BadZipFile, KeyError, OpcError, XMLSyntaxError, ValueError, OSError)
MAX_SOURCE_TEXT = 45_000
MAX_DOCX_UNPACKED_BYTES = 40 * 1024 * 1024
TEX_ESCAPES = {
    "\\": r"\textbackslash{}",
    "{": r"\{",
    "}": r"\}",
    "$": r"\$",
    "&": r"\&",
    "#": r"\#",
    "%": r"\%",
    "_": r"\_",
    "~": r"\textasciitilde{}",
    "^": r"\textasciicircum{}",
}


def docx_paragraphs(data: bytes) -> list[dict]:
    try:
        with ZipFile(BytesIO(data)) as archive:
            if (
                sum(item.file_size for item in archive.infolist())
                > MAX_DOCX_UNPACKED_BYTES
            ):
                raise APIError(413, "The expanded Word file is too large.")
        document = Document(BytesIO(data))
        paragraphs = []
        for index, paragraph in enumerate(document.paragraphs):
            if paragraph.text.strip():
                paragraphs.append(
                    {"id": f"p{index}", "text": paragraph.text, "editable": True}
                )
        return paragraphs
    except APIError:
        raise
    except FILE_ERRORS:
        raise APIError(422, "The Word file could not be read.") from None


def extract_text(data: bytes, suffix: str) -> str:
    try:
        if suffix == "pdf":
            pdf = PdfReader(BytesIO(data))
            if len(pdf.pages) > 60:
                raise APIError(413, "Select a resume with 60 pages or fewer.")
            pages = [page.extract_text() or "" for page in pdf.pages]
            text = "\n".join(pages)
        else:
            with ZipFile(BytesIO(data)) as archive:
                if (
                    sum(item.file_size for item in archive.infolist())
                    > MAX_DOCX_UNPACKED_BYTES
                ):
                    raise APIError(413, "The expanded Word file is too large.")
            document = Document(BytesIO(data))
            blocks = []
            for block in document.iter_inner_content():
                if hasattr(block, "text"):
                    blocks.append(block.text)
                else:
                    for row in block.rows:
                        blocks.append(" ".join(cell.text for cell in row.cells))
            text = "\n".join(blocks)
    except APIError:
        raise
    except (*FILE_ERRORS, PyPdfError):
        raise APIError(422, "The resume file could not be read.") from None
    if not text.strip():
        raise APIError(
            422, "The resume has no selectable text. Upload a text-based copy."
        )
    if len(text) > MAX_SOURCE_TEXT:
        raise APIError(
            413, "The extracted resume text is too long. Use a smaller document."
        )
    return text.strip()


def latex_text(value: str) -> str:
    return "".join(TEX_ESCAPES.get(char, char) for char in value).strip()


def contact_link(value: str, label: str, *, email: bool = False) -> str:
    target = "mailto:" + value if email else value
    try:
        parsed = urlsplit(target)
    except ValueError:
        return latex_text(value)
    if email:
        eligible = bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value))
    else:
        eligible = (
            parsed.scheme in {"https", "http"}
            and bool(parsed.hostname)
            and parsed.username is None
        )
    if not eligible:
        return latex_text(value)
    normalized = re.sub(r"%(?![0-9a-fA-F]{2})", "%25", target)
    encoded = quote(normalized, safe=":/?&=@+._-#%")
    encoded = encoded.replace("%", r"\%").replace("#", r"\#")
    return r"\href{" + encoded + "}{" + latex_text(label) + "}"


def render_latex(template: str, fields: list[dict], contact: dict) -> str:
    sections = []
    for field in fields:
        if field["text"]:
            lines = [
                latex_text(line) for line in field["text"].splitlines() if line.strip()
            ]
            formatted = r"\par" + "\n"
            sections.append(
                r"\section{"
                + latex_text(field["id"].title())
                + "}\n"
                + formatted.join(lines)
            )
    name = latex_text(str(contact.get("fullName") or ""))
    location = ", ".join(
        str(contact[key]) for key in ("city", "state") if contact.get(key)
    )
    contact_parts = [latex_text(location)] if location else []
    if contact.get("email"):
        email = str(contact["email"])
        contact_parts.append(contact_link(email, email, email=True))
    if contact.get("phone"):
        contact_parts.append(latex_text(str(contact["phone"])))
    for key, title in (
        ("github", "GitHub"),
        ("linkedin", "LinkedIn"),
        ("portfolio", "Portfolio"),
    ):
        if contact.get(key):
            contact_parts.append(contact_link(str(contact[key]), title))
    contact_line = r" \enspace $\vert$ \enspace ".join(contact_parts)
    replacements = {
        "NAME": name,
        "CONTACT": contact_line,
        "SECTIONS": "\n".join(sections),
    }
    return re.sub(
        r"%%(NAME|CONTACT|SECTIONS)%%", lambda m: replacements[m[1]], template
    )
