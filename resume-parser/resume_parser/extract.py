from io import BytesIO

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from .errors import ParserError

MAX_PDF_PAGES = 60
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
