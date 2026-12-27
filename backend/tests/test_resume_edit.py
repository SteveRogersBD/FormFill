import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from applyai_api.controllers.document_inputs import draft_context
from applyai_api.errors import APIError
from applyai_api.graphs import documents, latex_resume, resume
from applyai_api.graphs.context import prompt
from applyai_api.graphs.contracts import TailorResume
from applyai_api.graphs.model import ModelRun, generation_input
from applyai_api.graphs.output import (
    DocumentDraft,
    DraftField,
    LatexEdit,
    LatexResumeEdits,
)

JOB = {"company": "Example", "role": "Backend Engineer", "description": "Build APIs."}
SOURCE = (
    "\\documentclass{article}\n"
    "\\begin{document}\n"
    "\\section*{Experience}\n"
    "\\begin{itemize}\\item Built REST APIs for 3 teams.\\end{itemize}\n"
    "\\end{document}\n"
)


def resume_edit_state(context, generated=None):
    return {
        "run": ModelRun("owner", "request", "resume"),
        "context": context,
        "turn": {"instruction": "Add supported keywords."},
        "current": None,
        "generated": generated or [],
    }


class ResumeContextTests(unittest.TestCase):
    def test_latex_resume_context_only_sends_the_base_resume_and_job(self):
        command = TailorResume(job=JOB, resume_tex=SOURCE, format="latex")
        context = draft_context("resume", command, format="latex")
        self.assertEqual(context["mode"], "edit")
        self.assertEqual(context["resume_tex"], SOURCE.strip())
        self.assertEqual(context["facts"], {"resume": SOURCE.strip()})
        self.assertEqual(resume.mode({"context": context}), "edit_latex")
        for heavy_key in ("template", "reference", "paragraphs", "contact", "selected_entries"):
            self.assertNotIn(heavy_key, context)

    def test_docx_resume_context_uses_the_current_paragraphs_only(self):
        applicant = {
            "fullName": "Example Person",
            "skills": ["Python", "PostgreSQL", "Kubernetes"],
            "workExperience": [{"id": "role-1", "jobTitle": "Engineer", "company": "Old Co"}],
            "projects": ["Large unrelated project description"],
            "achievements": ["Many unrelated achievements"],
        }
        paragraphs = [
            {"id": "p0", "text": "Example Person"},
            {"id": "p1", "text": "Experience"},
            {"id": "p2", "text": "Built REST APIs."},
            {"id": "p3", "text": "Education"},
            {"id": "p4", "text": "B.S. Computer Science"},
            {"id": "p5", "text": "Skills"},
            {"id": "p6", "text": "Skills: Python, PostgreSQL"},
            {"id": "p7", "text": "Projects"},
            {"id": "p8", "text": "Built a database tool."},
            {"id": "p9", "text": "Jan 2024 – May 2024"},
            {"id": "p10", "text": ""},
        ]
        command = TailorResume(job=JOB, format="docx", paragraphs=paragraphs)
        with patch("applyai_api.controllers.document_inputs.profile", return_value=applicant):
            context = draft_context("resume", command, format="docx")
        self.assertTrue(context["edit_existing"])
        self.assertEqual(context["rules"], prompt("resume_edit.txt"))
        self.assertEqual(
            context["facts"],
            {
                f"document.p{index}": item["text"]
                for index, item in enumerate(paragraphs)
                if item["text"]
            },
        )
        editable = {item["id"]: item["editable"] for item in context["paragraphs"]}
        self.assertEqual(
            editable,
            {
                "p0": False,
                "p1": False,
                "p2": True,
                "p3": False,
                "p4": False,
                "p5": False,
                "p6": True,
                "p7": False,
                "p8": True,
                "p9": False,
                "p10": False,
            },
        )
        self.assertNotIn("fullName", context["facts"])
        self.assertNotIn("skills", context["facts"])
        self.assertNotIn("template", context)
        self.assertNotIn("reference", context)

    def test_docx_resume_without_section_headings_stays_editable(self):
        command = TailorResume(
            job=JOB,
            format="docx",
            paragraphs=[{"id": "p0", "text": "Built REST APIs."}],
        )
        with patch("applyai_api.controllers.document_inputs.profile", return_value={}):
            context = draft_context("resume", command, format="docx")
        self.assertTrue(context["paragraphs"][0]["editable"])

    def test_explicit_editable_paragraphs_are_kept_for_selected_edits(self):
        command = TailorResume(
            job=JOB,
            format="docx",
            paragraphs=[
                {"id": "p0", "text": "Example Person", "editable": True},
                {"id": "p1", "text": "Built REST APIs.", "editable": False},
            ],
        )
        with patch("applyai_api.controllers.document_inputs.profile", return_value={}):
            context = draft_context("resume", command, format="docx")
        self.assertEqual(
            [item["editable"] for item in context["paragraphs"]], [True, False]
        )

    def test_latex_resume_without_source_is_rejected(self):
        command = TailorResume(job=JOB, format="latex")
        with self.assertRaises(APIError) as caught:
            draft_context("resume", command, format="latex")
        self.assertEqual(caught.exception.code, 400)
        self.assertIn("current LaTeX resume", caught.exception.description)


class WordLightEditTests(unittest.TestCase):
    def context(self, **overrides):
        context = {
            "workflow": "resume",
            "format": "docx",
            "job": JOB,
            "rules": "Edit lightly.",
            "edit_existing": True,
            "word_snapshot": True,
            "paragraphs": [
                {"id": "p0", "text": "Built REST APIs.", "editable": True},
                {"id": "p1", "text": "Skills: Python, PostgreSQL", "editable": True},
            ],
            "facts": {
                "document.p0": "Built REST APIs.",
                "document.p1": "Skills: Python, PostgreSQL",
            },
        }
        context.update(overrides)
        return context

    def test_draft_sends_the_resume_once_and_keeps_evidence_ids(self):
        context = self.context()
        state = resume_edit_state(context)
        draft = DocumentDraft(
            fields=[
                DraftField(
                    id="p1",
                    text="Skills: Python, PostgreSQL, Docker",
                    fact_ids=["document.p1"],
                )
            ],
            notes=["Added Docker."],
        )
        with patch.object(documents, "generate", return_value=draft) as generate:
            documents.draft_document(state)
        sent_context = generate.call_args.args[2]
        self.assertNotIn("facts", sent_context)
        self.assertEqual(sent_context["fact_ids"], ["document.p0", "document.p1"])
        self.assertEqual(sent_context["paragraphs"], context["paragraphs"])
        sent_turn = generate.call_args.args[3]
        self.assertNotIn("required_field_ids", sent_turn)
        self.assertIn("revision_mode", sent_turn)

        messages = generation_input(
            "Edit lightly.",
            {
                "job": JOB,
                "paragraphs": context["paragraphs"],
                "fact_ids": ["document.p0", "document.p1"],
            },
            {"instruction": "Add keywords."},
        )
        self.assertNotIn("fact_ids", messages[1]["content"])
        self.assertIn(
            '"available_fact_ids": ["document.p0", "document.p1"]',
            messages[2]["content"],
        )

    def test_first_turn_accepts_only_changed_paragraphs(self):
        fields = documents.document_fields(
            resume_edit_state(
                self.context(),
                [DraftField(id="p1", text="Skills: Python, PostgreSQL, Docker", fact_ids=["document.p1"])],
            )
        )
        self.assertEqual(fields[0]["text"], "Built REST APIs.")
        self.assertEqual(fields[1]["text"], "Skills: Python, PostgreSQL, Docker")

    def test_light_edit_cannot_remove_a_paragraph_or_change_layout(self):
        for text, message in (
            ("", "cannot remove a paragraph"),
            ("Skills:\tPython, PostgreSQL", "changed the Word paragraph layout"),
        ):
            with self.subTest(text=text), self.assertRaises(APIError) as caught:
                documents.document_fields(
                    resume_edit_state(
                        self.context(),
                        [DraftField(id="p1", text=text, fact_ids=["document.p1"])],
                    )
                )
            self.assertEqual(caught.exception.code, 422)
            self.assertIn(message, caught.exception.description)

    def test_light_edit_preserves_numbers_links_and_contact_details(self):
        cases = [
            (
                {"id": "p0", "text": "Cut latency by 40%.", "editable": True},
                "Cut latency by 30%.",
                "changed or removed a number",
            ),
            (
                {"id": "p0", "text": "Built REST APIs.", "editable": True},
                "Built 10 REST APIs.",
                "added an unsupported number",
            ),
            (
                {"id": "p0", "text": "Contact: person@example.com", "editable": True},
                "Contact: other@example.com",
                "changed a link or contact detail",
            ),
        ]
        for paragraph, after, message in cases:
            facts = {f"document.{paragraph['id']}": paragraph["text"]}
            context = self.context(paragraphs=[paragraph], facts=facts)
            with self.subTest(message=message), self.assertRaises(APIError) as caught:
                documents.document_fields(
                    resume_edit_state(
                        context,
                        [DraftField(id="p0", text=after, fact_ids=["document.p0"])],
                    )
                )
            self.assertEqual(caught.exception.code, 422)
            self.assertIn(message, caught.exception.description)

    def test_light_edit_requires_a_known_resume_fact(self):
        with self.assertRaises(APIError) as caught:
            documents.document_fields(
                resume_edit_state(
                    self.context(),
                    [DraftField(id="p1", text="Skills: Python, Rust", fact_ids=["skills"])],
                )
            )
        self.assertEqual(caught.exception.code, 422)

    def test_other_workflows_still_require_all_editable_fields(self):
        context = self.context(edit_existing=False, workflow="cover_letter")
        with self.assertRaises(APIError) as caught:
            documents.document_fields(
                resume_edit_state(
                    context,
                    [DraftField(id="p0", text="Dear team,", fact_ids=["document.p0"])],
                )
            )
        self.assertEqual(caught.exception.code, 422)
        self.assertIn("omitted an editable section", caught.exception.description)


class LatexLightEditTests(unittest.TestCase):
    def context(self):
        return {
            "workflow": "resume",
            "mode": "edit",
            "format": "latex",
            "job": JOB,
            "resume_tex": SOURCE,
            "facts": {"resume": SOURCE},
            "draft_revision": "revision",
        }

    def edit(self, before, after, fact_ids=None):
        return LatexResumeEdits(
            edits=[
                LatexEdit(
                    before=before,
                    after=after,
                    fact_ids=["resume"] if fact_ids is None else fact_ids,
                )
            ],
            notes=["Added a supported keyword."],
        )

    def test_applies_a_small_text_edit_and_sends_only_the_resume_and_job(self):
        output = self.edit(
            "Built REST APIs for 3 teams.",
            "Built reliable REST APIs for 3 teams.",
        )
        with patch.object(latex_resume, "generate", return_value=output) as generate:
            result = latex_resume.edit_latex_resume(resume_edit_state(self.context()))
        self.assertIn("Built reliable REST APIs for 3 teams.", result["result"]["latex"])
        self.assertEqual(result["result"]["notes"], ["Added a supported keyword."])
        sent_context = generate.call_args.args[2]
        self.assertEqual(sent_context, {"job": JOB, "facts": {"resume": SOURCE}})
        self.assertNotIn("current_draft", generate.call_args.args[3])

    def test_rejects_edits_that_change_numbers_commands_or_missing_evidence(self):
        cases = [
            (
                self.edit("Built REST APIs for 3 teams.", "Built REST APIs for 5 teams."),
                "changed or removed a number",
            ),
            (
                self.edit(
                    "Built REST APIs for 3 teams.",
                    "Built \\textbf{REST} APIs for 3 teams.",
                ),
                "changed commands or formatting",
            ),
            (
                self.edit(
                    "Built REST APIs for 3 teams.",
                    "Built reliable REST APIs for 3 teams.",
                    [],
                ),
                "without supporting evidence",
            ),
            (
                self.edit(
                    "Built REST APIs for 3 teams.",
                    "Built reliable REST APIs for 3 teams.",
                    ["profile.skills"],
                ),
                "without supporting evidence",
            ),
        ]
        for output, message in cases:
            with self.subTest(message=message), patch.object(
                latex_resume, "generate", return_value=output
            ), self.assertRaises(APIError) as caught:
                latex_resume.edit_latex_resume(resume_edit_state(self.context()))
            self.assertEqual(caught.exception.code, 422)
            self.assertIn(message, caught.exception.description)

    def test_rejects_unescaped_special_characters_and_link_or_email_changes(self):
        for after in (
            "Built R&D REST APIs for 3 teams.",
            "Built APIs with C# for 3 teams.",
            "Built foo_bar REST APIs for 3 teams.",
            "Built 50% REST APIs for 3 teams.",
        ):
            with self.subTest(after=after), patch.object(
                latex_resume,
                "generate",
                return_value=self.edit("Built REST APIs for 3 teams.", after),
            ), self.assertRaises(APIError) as caught:
                latex_resume.edit_latex_resume(resume_edit_state(self.context()))
            self.assertEqual(caught.exception.code, 422)
            self.assertIn("unescaped special character", caught.exception.description)

        escaped = self.edit(
            "Built REST APIs for 3 teams.",
            "Built R\\&D REST APIs for 3 teams.",
        )
        with patch.object(latex_resume, "generate", return_value=escaped):
            result = latex_resume.edit_latex_resume(resume_edit_state(self.context()))
        self.assertIn("Built R\\&D REST APIs for 3 teams.", result["result"]["latex"])

        link_source = SOURCE.replace(
            "Built REST APIs for 3 teams.",
            "Portfolio: \\href{https://example.com/old}{example.com/old}.",
        )
        email_source = SOURCE.replace(
            "Built REST APIs for 3 teams.", "Contact: person@example.com"
        )
        cases = [
            (
                link_source,
                "https://example.com/old",
                "https://example.com/new",
            ),
            (email_source, "person@example.com", "other@example.com"),
        ]
        for source, before, after in cases:
            context = self.context()
            context["resume_tex"] = source
            context["facts"] = {"resume": source}
            with self.subTest(before=before), patch.object(
                latex_resume, "generate", return_value=self.edit(before, after)
            ), self.assertRaises(APIError) as caught:
                latex_resume.edit_latex_resume(resume_edit_state(context))
            self.assertEqual(caught.exception.code, 422)
            self.assertIn("changed a link or contact detail", caught.exception.description)

    def test_resume_graph_routes_latex_source_to_light_edit(self):
        output = self.edit(
            "Built REST APIs for 3 teams.",
            "Built reliable REST APIs for 3 teams.",
        )
        with patch.object(latex_resume, "generate", return_value=output) as generate:
            result = resume.graph.invoke(resume_edit_state(self.context()))
        self.assertIn("Built reliable REST APIs for 3 teams.", result["result"]["latex"])
        self.assertEqual(generate.call_args.args[1], latex_resume.EDIT_RULES)

    def test_rejects_non_unique_protected_or_new_number_edits(self):
        repeated = SOURCE.replace(
            "Built REST APIs for 3 teams.",
            "Built REST APIs for 3 teams. Built services.",
        )
        cases = [
            (
                repeated,
                self.edit("Built", "Created"),
                "did not match the current source once",
            ),
            (
                SOURCE,
                self.edit("\\section*{Experience}", "\\section*{Work}"),
                "tried to change headings or links",
            ),
            (
                SOURCE,
                self.edit("Built REST APIs", "Built 10 REST APIs"),
                "added an unsupported number",
            ),
            (
                SOURCE,
                self.edit(
                    "Built REST APIs for 3 teams.",
                    "Built REST APIs for 3 teams.\nExtra line",
                ),
                "changed line breaks",
            ),
        ]
        for source, output, message in cases:
            context = self.context()
            context["resume_tex"] = source
            context["facts"] = {"resume": source}
            with self.subTest(message=message), patch.object(
                latex_resume, "generate", return_value=output
            ), self.assertRaises(APIError) as caught:
                latex_resume.edit_latex_resume(resume_edit_state(context))
            self.assertEqual(caught.exception.code, 422)
            self.assertIn(message, caught.exception.description)


if __name__ == "__main__":
    unittest.main()
