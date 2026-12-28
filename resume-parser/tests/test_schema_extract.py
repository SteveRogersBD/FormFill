import json
import sys
import unittest
from io import BytesIO
from pathlib import Path

SERVICE = Path(__file__).resolve().parents[1]
REPO = SERVICE.parent
CONTRACT_CASES = json.loads(
    (REPO / "shared" / "resume-contract-cases.json").read_text(encoding="utf-8")
)
if str(SERVICE) not in sys.path:
    sys.path.insert(0, str(SERVICE))

from docx import Document

from resume_parser.errors import ParserError
from resume_parser.extract import extract_source
from resume_parser.schema import (
    SECTION_ORDER,
    ResumeValidationError,
    normalize_resume_document,
)


def row(section, **overrides):
    base = {
        "section": section,
        "title": "",
        "subtitle": "",
        "location": "",
        "start_date": "",
        "end_date": "",
        "text": "",
        "bullets": [],
        "links": [],
    }
    base.update(overrides)
    return base


class ResumeSchemaTests(unittest.TestCase):
    def test_section_order_comes_from_the_shared_schema(self):
        self.assertEqual(
            SECTION_ORDER,
            ("education", "skills", "experience", "projects", "achievements"),
        )

    def test_normalizes_whitespace_and_groups_sections_in_template_order(self):
        payload = {
            "sections": [
                row("achievements", title="  Champion, TruHacks 2024  "),
                row(
                    "skills",
                    title=" Languages: ",
                    text=" Python, SQL ",
                ),
                row(
                    "education",
                    title=" B.S. Computer Science ",
                    subtitle=" Truman State University ",
                    location=" Kirksville, MO ",
                    end_date=" May 2027 ",
                    text=" GPA: 4.00 ",
                ),
            ]
        }
        result = normalize_resume_document(payload)
        self.assertEqual(
            [item["section"] for item in result["sections"]],
            ["education", "skills", "achievements"],
        )
        self.assertEqual(result["sections"][1]["title"], "Languages")
        self.assertEqual(result["sections"][1]["text"], "Python, SQL")
        self.assertEqual(result["sections"][0]["subtitle"], "Truman State University")

    def test_rejects_unknown_section_and_missing_fields(self):
        with self.assertRaises(ResumeValidationError):
            normalize_resume_document(
                {"sections": [row("summary", text="Engineer")]}
            )
        with self.assertRaises(ResumeValidationError):
            normalize_resume_document(
                {"sections": [row("skills", title="Languages")]}
            )
        with self.assertRaises(ResumeValidationError):
            normalize_resume_document({"sections": []})

    def test_rejects_bad_links_and_empty_bullets(self):
        cases = [
            row("projects", title="Axon", links=[{"label": "Code", "url": "ftp://x"}]),
            row(
                "projects",
                title="Axon",
                links=[{"label": "Code", "url": "https://example.com/a b"}],
            ),
            row(
                "experience",
                title="Engineer",
                subtitle="Example",
                bullets=["Built APIs.", " "],
            ),
        ]
        for payload in cases:
            with self.subTest(section=payload["section"]):
                with self.assertRaises(ResumeValidationError):
                    normalize_resume_document({"sections": [payload]})

    def test_accepts_project_links(self):
        payload = {
            "sections": [
                row(
                    "projects",
                    title="Axon",
                    links=[
                        {
                            "label": " Code ",
                            "url": " https://github.com/example/axon ",
                        }
                    ],
                )
            ]
        }
        result = normalize_resume_document(payload)
        self.assertEqual(
            result["sections"][0]["links"][0],
            {"label": "Code", "url": "https://github.com/example/axon"},
        )


class SharedContractTests(unittest.TestCase):
    def test_accepts_every_shared_valid_case(self):
        for case in CONTRACT_CASES["valid"]:
            with self.subTest(case=case["name"]):
                normalize_resume_document(case["document"])

    def test_rejects_every_shared_invalid_case(self):
        for case in CONTRACT_CASES["invalid"]:
            with self.subTest(case=case["name"]):
                with self.assertRaises(ResumeValidationError):
                    normalize_resume_document(case["document"])


class ExtractTests(unittest.TestCase):
    def test_reads_tex_source_as_tex(self):
        source = b"\\documentclass{article}\\n\\section*{Education}\\nTruman State University\\n"
        text, source_format = extract_source("resume.tex", source)
        self.assertEqual(source_format, "tex")
        self.assertIn("Truman State University", text)

    def test_reads_docx_paragraphs_and_tables(self):
        document = Document()
        document.add_paragraph("Education")
        table = document.add_table(rows=1, cols=2)
        table.cell(0, 0).text = "Truman State University"
        table.cell(0, 1).text = "May 2027"
        stream = BytesIO()
        document.save(stream)
        text, source_format = extract_source("resume.docx", stream.getvalue())
        self.assertEqual(source_format, "text")
        self.assertIn("Education", text)
        self.assertIn("Truman State University May 2027", text)

    def test_reads_pdf_fixture(self):
        pdf = REPO / "src" / "__tests__" / "fixtures" / "sample-resume.pdf"
        text, source_format = extract_source("sample.pdf", pdf.read_bytes())
        self.assertEqual(source_format, "text")
        self.assertGreater(len(text.strip()), 100)

    def test_rejects_unknown_type_empty_text_and_large_files(self):
        cases = [
            ("resume.rtf", b"text", 400),
            ("resume.txt", b"  ", 422),
            ("resume.txt", b"\xff\xfe", 422),
            ("resume.pdf", b"not a pdf", 422),
            ("resume.tex", b"x" * (100_001), 413),
        ]
        for filename, data, status in cases:
            with self.subTest(filename=filename, status=status):
                with self.assertRaises(ParserError) as caught:
                    extract_source(filename, data)
                self.assertEqual(caught.exception.status, status)


if __name__ == "__main__":
    unittest.main()
