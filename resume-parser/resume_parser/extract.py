from io import BytesIO
from zipfile import BadZipFile, ZipFile

from docx import Document
from docx.opc.exceptions import OpcError
from lxml.etree import XMLSyntaxError
from pypdf import PdfReader
from pypdf.errors import PyPdfError

from .errors import ParserError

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
