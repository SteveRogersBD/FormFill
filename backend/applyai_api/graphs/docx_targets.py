from io import BytesIO
from zipfile import ZipFile

from lxml import etree

from ..errors import APIError

WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MAX_EXPANDED_BYTES = 40 * 1024 * 1024
MAX_ENTRIES = 4000
