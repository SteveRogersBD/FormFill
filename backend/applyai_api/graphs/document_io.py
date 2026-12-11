import re
from io import BytesIO
from zipfile import ZipFile

from docx import Document
from pypdf import PdfReader

from ..errors import APIError

MAX_SOURCE_TEXT = 45_000
MAX_DOCX_UNPACKED_BYTES = 40 * 1024 * 1024
TEX_ESCAPES = {
    "\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&",
    "#": r"\#", "%": r"\%", "_": r"\_", "~": r"\textasciitilde{}",
    "^": r"\textasciicircum{}",
}


def docx_paragraphs(data: bytes) -> list[dict]:
    try:
        with ZipFile(BytesIO(data)) as archive:
            if sum(item.file_size for item in archive.infolist()) > MAX_DOCX_UNPACKED_BYTES:
                raise APIError(413, "The expanded Word file is too large.")
        document = Document(BytesIO(data))
        paragraphs = []
        for index, paragraph in enumerate(document.paragraphs):
            if paragraph.text.strip():
                paragraphs.append({"id": f"p{index}", "text": paragraph.text, "editable": True})
        return paragraphs
    except APIError:
        raise
    except Exception:
        raise APIError(422, "The Word file could not be read.") from None
