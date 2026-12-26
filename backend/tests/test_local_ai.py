import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import httpx
from flask import Flask
from pydantic import BaseModel

from applyai_api import ai_models, config
from applyai_api.db import workflows
from applyai_api.errors import APIError
from applyai_api.graphs import application, model
from applyai_api.graphs.output import JobReply


def settings(**overrides):
    values = {
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "qwen3.5:4b",
        "OLLAMA_NUM_CTX": 65536,
        "OLLAMA_TIMEOUT": 600,
        "OPENAI_MODEL": "gpt-6-luna",
        "OPENAI_API_KEY": "test-key",
        "OPENAI_DAILY_REQUEST_LIMIT": 0,
        "OPENAI_DAILY_TOKEN_LIMIT": 0,
        "OPENROUTER_BASE_URL": "https://openrouter.ai/api/v1",
        "OPENROUTER_API_KEY": "",
        "OPENROUTER_MODEL": "z-ai/glm-5.3:free",
        "OPENROUTER_REASONING_EFFORT": "low",
        "OPENROUTER_TIMEOUT": 300,
    }
    values.update(overrides)
    return values


class ModelCatalogTests(unittest.TestCase):
    def test_lists_local_and_openai_models_with_local_default(self):
        choices = ai_models.configured_models(settings())
        self.assertEqual(
            [choice.id for choice in choices],
            ["ollama:qwen3.5:4b", "openai:gpt-6-luna"],
        )
        self.assertEqual(choices[0].label, "qwen3.5:4b (local, Ollama)")
        self.assertEqual(ai_models.default_model_id(settings()), "ollama:qwen3.5:4b")
        self.assertEqual(
            [choice.id for choice in ai_models.configured_models(settings(OPENAI_API_KEY=""))],
            ["ollama:qwen3.5:4b"],
        )
        self.assertEqual(
            ai_models.resolve_model(settings(), "openai:gpt-6-luna").provider, "openai"
        )
        with self.assertRaises(APIError) as caught:
            ai_models.resolve_model(settings(), "ollama:missing")
        self.assertEqual(caught.exception.code, 400)

    def test_lists_openrouter_model_only_when_key_is_set(self):
        with_key = settings(OPENROUTER_API_KEY="router-key")
        choices = ai_models.configured_models(with_key)
        self.assertEqual(
            [choice.id for choice in choices],
            [
                "ollama:qwen3.5:4b",
                "openai:gpt-6-luna",
                "openrouter:z-ai/glm-5.3:free",
            ],
        )
        self.assertEqual(choices[2].label, "z-ai/glm-5.3:free (OpenRouter)")
        self.assertEqual(
            ai_models.resolve_model(
                with_key, "openrouter:z-ai/glm-5.3:free"
            ).provider,
            "openrouter",
        )
        self.assertEqual(
            [choice.id for choice in ai_models.configured_models(settings())],
            ["ollama:qwen3.5:4b", "openai:gpt-6-luna"],
        )


class Draft(BaseModel):
    title: str


class OllamaProviderTests(unittest.TestCase):
    def test_payload_uses_64k_context_without_thinking(self):
        choice = ai_models.resolve_model(settings(), "ollama:qwen3.5:4b")
        payload = model.ollama_payload(
            settings(),
            choice,
            [
                {"role": "developer", "content": "rules"},
                {"role": "user", "content": "facts"},
            ],
            Draft,
        )
        self.assertEqual(payload["model"], "qwen3.5:4b")
        self.assertIs(payload["think"], False)
        self.assertIs(payload["stream"], False)
        self.assertEqual(
            payload["options"],
            {"num_ctx": 65536, "num_predict": model.MAX_OUTPUT_TOKENS},
        )
        self.assertEqual(payload["messages"][0], {"role": "system", "content": "rules"})
        self.assertEqual(payload["format"], Draft.model_json_schema())

    def test_run_ollama_returns_structured_draft_and_reports_truncation(self):
        choice = ai_models.resolve_model(settings(), "ollama:qwen3.5:4b")
        body = {
            "message": {"content": '{"title": "Ready"}'},
            "done": True,
            "done_reason": "stop",
        }
        with patch.object(model.httpx, "post", return_value=FakeResponse(200, body)) as post:
            draft, complete = model.run_ollama(
                settings(),
                choice,
                [{"role": "developer", "content": "rules"}],
                Draft,
            )
        self.assertEqual(draft, Draft(title="Ready"))
        self.assertTrue(complete)
        self.assertEqual(post.call_args.args[0], "http://127.0.0.1:11434/api/chat")
        self.assertEqual(post.call_args.kwargs["timeout"], 600)
        with patch.object(
            model.httpx,
            "post",
            return_value=FakeResponse(
                200,
                {"message": {"content": "plain text"}, "done": True, "done_reason": "stop"},
            ),
        ):
            text, complete = model.run_ollama(
                settings(), choice, [{"role": "user", "content": "hi"}], None
            )
        self.assertEqual(text, "plain text")
        self.assertTrue(complete)
        with patch.object(
            model.httpx,
            "post",
            return_value=FakeResponse(
                200,
                {"message": {"content": "cut off"}, "done": True, "done_reason": "length"},
            ),
        ):
            _, complete = model.run_ollama(
                settings(), choice, [{"role": "user", "content": "hi"}], None
            )
        self.assertFalse(complete)

    def test_run_ollama_maps_timeouts_connection_errors_and_bad_results(self):
        choice = ai_models.resolve_model(settings(), "ollama:qwen3.5:4b")
        for error, status in [
            (httpx.ReadTimeout("slow"), 504),
            (httpx.ConnectError("down"), 503),
        ]:
            with self.subTest(error=type(error).__name__), patch.object(
                model.httpx, "post", side_effect=error
            ):
                with self.assertRaises(APIError) as caught:
                    model.run_ollama(settings(), choice, [], None)
                self.assertEqual(caught.exception.code, status)
        cases = [
            (FakeResponse(404, {"error": "not found"}), None, 503),
            (FakeResponse(500, {"error": "failed"}), None, 502),
            (FakeResponse(200, json_error=True), None, 502),
            (FakeResponse(200, {"message": {"content": "not json"}}), Draft, 502),
            (FakeResponse(200, {"message": {"content": "{}"}}), Draft, 502),
        ]
        for response, output, status in cases:
            with self.subTest(status=status), patch.object(
                model.httpx, "post", return_value=response
            ):
                with self.assertRaises(APIError) as caught:
                    model.run_ollama(settings(), choice, [], output)
                self.assertEqual(caught.exception.code, status)


class FakeResponse:
    def __init__(self, status_code=200, data=None, json_error=False):
        self.status_code = status_code
        self._data = data
        self._json_error = json_error

    def json(self):
        if self._json_error:
            raise ValueError("not JSON")
        return self._data


class PromptCacheTests(unittest.TestCase):
    def test_prepare_cache_marks_stable_prompt_for_gpt_6_luna(self):
        messages = [
            {"role": "developer", "content": "rules"},
            {"role": "user", "content": "facts"},
            {"role": "user", "content": "turn"},
        ]
        options = model.prepare_cache("gpt-6-luna", messages)
        self.assertEqual(options, {"prompt_cache_options": {"mode": "explicit"}})
        self.assertEqual(
            messages[1]["content"],
            [
                {
                    "type": "input_text",
                    "text": "facts",
                    "prompt_cache_breakpoint": {"mode": "explicit"},
                }
            ],
        )
        self.assertEqual(
            model.prepare_cache("other-model", [{"role": "user", "content": "x"}]),
            {},
        )


class OpenRouterProviderTests(unittest.TestCase):
    def test_payload_uses_schema_and_low_reasoning(self):
        config = settings(OPENROUTER_API_KEY="router-key")
        choice = ai_models.resolve_model(config, "openrouter:z-ai/glm-5.3:free")
        payload = model.openrouter_payload(
            config,
            choice,
            [
                {"role": "developer", "content": "rules"},
                {"role": "user", "content": "facts"},
            ],
            Draft,
        )
        self.assertEqual(payload["model"], "z-ai/glm-5.3:free")
        self.assertIs(payload["stream"], False)
        self.assertEqual(payload["max_tokens"], model.MAX_OUTPUT_TOKENS)
        self.assertEqual(payload["reasoning"], {"effort": "low"})
        self.assertEqual(payload["messages"][0], {"role": "system", "content": "rules"})
        self.assertEqual(
            payload["response_format"],
            {
                "type": "json_schema",
                "json_schema": {
                    "name": "Draft",
                    "strict": True,
                    "schema": Draft.model_json_schema(),
                },
            },
        )
        plain = model.openrouter_payload(
            config, choice, [{"role": "user", "content": "hi"}], None
        )
        self.assertNotIn("response_format", plain)
        no_effort = model.openrouter_payload(
            settings(OPENROUTER_API_KEY="router-key", OPENROUTER_REASONING_EFFORT=""),
            choice,
            [],
            None,
        )
        self.assertNotIn("reasoning", no_effort)

    def test_run_openrouter_returns_draft_and_reports_truncation(self):
        config = settings(OPENROUTER_API_KEY="router-key")
        choice = ai_models.resolve_model(config, "openrouter:z-ai/glm-5.3:free")
        body = {
            "choices": [
                {
                    "message": {"content": '{"title": "Ready"}'},
                    "finish_reason": "stop",
                }
            ]
        }
        with patch.object(
            model.httpx, "post", return_value=FakeResponse(200, body)
        ) as post:
            draft, complete = model.run_openrouter(
                config,
                choice,
                [{"role": "developer", "content": "rules"}],
                Draft,
            )
        self.assertEqual(draft, Draft(title="Ready"))
        self.assertTrue(complete)
        self.assertEqual(
            post.call_args.args[0], "https://openrouter.ai/api/v1/chat/completions"
        )
        self.assertEqual(
            post.call_args.kwargs["headers"]["Authorization"], "Bearer router-key"
        )
        self.assertEqual(post.call_args.kwargs["timeout"], 300)
        with patch.object(
            model.httpx,
            "post",
            return_value=FakeResponse(
                200,
                {
                    "choices": [
                        {
                            "message": {"content": "plain text"},
                            "finish_reason": "stop",
                        }
                    ]
                },
            ),
        ):
            text, complete = model.run_openrouter(
                config, choice, [{"role": "user", "content": "hi"}], None
            )
        self.assertEqual(text, "plain text")
        self.assertTrue(complete)
        for reason in ("length", "error", "content_filter"):
            with self.subTest(finish_reason=reason), patch.object(
                model.httpx,
                "post",
                return_value=FakeResponse(
                    200,
                    {
                        "choices": [
                            {
                                "message": {"content": "cut off"},
                                "finish_reason": reason,
                            }
                        ]
                    },
                ),
            ):
                _, complete = model.run_openrouter(
                    config, choice, [{"role": "user", "content": "hi"}], None
                )
            self.assertFalse(complete)

    def test_run_openrouter_maps_errors_and_bad_results(self):
        config = settings(OPENROUTER_API_KEY="router-key")
        choice = ai_models.resolve_model(config, "openrouter:z-ai/glm-5.3:free")
        for error, status in [
            (httpx.ReadTimeout("slow"), 504),
            (httpx.ConnectError("down"), 503),
        ]:
            with self.subTest(error=type(error).__name__), patch.object(
                model.httpx, "post", side_effect=error
            ):
                with self.assertRaises(APIError) as caught:
                    model.run_openrouter(config, choice, [], None)
                self.assertEqual(caught.exception.code, status)
        cases = [
            (FakeResponse(401, {"error": "bad key"}), None, 502),
            (FakeResponse(402, {"error": "credits"}), None, 429),
            (FakeResponse(429, {"error": "rate limit"}), None, 429),
            (FakeResponse(500, {"error": "failed"}), None, 502),
            (FakeResponse(200, json_error=True), None, 502),
            (FakeResponse(200, {"choices": []}), None, 502),
            (FakeResponse(200, {"choices": [{"message": {"content": None}}]}), None, 502),
            (FakeResponse(200, {"choices": [{"message": {"content": "not json"}}]}), Draft, 502),
            (FakeResponse(200, {"choices": [{"message": {"content": "{}"}}]}), Draft, 502),
        ]
        for response, output, status in cases:
            with self.subTest(status=status), patch.object(
                model.httpx, "post", return_value=response
            ):
                with self.assertRaises(APIError) as caught:
                    model.run_openrouter(config, choice, [], output)
                self.assertEqual(caught.exception.code, status)

    def test_run_openrouter_surfaces_data_policy_and_provider_errors(self):
        config = settings(OPENROUTER_API_KEY="router-key")
        choice = ai_models.resolve_model(config, "openrouter:z-ai/glm-5.3:free")
        policy = FakeResponse(
            404,
            {
                "error": {
                    "message": "No endpoints found matching your data policy "
                    "(Free model training). Configure: https://openrouter.ai/settings/privacy"
                }
            },
        )
        with patch.object(model.httpx, "post", return_value=policy):
            with self.assertRaises(APIError) as caught:
                model.run_openrouter(config, choice, [], None)
        self.assertEqual(caught.exception.code, 502)
        self.assertIn("openrouter.ai/settings/privacy", caught.exception.description)
        self.assertIn("free data-policy options", caught.exception.description)
        invalid = FakeResponse(400, {"error": {"message": "Invalid schema"}})
        with patch.object(model.httpx, "post", return_value=invalid):
            with self.assertRaises(APIError) as caught:
                model.run_openrouter(config, choice, [], Draft)
        self.assertEqual(caught.exception.code, 502)
        self.assertEqual(caught.exception.description, "OpenRouter: Invalid schema")
        limited = FakeResponse(
            429,
            {
                "error": {
                    "message": "Provider returned error",
                    "metadata": {
                        "raw": "z-ai/glm-5.3:free is temporarily rate-limited upstream."
                    },
                }
            },
        )
        with patch.object(model.httpx, "post", return_value=limited):
            with self.assertRaises(APIError) as caught:
                model.run_openrouter(config, choice, [], None)
        self.assertEqual(caught.exception.code, 429)
        self.assertEqual(
            caught.exception.description,
            "OpenRouter: z-ai/glm-5.3:free is temporarily rate-limited upstream.",
        )


class GenerateRoutingTests(unittest.TestCase):
    def test_generate_routes_provider_and_skips_local_usage(self):
        app = Flask(__name__)
        app.config.update(settings())
        reserved, recorded, calls = [], [], []

        def fake_ollama(config, choice, messages, output):
            calls.append(choice.id)
            return "local result", True

        def fake_openai(config, choice, messages, output):
            calls.append(choice.id)
            return "cloud result", model.Usage(30, 10), True

        with patch.object(
            model.workflows, "reserve_usage", side_effect=lambda *args: reserved.append(args)
        ), patch.object(
            model.workflows, "record_usage", side_effect=lambda *args: recorded.append(args)
        ), patch.object(
            model, "run_ollama", side_effect=fake_ollama
        ), patch.object(
            model, "run_openai", side_effect=fake_openai
        ):
            with app.test_request_context(
                headers={ai_models.MODEL_HEADER: "ollama:qwen3.5:4b"}
            ):
                result = model.generate(
                    model.ModelRun("owner", "local-1", "resume"),
                    "rules",
                    {"facts": {}},
                    {"instruction": "go"},
                    None,
                )
            self.assertEqual(result, "local result")
            self.assertEqual(reserved, [])
            self.assertEqual(recorded, [])
            with app.test_request_context(
                headers={ai_models.MODEL_HEADER: "openai:gpt-6-luna"}
            ):
                result = model.generate(
                    model.ModelRun("owner", "cloud-1", "resume"),
                    "rules",
                    {"facts": {}},
                    {"instruction": "go"},
                    None,
                )
            self.assertEqual(result, "cloud result")
            self.assertEqual(len(reserved), 1)
            self.assertEqual(reserved[0][:3], ("owner", "cloud-1", "resume"))
            self.assertEqual(
                recorded[0],
                (
                    "owner",
                    "cloud-1",
                    {
                        "input_tokens": 30,
                        "output_tokens": 10,
                        "cached_tokens": 0,
                        "cache_write_tokens": 0,
                    },
                ),
            )
            with app.test_request_context():
                result = model.generate(
                    model.ModelRun("owner", "default-1", "resume"),
                    "rules",
                    {"facts": {}},
                    {"instruction": "go"},
                    None,
                )
            self.assertEqual(result, "local result")
            with app.test_request_context(
                headers={ai_models.MODEL_HEADER: "ollama:missing"}
            ):
                with self.assertRaises(APIError) as caught:
                    model.generate(
                        model.ModelRun("owner", "bad-1", "resume"),
                        "rules",
                        {"facts": {}},
                        {"instruction": "go"},
                        None,
                    )
            self.assertEqual(caught.exception.code, 400)
        self.assertEqual(
            calls,
            ["ollama:qwen3.5:4b", "openai:gpt-6-luna", "ollama:qwen3.5:4b"],
        )

    def test_generate_routes_openrouter_and_skips_usage(self):
        app = Flask(__name__)
        app.config.update(settings(OPENROUTER_API_KEY="router-key"))
        reserved, recorded, calls = [], [], []

        def fake_openrouter(config, choice, messages, output):
            calls.append(choice.id)
            return "router result", True

        with patch.object(
            model.workflows,
            "reserve_usage",
            side_effect=lambda *args: reserved.append(args),
        ), patch.object(
            model.workflows,
            "record_usage",
            side_effect=lambda *args: recorded.append(args),
        ), patch.object(model, "run_openrouter", side_effect=fake_openrouter):
            with app.test_request_context(
                headers={ai_models.MODEL_HEADER: "openrouter:z-ai/glm-5.3:free"}
            ):
                result = model.generate(
                    model.ModelRun("owner", "router-1", "resume"),
                    "rules",
                    {"facts": {}},
                    {"instruction": "go"},
                    None,
                )
        self.assertEqual(result, "router result")
        self.assertEqual(calls, ["openrouter:z-ai/glm-5.3:free"])
        self.assertEqual(reserved, [])
        self.assertEqual(recorded, [])


class ApplicationChatTests(unittest.TestCase):
    def test_chat_asks_for_short_plain_text_reply(self):
        context = {
            "job": {"company": "Twitch", "role": "Intern", "description": ""},
            "facts": {"fullName": "Aniruddha Biswas Atanu"},
            "rules": "application rules",
        }
        state = {
            "run": model.ModelRun("owner", "chat-1", "application"),
            "context": context,
            "turn": {"instruction": "Hi", "prior_messages": []},
            "current": None,
        }
        with patch.object(
            application,
            "generate",
            return_value=JobReply(text="Hello Aniruddha.", fact_ids=["fullName"]),
        ) as generate:
            result = application.chat(state)
        self.assertIn(
            "Keep the reply short: at most 100 words, in plain text.",
            generate.call_args.args[1],
        )
        self.assertEqual(
            generate.call_args.args[2],
            {"job": context["job"], "facts": context["facts"]},
        )
        self.assertEqual(
            result["result"]["reply"],
            {"text": "Hello Aniruddha.", "fact_ids": ["fullName"]},
        )


class DailyLimitConfigTests(unittest.TestCase):
    def test_missing_or_empty_env_means_no_limit(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(config.daily_limit("OPENAI_DAILY_REQUEST_LIMIT"), 0)
        with patch.dict("os.environ", {"OPENAI_DAILY_REQUEST_LIMIT": "   "}):
            self.assertEqual(config.daily_limit("OPENAI_DAILY_REQUEST_LIMIT"), 0)

    def test_zero_and_negative_values_mean_no_limit(self):
        for raw in ("0", "-5"):
            with self.subTest(raw=raw), patch.dict(
                "os.environ", {"OPENAI_DAILY_REQUEST_LIMIT": raw}
            ):
                self.assertEqual(
                    config.daily_limit("OPENAI_DAILY_REQUEST_LIMIT"), 0
                )

    def test_positive_values_are_kept(self):
        with patch.dict(
            "os.environ",
            {
                "OPENAI_DAILY_REQUEST_LIMIT": " 30 ",
                "OPENAI_DAILY_TOKEN_LIMIT": "600000",
            },
        ):
            self.assertEqual(config.daily_limit("OPENAI_DAILY_REQUEST_LIMIT"), 30)
            self.assertEqual(
                config.daily_limit("OPENAI_DAILY_TOKEN_LIMIT"), 600000
            )

    def test_configure_defaults_to_no_daily_limit(self):
        app = Flask(__name__)
        with patch.dict("os.environ", {}, clear=True), patch.object(
            config, "load_dotenv"
        ):
            config.configure(app)
        self.assertEqual(app.config["OPENAI_DAILY_REQUEST_LIMIT"], 0)
        self.assertEqual(app.config["OPENAI_DAILY_TOKEN_LIMIT"], 0)


class UsageLimitTests(unittest.TestCase):
    def reserve(self, **overrides):
        app = Flask(__name__)
        app.config.update(settings(**overrides))
        with patch.object(
            workflows, "private_request", return_value="reserved"
        ) as private:
            with app.app_context():
                workflows.reserve_usage("owner", "run-1", "resume", 1234)
        return private.call_args.kwargs["json"]

    def test_zero_limits_disable_the_app_daily_cap(self):
        payload = self.reserve()
        self.assertEqual(payload["request_limit"], workflows.NO_LIMIT)
        self.assertEqual(payload["token_limit"], workflows.NO_LIMIT)

    def test_positive_limits_are_sent_to_the_usage_function(self):
        payload = self.reserve(
            OPENAI_DAILY_REQUEST_LIMIT=12, OPENAI_DAILY_TOKEN_LIMIT=5000
        )
        self.assertEqual(payload["request_limit"], 12)
        self.assertEqual(payload["token_limit"], 5000)

    def test_each_limit_can_be_disabled_on_its_own(self):
        payload = self.reserve(
            OPENAI_DAILY_REQUEST_LIMIT=0, OPENAI_DAILY_TOKEN_LIMIT=250000
        )
        self.assertEqual(payload["request_limit"], workflows.NO_LIMIT)
        self.assertEqual(payload["token_limit"], 250000)

    def test_limited_response_keeps_the_usage_error(self):
        app = Flask(__name__)
        app.config.update(
            settings(OPENAI_DAILY_REQUEST_LIMIT=1, OPENAI_DAILY_TOKEN_LIMIT=100)
        )
        with patch.object(workflows, "private_request", return_value="limited"):
            with app.app_context():
                with self.assertRaises(APIError) as caught:
                    workflows.reserve_usage("owner", "run-1", "resume", 10)
        self.assertEqual(caught.exception.code, 429)
