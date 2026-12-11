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
