from io import BytesIO
from zipfile import BadZipFile, ZipFile

from docx import Document
from docx.opc.exceptions import OpcError
from lxml.etree import XMLSyntaxError
from pypdf import PdfReader
from pypdf.errors import PyPdfError

from .errors import ParserError

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_PDF_PAGES = 60
MAX_DOCX_UNPACKED_BYTES = 40 * 1024 * 1024
MAX_SOURCE_CHARS = 100_000


def extract_pdf(data: bytes) -> str:
    try:
        reader = PdfReader(BytesIO(data))
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ParserError(
                413, f"Choose a resume with {MAX_PDF_PAGES} pages or fewer."
            )
        text = "\n".join(page.extract_text() or "" for page in reader.pages)
    except ParserError:
        raise
    except (PyPdfError, ValueError, OSError, KeyError, TypeError, AttributeError):
        raise ParserError(422, "The PDF resume could not be read.") from None
    text = text.strip()
    if not text:
        raise ParserError(
            422, "The PDF has no selectable text. Upload a text-based copy."
        )
    return text


def extract_docx(data: bytes) -> str:
    try:
        with ZipFile(BytesIO(data)) as archive:
            expanded = sum(item.file_size for item in archive.infolist())
            if expanded > MAX_DOCX_UNPACKED_BYTES:
                raise ParserError(413, "The expanded Word file is too large.")
        document = Document(BytesIO(data))
        blocks = []
        for block in document.iter_inner_content():
            if hasattr(block, "text"):
                blocks.append(block.text)
            else:
                for row in block.rows:
                    blocks.append(" ".join(cell.text for cell in row.cells))
        text = "\n".join(blocks).strip()
    except ParserError:
        raise
    except (BadZipFile, KeyError, OpcError, XMLSyntaxError, ValueError, OSError):
        raise ParserError(422, "The Word resume could not be read.") from None
    if not text:
        raise ParserError(422, "The Word resume has no text.")
    return text


def extract_plain(data: bytes) -> str:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ParserError(422, "The resume text must use UTF-8.") from None
    text = text.strip()
    if not text:
        raise ParserError(422, "The resume is empty.")
    return text


def extract_source(filename: str, data: bytes) -> tuple[str, str]:
    if len(data) > MAX_FILE_BYTES:
        raise ParserError(413, "Choose a resume file up to 10 MiB.")
    name = (filename or "").strip().lower()
    suffix = name.rsplit(".", 1)[1] if "." in name else ""
    if suffix == "pdf":
        text, source_format = extract_pdf(data), "text"
    elif suffix == "docx":
        text, source_format = extract_docx(data), "text"
    elif suffix in {"tex", "latex"}:
        text, source_format = extract_plain(data), "tex"
    elif suffix in {"txt", "md"}:
        text, source_format = extract_plain(data), "text"
    else:
        raise ParserError(400, "Choose a PDF, DOCX, TEX, or TXT resume.")
    if len(text) > MAX_SOURCE_CHARS:
        raise ParserError(413, "The resume text is too long. Use a smaller document.")
    return text, source_format
