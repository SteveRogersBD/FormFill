import io
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SERVICE = Path(__file__).resolve().parents[1]
if str(SERVICE) not in sys.path:
    sys.path.insert(0, str(SERVICE))

from app import create_app
from resume_parser import llm
from resume_parser.errors import ParserError
from resume_parser.schema import SCHEMA
from resume_parser.settings import Settings


def make_settings(**overrides):
    values = {
        "host": "127.0.0.1",
        "port": 8091,
        "timeout": 30.0,
        "parser_model": "",
        "openai_api_key": "test-key",
        "openai_model": "gpt-6-luna",
        "ollama_base_url": "http://127.0.0.1:11434",
        "ollama_model": "qwen3.5:4b",
        "ollama_num_ctx": 65536,
    }
    values.update(overrides)
    return Settings(**values)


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
        }
    ]
}


class ModelChoiceTests(unittest.TestCase):
    def test_defaults_to_local_and_accepts_explicit_openai(self):
        settings = make_settings()
        self.assertEqual(
            llm.choose_model(settings), ("ollama", "qwen3.5:4b")
        )
        self.assertEqual(
            llm.choose_model(settings, "openai:gpt-6-luna"),
            ("openai", "gpt-6-luna"),
        )

    def test_rejects_bad_names_and_missing_keys(self):
        settings = make_settings()
        for wanted in ("gpt-6-luna", "gemini:gpt-6-luna", "openai:bad name"):
            with self.subTest(wanted=wanted), self.assertRaises(ParserError) as caught:
                llm.choose_model(settings, wanted)
            self.assertEqual(caught.exception.status, 400)
        with self.assertRaises(ParserError) as caught:
            llm.choose_model(
                make_settings(openai_api_key=""), "openai:gpt-6-luna"
            )
        self.assertEqual(caught.exception.status, 503)


class ModelCallTests(unittest.TestCase):
    def test_openai_parse_sends_shared_schema_and_normalizes_rows(self):
        captured = {}

        class FakeResponses:
            def create(self, **kwargs):
                captured.update(kwargs)
                return SimpleNamespace(
                    status="completed", output_text=json.dumps(VALID)
                )

        class FakeOpenAI:
            def __init__(self, **kwargs):
                captured["client"] = kwargs
                self.responses = FakeResponses()

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        with patch.object(llm, "OpenAI", FakeOpenAI):
            result = llm.openai_parse(
                make_settings(), "gpt-6-luna", "resume text", "tex"
            )
        self.assertEqual(result["sections"][0]["subtitle"], "Truman State University")
        self.assertEqual(captured["model"], "gpt-6-luna")
        self.assertEqual(captured["instructions"], llm.RULES)
        self.assertEqual(captured["text"]["format"]["schema"], SCHEMA)
        self.assertTrue(captured["text"]["format"]["strict"])
        self.assertIn("resume text", captured["input"])

    def test_openai_incomplete_reply_is_rejected(self):
        class FakeOpenAI:
            def __init__(self, **_kwargs):
                self.responses = SimpleNamespace(
                    create=lambda **_kwargs: SimpleNamespace(
                        status="incomplete", output_text=""
                    )
                )

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        with patch.object(llm, "OpenAI", FakeOpenAI):
            with self.assertRaises(ParserError) as caught:
                llm.openai_parse(make_settings(), "gpt-6-luna", "text", "text")
        self.assertEqual(caught.exception.status, 422)

    def test_ollama_parse_uses_shared_schema_format(self):
        captured = {}

        class FakeResponse:
            status_code = 200

            def json(self):
                return {
                    "message": {"content": json.dumps(VALID)},
                    "done": True,
                    "done_reason": "stop",
                }

        def fake_post(url, **kwargs):
            captured["url"] = url
            captured.update(kwargs)
            return FakeResponse()

        with patch.object(llm.httpx, "post", side_effect=fake_post):
            result = llm.ollama_parse(
                make_settings(), "qwen3.5:4b", "resume text", "text"
            )
        self.assertEqual(result["sections"][0]["title"], "B.S. Computer Science")
        self.assertEqual(captured["json"]["format"], SCHEMA)
        self.assertEqual(captured["json"]["messages"][0]["role"], "system")
        self.assertTrue(captured["json"]["stream"] is False)

    def test_parse_model_json_rejects_bad_output(self):
        with self.assertRaises(ParserError) as caught:
            llm.parse_model_json("not json")
        self.assertEqual(caught.exception.status, 502)
        with self.assertRaises(ParserError) as caught:
            llm.parse_model_json(json.dumps({"sections": []}))
        self.assertEqual(caught.exception.status, 422)

    def test_parse_resume_dispatches_to_selected_provider(self):
        settings = make_settings()
        with patch.object(llm, "openai_parse", return_value=VALID) as openai_call:
            result = llm.parse_resume(
                "text", "tex", "openai:gpt-6-luna", settings=settings
            )
        self.assertEqual(result, VALID)
        self.assertEqual(
            openai_call.call_args.args, (settings, "gpt-6-luna", "text", "tex")
        )


class ParserAppTests(unittest.TestCase):
    def setUp(self):
        self.client = create_app().test_client()

    def test_health(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["service"], "resume-parser")

    def test_parse_json_text_passes_model_header(self):
        with patch("app.parse_resume", return_value=VALID) as parse:
            response = self.client.post(
                "/parse",
                json={"text": "  resume text  "},
                headers={"X-ApplyAI-Model": "openai:gpt-6-luna"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, VALID)
        parse.assert_called_once_with("resume text", "text", "openai:gpt-6-luna")

    def test_parse_tex_upload_detects_tex_format(self):
        source = b"\\documentclass{article}\n\\section*{Education}\nTruman\n"
        with patch("app.parse_resume", return_value=VALID) as parse:
            response = self.client.post(
                "/parse",
                data={"file": (io.BytesIO(source), "resume.tex")},
                content_type="multipart/form-data",
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(parse.call_args.args[1], "tex")
        self.assertIn("Truman", parse.call_args.args[0])

    def test_parse_rejects_missing_text_and_unknown_fields(self):
        cases = [
            {},
            {"text": "resume", "extra": "no"},
            {"text": "resume", "format": "pdf"},
        ]
        for payload in cases:
            with self.subTest(payload=payload):
                response = self.client.post("/parse", json=payload)
                self.assertEqual(response.status_code, 400)
                self.assertIn("error", response.json)

    def test_parser_error_is_returned_as_json(self):
        with patch("app.parse_resume", side_effect=ParserError(503, "Model down.")):
            response = self.client.post("/parse", json={"text": "resume"})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json, {"error": "Model down."})


if __name__ == "__main__":
    unittest.main()
