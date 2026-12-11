from io import BytesIO
from zipfile import ZipFile

from lxml import etree

from ..errors import APIError

WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MAX_EXPANDED_BYTES = 40 * 1024 * 1024
MAX_ENTRIES = 4000


def main_document(data: bytes) -> etree._Element:
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        if (
            len(entries) > MAX_ENTRIES
            or sum(item.file_size for item in entries) > MAX_EXPANDED_BYTES
        ):
            raise APIError(413, "The expanded Word file is too large.")
        if any(item.filename.lower().endswith("vbaproject.bin") for item in entries):
            raise APIError(422, "Macro-enabled Word files are unsupported.")
        if "[Content_Types].xml" not in archive.namelist():
            raise APIError(422, "The file is not a Word document.")
        markup = archive.read("word/document.xml")
    parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
    root = etree.fromstring(markup, parser)
    if root.getroottree().docinfo.doctype:
        raise APIError(422, "Unsupported XML declarations in the Word file.")
    return root


def paragraph_text(paragraph: etree._Element) -> str:
    text = []
    pending = list(reversed(paragraph))
    while pending:
        item = pending.pop()
        if item.tag in (WORD + "p", WORD + "del", WORD + "instrText"):
            continue
        if item.tag == WORD + "t":
            text.append(item.text or "")
        elif item.tag == WORD + "tab":
            text.append("\t")
        elif item.tag in (WORD + "br", WORD + "cr"):
            text.append("\n")
        else:
            pending.extend(reversed(item))
    return "".join(text)


def editor_targets(data: bytes) -> list[dict]:
    targets = []
    total = 0
    for index, node in enumerate(main_document(data).iter(WORD + "p")):
        text = paragraph_text(node)
        total += len(text)
        if index >= 2000 or total > 200_000:
            raise APIError(413, "The Word document contains too much text.")
        if text.strip():
            targets.append({"id": f"p{index}", "text": text, "editable": True})
            if len(targets) > 250 or len(text) > 8_000:
                raise APIError(
                    413, "The document exceeds the editable paragraph limits."
                )
    return targets
