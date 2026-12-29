import base64
import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import httpx
from flask import Flask, g

from applyai_api.controllers import resume as resume_controller
from applyai_api.db import resumes as resume_store
from applyai_api.errors import APIError
from applyai_api.graphs import resume_full
from applyai_api.graphs.contracts import BuildResume, Job, SaveResumeDocument
from applyai_api.graphs.output import ResumeSectionsDraft
from applyai_api.graphs.resume_full import tailor_sections
from applyai_api.graphs.model import ModelRun
from applyai_api.resume_schema import (
    ResumeValidationError,
    normalize_resume_document,
)
from applyai_api import resume_services

CONTRACT_CASES = json.loads(
    (REPO / "shared" / "resume-contract-cases.json").read_text(encoding="utf-8")
)
JOB = {
    "company": "Example",
    "role": "Backend Engineer",
    "description": "Build reliable APIs with Python and PostgreSQL.",
    "url": "https://jobs.example.com/backend",
}
VALID = {
    "sections": [
        {
            "section": "education",
            "title": "B.S. Computer Science",
            "subtitle": "Truman State University",
            "location": "Kirksville, MO",
            "start_date": "",
            "end_date": "May 2027",
            "text": "GPA: 4.00",
            "bullets": [],
            "links": [],
        },
        {
            "section": "skills",
            "title": "Languages",
            "subtitle": "",
            "location": "",
            "start_date": "",
            "end_date": "",
            "text": "Python, PostgreSQL",
            "bullets": [],
            "links": [],
        },
        {
            "section": "projects",
            "title": "Axon",
            "subtitle": "",
            "location": "",
            "start_date": "Mar 2026",
            "end_date": "Present",
            "text": "",
            "bullets": ["Built an API."],
            "links": [{"label": "Code", "url": "https://example.com/axon"}],
        },
    ]
}


def draft(document):
    return ResumeSectionsDraft.model_validate(document)


class FakeResponse:
    def __init__(self, status_code=200, data=None, content=None, headers=None):
        self.status_code = status_code
        self._data = data
        self.content = content or b""
        self.headers = headers or {}

    def json(self):
        return self._data


class SharedSchemaTests(unittest.TestCase):
    def test_accepts_every_shared_valid_case(self):
        for case in CONTRACT_CASES["valid"]:
            with self.subTest(case=case["name"]):
                normalize_resume_document(case["document"])

    def test_rejects_every_shared_invalid_case(self):
        for case in CONTRACT_CASES["invalid"]:
            with self.subTest(case=case["name"]):
                with self.assertRaises(ResumeValidationError):
                    normalize_resume_document(case["document"])


class ResumeTailorTests(unittest.TestCase):
    def test_sends_the_full_job_and_resume_json_and_returns_normalized_sections(self):
        with patch.object(
            resume_full, "generate", return_value=draft(VALID)
        ) as generate:
            result = tailor_sections(
                ModelRun("owner", "request", "resume"), JOB, VALID, "Emphasize APIs."
            )
        self.assertEqual(result, VALID)
        rules, context, turn, output = (
            generate.call_args.args[1],
            generate.call_args.args[2],
            generate.call_args.args[3],
            generate.call_args.args[4],
        )
        self.assertIn("Return a complete resume in the same JSON schema", rules)
        self.assertEqual(context["job"], JOB)
        self.assertEqual(context["job"]["description"], JOB["description"])
        self.assertEqual(context["resume"], VALID)
        self.assertEqual(turn, {"instruction": "Emphasize APIs."})
        self.assertIs(output, ResumeSectionsDraft)

    def test_uses_a_default_instruction_when_none_is_given(self):
        with patch.object(
            resume_full, "generate", return_value=draft(VALID)
        ) as generate:
            tailor_sections(ModelRun("owner", "request", "resume"), JOB, VALID, "")
        self.assertEqual(
            generate.call_args.args[3],
            {"instruction": resume_full.DEFAULT_INSTRUCTION},
        )

    def test_retries_once_with_the_validation_error_then_succeeds(self):
        invalid = copy.deepcopy(VALID)
        invalid["sections"][0]["subtitle"] = ""
        with patch.object(
            resume_full,
            "generate",
            side_effect=[draft(invalid), draft(VALID)],
        ) as generate:
            result = tailor_sections(
                ModelRun("owner", "request", "resume"), JOB, VALID, "Tailor."
            )
        self.assertEqual(result, VALID)
        self.assertEqual(generate.call_count, 2)
        first_run = generate.call_args_list[0].args[0]
        second_run = generate.call_args_list[1].args[0]
        self.assertNotEqual(first_run.request_id, second_run.request_id)
        self.assertEqual(second_run.owner, "owner")
        self.assertEqual(second_run.workflow, "resume")
        retry_turn = generate.call_args_list[1].args[3]
        self.assertEqual(retry_turn["instruction"], "Tailor.")
        self.assertIn("education needs subtitle", retry_turn["repair"]["problem"])
        self.assertEqual(retry_turn["repair"]["previous_output"], invalid)

    def test_stops_after_one_retry_when_the_output_is_still_invalid(self):
        invalid = copy.deepcopy(VALID)
        invalid["sections"][0]["subtitle"] = ""
        with patch.object(
            resume_full,
            "generate",
            side_effect=[draft(invalid), draft(invalid)],
        ) as generate:
            with self.assertRaises(APIError) as caught:
                tailor_sections(
                    ModelRun("owner", "request", "resume"), JOB, VALID, ""
                )
        self.assertEqual(caught.exception.code, 422)
        self.assertIn("could not return a valid resume", caught.exception.description)
        self.assertEqual(generate.call_count, 2)

    def test_does_not_retry_rate_limit_errors(self):
        with patch.object(
            resume_full,
            "generate",
            side_effect=APIError(429, "OpenAI rate limit."),
        ) as generate:
            with self.assertRaises(APIError) as caught:
                tailor_sections(
                    ModelRun("owner", "request", "resume"), JOB, VALID, ""
                )
        self.assertEqual(caught.exception.code, 429)
        generate.assert_called_once()

    def test_retries_incomplete_provider_output_once(self):
        with patch.object(
            resume_full,
            "generate",
            side_effect=[APIError(422, "OpenAI did not return a complete draft."), draft(VALID)],
        ) as generate:
            result = tailor_sections(
                ModelRun("owner", "request", "resume"), JOB, VALID, ""
            )
        self.assertEqual(result, VALID)
        self.assertEqual(generate.call_count, 2)
        retry_turn = generate.call_args_list[1].args[3]
        self.assertIn("complete draft", retry_turn["repair"]["problem"])

    def test_does_not_retry_provider_errors_that_are_not_incomplete_output(self):
        for error in (
            APIError(504, "OpenAI timed out."),
            APIError(503, "No AI model is configured."),
            APIError(502, "OpenAI could not return a valid workflow result."),
        ):
            with self.subTest(error=error.description), patch.object(
                resume_full, "generate", side_effect=error
            ) as generate:
                with self.assertRaises(APIError) as caught:
                    tailor_sections(
                        ModelRun("owner", "request", "resume"), JOB, VALID, ""
                    )
            self.assertEqual(caught.exception.code, error.code)
            generate.assert_called_once()


class ResumeServiceTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.config.update(
            {
                "RESUME_PARSER_URL": "http://parser.test",
                "RESUME_BUILDER_URL": "http://builder.test/",
                "RESUME_SERVICE_TIMEOUT": 30,
                "OLLAMA_MODEL": "qwen3.5:4b",
                "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
                "OPENAI_MODEL": "gpt-6-luna",
                "OPENAI_API_KEY": "test-key",
                "OPENROUTER_MODEL": "",
                "OPENROUTER_API_KEY": "",
            }
        )
        self.app_context = self.app.app_context()
        self.app_context.push()

    def tearDown(self):
        self.app_context.pop()

    def test_parse_source_posts_text_format_and_model_header(self):
        with self.app.test_request_context(
            headers={"X-ApplyAI-Model": "openai:gpt-6-luna"}
        ), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(200, VALID),
        ) as post:
            result = resume_services.parse_resume_source("resume text", "tex")
        self.assertEqual(result, VALID)
        self.assertEqual(post.call_args.args[0], "http://parser.test/parse")
        self.assertEqual(
            post.call_args.kwargs["json"], {"text": "resume text", "format": "tex"}
        )
        self.assertEqual(
            post.call_args.kwargs["headers"],
            {"Content-Type": "application/json", "X-ApplyAI-Model": "openai:gpt-6-luna"},
        )

    def test_parse_source_does_not_send_an_openrouter_model_to_the_parser(self):
        with self.app.test_request_context(
            headers={"X-ApplyAI-Model": "openai:gpt-6-luna"}
        ), patch.object(
            resume_services,
            "parser_model",
            return_value="",
        ), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(200, VALID),
        ) as post:
            resume_services.parse_resume_source("resume text", None)
        self.assertEqual(post.call_args.kwargs["json"], {"text": "resume text"})
        self.assertNotIn("X-ApplyAI-Model", post.call_args.kwargs["headers"])

    def test_parse_source_maps_upstream_errors_and_invalid_json(self):
        with patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(422, {"error": "Parser could not read it."}),
        ):
            with self.assertRaises(APIError) as caught:
                resume_services.parse_resume_source("text", "text")
        self.assertEqual(caught.exception.code, 422)
        self.assertEqual(caught.exception.description, "Parser could not read it.")
        with patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(503, {"error": "Model down."}),
        ):
            with self.assertRaises(APIError) as caught:
                resume_services.parse_resume_source("text", "text")
        self.assertEqual(caught.exception.code, 502)
        self.assertEqual(caught.exception.description, "Model down.")
        with patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(200, {"sections": []}),
        ):
            with self.assertRaises(APIError) as caught:
                resume_services.parse_resume_source("text", "text")
        self.assertEqual(caught.exception.code, 502)
        self.assertIn("invalid JSON", caught.exception.description)

    def test_render_and_build_call_the_builder_with_validated_json(self):
        with self.app.app_context(), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(
                200,
                {"latex": "\\documentclass{article}\\begin{document}x\\end{document}"},
            ),
        ) as render_post:
            latex = resume_services.render_resume(VALID)
        self.assertTrue(latex.startswith("\\documentclass"))
        self.assertEqual(render_post.call_args.args[0], "http://builder.test/render")
        self.assertEqual(render_post.call_args.kwargs["json"], VALID)

        pdf = b"%PDF-1.4\nbuilt"
        with self.app.app_context(), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(
                200,
                content=pdf,
                headers={"content-type": "application/pdf"},
            ),
        ) as build_post:
            result = resume_services.build_resume_pdf(VALID)
        self.assertEqual(result, pdf)
        self.assertEqual(build_post.call_args.args[0], "http://builder.test/build")
        self.assertEqual(build_post.call_args.kwargs["json"], VALID)

    def test_unreachable_and_timed_out_services_name_the_service(self):
        cases = (
            (
                httpx.ConnectError("refused"),
                lambda: resume_services.parse_resume_source("text", "text"),
                503,
                "The resume parser is not reachable. "
                "Start the resume parser service, then try again.",
            ),
            (
                httpx.ReadTimeout("slow"),
                lambda: resume_services.parse_resume_source("text", "text"),
                504,
                "The resume parser timed out. Try again.",
            ),
            (
                httpx.ConnectError("refused"),
                lambda: resume_services.render_resume(VALID),
                503,
                "The resume builder is not reachable. "
                "Start the resume builder service, then try again.",
            ),
            (
                httpx.ReadTimeout("slow"),
                lambda: resume_services.build_resume_pdf(VALID),
                504,
                "The resume builder timed out. Try again.",
            ),
        )
        for error, operation, code, description in cases:
            with self.subTest(description=description), patch.object(
                resume_services.httpx, "post", side_effect=error
            ):
                with self.assertRaises(APIError) as caught:
                    operation()
                self.assertEqual(caught.exception.code, code)
                self.assertEqual(caught.exception.description, description)

    def test_builder_errors_and_invalid_pdf_are_rejected(self):
        with self.app.app_context(), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(422, {"error": "LaTeX produced no PDF."}),
        ):
            with self.assertRaises(APIError) as caught:
                resume_services.build_resume_pdf(VALID)
        self.assertEqual(caught.exception.code, 422)
        self.assertEqual(caught.exception.description, "LaTeX produced no PDF.")
        with self.app.app_context(), patch.object(
            resume_services,
            "_post",
            return_value=FakeResponse(
                200,
                content=b"not a pdf",
                headers={"content-type": "application/pdf"},
            ),
        ):
            with self.assertRaises(APIError) as caught:
                resume_services.build_resume_pdf(VALID)
        self.assertEqual(caught.exception.code, 502)


class ResumeControllerTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.config.update(
            {
                "RESUME_PARSER_URL": "http://parser.test",
                "RESUME_BUILDER_URL": "http://builder.test",
            }
        )
        self.client = self.app.test_client()

    def request(self, path, **kwargs):
        method = kwargs.pop("method", "POST")
        return self.app.test_request_context(path, method=method, **kwargs)

    def test_build_parses_source_once_then_tailors_and_builds_without_saving_new_resume(self):
        stored = {"id": "base-id", "document": VALID}
        tailored = copy.deepcopy(VALID)
        tailored["sections"][2]["bullets"] = ["Built reliable Python APIs."]
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "instruction": "Focus on APIs.",
                "name": "My resume",
                "text": "\\documentclass{article} resume",
                "format": "tex",
            },
        ), patch.object(resume_controller, "parse_resume_source", return_value=VALID) as parse, patch.object(
            resume_controller.resumes, "save_document", return_value=stored
        ) as save, patch.object(
            resume_controller, "tailor_sections", return_value=tailored
        ) as tailor, patch.object(
            resume_controller, "render_resume", return_value="\\documentclass{article} built"
        ) as render, patch.object(
            resume_controller, "build_resume_pdf", return_value=b"%PDF-1.4\nbuilt"
        ) as build:
            g.user_id = "owner"
            g.access_token = "token"
            response = resume_controller.build()
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["resume"], tailored)
        self.assertEqual(payload["latex"], "\\documentclass{article} built")
        self.assertEqual(base64.b64decode(payload["pdf_base64"]), b"%PDF-1.4\nbuilt")
        self.assertEqual(payload["base_resume_id"], "base-id")
        parse.assert_called_once_with("\\documentclass{article} resume", "tex")
        save.assert_called_once_with(
            "owner",
            name="My resume",
            document=VALID,
            document_version_id=None,
        )
        tailor.assert_called_once()
        self.assertEqual(tailor.call_args.args[1], JOB)
        self.assertEqual(tailor.call_args.args[2], VALID)
        self.assertEqual(tailor.call_args.args[3], "Focus on APIs.")
        render.assert_called_once_with(tailored)
        build.assert_called_once_with(tailored)

    def test_build_reuses_stored_json_for_the_open_resume_version_and_skips_the_parser(self):
        stored = {"id": "base-id", "document": VALID}
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "name": "My resume",
                "document_version_id": "11111111-1111-1111-1111-111111111111",
                "text": "stale source sent by an old client",
                "format": "tex",
            },
        ), patch.object(
            resume_controller.documents,
            "get_version",
            return_value={
                "id": "11111111-1111-1111-1111-111111111111",
                "kind": "resume",
                "document": {"latexSource": "stale source sent by an old client"},
            },
        ) as version, patch.object(
            resume_controller.resumes,
            "get_document_for_version",
            return_value=stored,
        ) as linked, patch.object(
            resume_controller,
            "parse_resume_source",
            side_effect=AssertionError("parser should not be called"),
        ), patch.object(
            resume_controller.resumes,
            "save_document",
            side_effect=AssertionError("stored JSON should be reused"),
        ), patch.object(
            resume_controller, "tailor_sections", return_value=VALID
        ) as tailor, patch.object(
            resume_controller, "render_resume", return_value="\\documentclass{article} built"
        ), patch.object(
            resume_controller, "build_resume_pdf", return_value=b"%PDF-1.4\nbuilt"
        ):
            g.user_id = "owner"
            g.access_token = "token"
            response = resume_controller.build()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["base_resume_id"], "base-id")
        version.assert_called_once()
        linked.assert_called_once_with(
            "owner", "11111111-1111-1111-1111-111111111111"
        )
        self.assertEqual(tailor.call_args.args[2], VALID)

    def test_build_rejects_stale_linked_json_when_the_source_text_changed(self):
        stored = {"id": "base-id", "document": VALID}
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "name": "My resume",
                "document_version_id": "11111111-1111-1111-1111-111111111111",
                "text": "new edited LaTeX source",
                "format": "tex",
            },
        ), patch.object(
            resume_controller.documents,
            "get_version",
            return_value={
                "id": "11111111-1111-1111-1111-111111111111",
                "kind": "resume",
                "document": {"latexSource": "old saved LaTeX source"},
            },
        ), patch.object(
            resume_controller.resumes,
            "get_document_for_version",
            return_value=stored,
        ), patch.object(
            resume_controller,
            "parse_resume_source",
            side_effect=AssertionError("parser should not be called"),
        ), patch.object(
            resume_controller,
            "tailor_sections",
            side_effect=AssertionError("AI should not be called"),
        ):
            g.user_id = "owner"
            g.access_token = "token"
            with self.assertRaises(APIError) as caught:
                resume_controller.build()
        self.assertEqual(caught.exception.code, 409)
        self.assertIn("resume text changed", caught.exception.description)

    def test_build_uses_an_explicit_stored_resume_id(self):
        stored = {"id": "stored-id", "document": VALID}
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "name": "My resume",
                "resume_id": "22222222-2222-2222-2222-222222222222",
            },
        ), patch.object(
            resume_controller.resumes, "get_document", return_value=stored
        ) as load, patch.object(
            resume_controller,
            "parse_resume_source",
            side_effect=AssertionError("parser should not be called"),
        ), patch.object(
            resume_controller, "tailor_sections", return_value=VALID
        ), patch.object(
            resume_controller, "render_resume", return_value="\\documentclass{article} built"
        ), patch.object(
            resume_controller, "build_resume_pdf", return_value=b"%PDF-1.4\nbuilt"
        ):
            g.user_id = "owner"
            g.access_token = "token"
            response = resume_controller.build()
        self.assertEqual(response.status_code, 200)
        load.assert_called_once_with("owner", "22222222-2222-2222-2222-222222222222")
        self.assertEqual(response.get_json()["base_resume_id"], "stored-id")

    def test_build_requires_one_valid_resume_source(self):
        context = self.request(
            "/api/resumes/build",
            method="POST",
            json={"job": JOB, "name": "My resume"},
        )
        with context, patch.object(
            resume_controller.resumes, "get_document_for_version", return_value=None
        ):
            g.user_id = "owner"
            g.access_token = "token"
            with self.assertRaises(APIError) as caught:
                resume_controller.build()
        self.assertEqual(caught.exception.code, 400)
        self.assertIn("Supply the current resume", caught.exception.description)

        context = self.request(
            "/api/resumes/build",
            method="POST",
            json={"job": JOB, "text": "resume", "file_id": "abc"},
        )
        with context:
            g.user_id = "owner"
            g.access_token = "token"
            with patch.object(
                resume_controller, "uploaded_file", side_effect=AssertionError("must not read")
            ):
                with self.assertRaises(APIError) as caught:
                    resume_controller.build()
        self.assertEqual(caught.exception.code, 400)
        self.assertEqual(caught.exception.description, "Choose one resume source.")

    def test_build_requires_an_owned_document_version(self):
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "document_version_id": "11111111-1111-1111-1111-111111111111",
                "text": "resume",
            },
        ), patch.object(
            resume_controller.documents, "get_version", return_value=None
        ):
            g.user_id = "owner"
            g.access_token = "token"
            with self.assertRaises(APIError) as caught:
                resume_controller.build()
        self.assertEqual(caught.exception.code, 404)

    def test_build_reads_an_owned_pdf_file_through_the_text_extractor(self):
        stored = {"id": "base-id", "document": VALID}
        with self.request(
            "/api/resumes/build",
            method="POST",
            json={
                "job": JOB,
                "name": "Uploaded resume",
                "file_id": "a" * 32 + "_resume.pdf",
            },
        ), patch.object(
            resume_controller,
            "uploaded_file",
            return_value=(b"%PDF-1.4", "pdf"),
        ) as upload, patch.object(
            resume_controller,
            "extract_text",
            return_value="Extracted resume text.",
        ) as extract, patch.object(
            resume_controller, "parse_resume_source", return_value=VALID
        ) as parse, patch.object(
            resume_controller.resumes, "save_document", return_value=stored
        ) as save, patch.object(
            resume_controller, "tailor_sections", return_value=VALID
        ), patch.object(
            resume_controller, "render_resume", return_value="\\documentclass{article} built"
        ), patch.object(
            resume_controller, "build_resume_pdf", return_value=b"%PDF-1.4\nbuilt"
        ):
            g.user_id = "owner"
            g.access_token = "token"
            response = resume_controller.build()
        self.assertEqual(response.status_code, 200)
        upload.assert_called_once_with("a" * 32 + "_resume.pdf")
        extract.assert_called_once_with(b"%PDF-1.4", "pdf")
        parse.assert_called_once_with("Extracted resume text.", "text")
        self.assertEqual(save.call_args.kwargs["name"], "Uploaded resume")


class SaveResumeDocumentTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)

    def save(self, payload):
        with self.app.test_request_context(
            "/api/resumes", method="POST", json=payload
        ):
            g.user_id = "owner"
            g.access_token = "token"
            return resume_controller.save()

    def test_save_stores_sections_linked_to_the_confirmed_document_version_and_pdf(self):
        file_id = "a" * 32 + "_tailored.pdf"
        path = f"owner/{file_id}"
        pdf = b"%PDF-1.4\nsaved"
        with patch.object(
            resume_controller.documents,
            "get_version",
            return_value={"id": "33333333-3333-3333-3333-333333333333", "kind": "resume", "pdf_file_id": path},
        ) as version, patch.object(
            resume_controller.resumes, "get_document", return_value={"id": "base-id"}
        ) as parent, patch.object(
            resume_controller.files, "read_file", return_value=pdf
        ) as read, patch.object(
            resume_controller.resumes,
            "save_document",
            return_value={"id": "new-id", "name": "Tailored resume"},
        ) as save:
            response, status = self.save(
                {
                    "name": "Tailored resume",
                    "document": VALID,
                    "parent_id": "22222222-2222-2222-2222-222222222222",
                    "document_version_id": "33333333-3333-3333-3333-333333333333",
                    "pdf_file_id": file_id,
                }
            )
        self.assertEqual(status, 201)
        self.assertEqual(response.get_json(), {"id": "new-id", "name": "Tailored resume"})
        version.assert_called_once()
        parent.assert_called_once_with("owner", "22222222-2222-2222-2222-222222222222")
        read.assert_called_once_with(path, "token")
        self.assertEqual(
            save.call_args.kwargs,
            {
                "name": "Tailored resume",
                "document": VALID,
                "parent_id": "22222222-2222-2222-2222-222222222222",
                "document_version_id": "33333333-3333-3333-3333-333333333333",
                "pdf_path": path,
                "pdf_sha256": hashlib.sha256(pdf).hexdigest(),
            },
        )
        self.assertEqual(save.call_args.args, ("owner",))

    def test_save_rejects_invalid_sections_before_writing_any_row(self):
        with patch.object(
            resume_controller.resumes,
            "save_document",
            side_effect=AssertionError("must not save"),
        ):
            with self.assertRaises(APIError) as caught:
                self.save(
                    {
                        "name": "Broken",
                        "document": {"sections": []},
                    }
                )
        self.assertEqual(caught.exception.code, 400)
        self.assertIn("Invalid resume sections", caught.exception.description)

    def test_save_rejects_a_pdf_that_does_not_match_the_document_version(self):
        file_id = "a" * 32 + "_other.pdf"
        with patch.object(
            resume_controller.documents,
            "get_version",
            return_value={
                "id": "33333333-3333-3333-3333-333333333333",
                "kind": "resume",
                "pdf_file_id": "owner/" + "b" * 32 + "_tailored.pdf",
            },
        ), patch.object(
            resume_controller.resumes,
            "save_document",
            side_effect=AssertionError("must not save"),
        ):
            with self.assertRaises(APIError) as caught:
                self.save(
                    {
                        "name": "Tailored",
                        "document": VALID,
                        "document_version_id": "33333333-3333-3333-3333-333333333333",
                        "pdf_file_id": file_id,
                    }
                )
        self.assertEqual(caught.exception.code, 400)
        self.assertIn("must match", caught.exception.description)

    def test_save_requires_an_owned_parent_and_document_version(self):
        with patch.object(
            resume_controller.resumes, "get_document", return_value=None
        ):
            with self.assertRaises(APIError) as caught:
                self.save(
                    {
                        "name": "Tailored",
                        "document": VALID,
                        "parent_id": "22222222-2222-2222-2222-222222222222",
                    }
                )
        self.assertEqual(caught.exception.code, 400)
        with patch.object(
            resume_controller.documents, "get_version", return_value=None
        ):
            with self.assertRaises(APIError) as caught:
                self.save(
                    {
                        "name": "Tailored",
                        "document": VALID,
                        "document_version_id": "33333333-3333-3333-3333-333333333333",
                    }
                )
        self.assertEqual(caught.exception.code, 404)


class ResumeStoreTests(unittest.TestCase):
    def test_save_inserts_the_resume_then_its_ordered_section_rows(self):
        calls = []

        def fake_request(method, path, **kwargs):
            calls.append((method, path, kwargs))
            if method == "POST" and path == resume_store.RESUMES:
                return [{"id": "resume-id", "name": "My resume"}]
            if method == "GET" and path == resume_store.SECTIONS:
                return [
                    {
                        "position": index,
                        "section": row["section"],
                        **{key: row[key] for key in resume_store.TEXT_FIELDS if key != "section"},
                        "bullets": row["bullets"],
                        "links": row["links"],
                    }
                    for index, row in enumerate(VALID["sections"])
                ]
            return None

        with patch.object(resume_store, "private_request", side_effect=fake_request):
            saved = resume_store.save_document(
                "owner",
                name="My resume",
                document=VALID,
                parent_id="parent-id",
                document_version_id="version-id",
                pdf_path="owner/resume.pdf",
                pdf_sha256="abc",
            )
        self.assertEqual(saved["id"], "resume-id")
        self.assertEqual(saved["document"], VALID)
        self.assertEqual(calls[0][0:2], ("POST", resume_store.RESUMES))
        self.assertEqual(
            calls[0][2]["json"],
            {
                "user_id": "owner",
                "name": "My resume",
                "parent_id": "parent-id",
                "document_version_id": "version-id",
                "pdf_path": "owner/resume.pdf",
                "pdf_sha256": "abc",
            },
        )
        section_rows = calls[1][2]["json"]
        self.assertEqual(len(section_rows), len(VALID["sections"]))
        self.assertEqual(section_rows[0]["position"], 0)
        self.assertEqual(section_rows[0]["resume_id"], "resume-id")
        self.assertEqual(section_rows[1]["position"], 1)
        self.assertEqual(section_rows[1]["section"], "skills")

    def test_save_removes_the_resume_when_section_insertion_fails(self):
        calls = []

        def fake_request(method, path, **kwargs):
            calls.append((method, path, kwargs))
            if method == "POST" and path == resume_store.RESUMES:
                return [{"id": "resume-id", "name": "My resume"}]
            if method == "POST" and path == resume_store.SECTIONS:
                raise RuntimeError("sections failed")
            return None

        with patch.object(resume_store, "private_request", side_effect=fake_request):
            with self.assertRaises(RuntimeError):
                resume_store.save_document("owner", name="My resume", document=VALID)
        self.assertEqual(
            calls[-1],
            (
                "DELETE",
                resume_store.RESUMES,
                {"params": {"user_id": "eq.owner", "id": "eq.resume-id"}},
            ),
        )

    def test_get_document_returns_sections_in_position_order(self):
        with patch.object(
            resume_store,
            "private_request",
            side_effect=[
                [{"id": "resume-id", "name": "My resume", "parent_id": None, "document_version_id": None, "pdf_path": None}],
                [
                    {"position": 1, "section": "skills", **{key: VALID["sections"][1][key] for key in resume_store.TEXT_FIELDS if key != "section"}, "bullets": [], "links": []},
                    {"position": 0, "section": "education", **{key: VALID["sections"][0][key] for key in resume_store.TEXT_FIELDS if key != "section"}, "bullets": [], "links": []},
                ],
            ],
        ) as request:
            stored = resume_store.get_document("owner", "resume-id")
        self.assertEqual(stored["document"]["sections"][0]["section"], "education")
        self.assertEqual(stored["document"]["sections"][1]["section"], "skills")
        self.assertEqual(
            request.call_args_list[0].kwargs["params"]["user_id"], "eq.owner"
        )


if __name__ == "__main__":
    unittest.main()
