import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import httpx
from flask import Flask
from pydantic import BaseModel

from applyai_api import ai_models
from applyai_api.errors import APIError
from applyai_api.graphs import model


def settings(**overrides):
    values = {
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "qwen3.5:9b",
        "OLLAMA_NUM_CTX": 65536,
        "OLLAMA_TIMEOUT": 600,
        "OPENAI_MODEL": "gpt-6.2-sol",
        "OPENAI_API_KEY": "test-key",
        "OPENAI_DAILY_REQUEST_LIMIT": 30,
        "OPENAI_DAILY_TOKEN_LIMIT": 600000,
    }
    values.update(overrides)
    return values


class ModelCatalogTests(unittest.TestCase):
    def test_lists_local_and_openai_models_with_local_default(self):
        choices = ai_models.configured_models(settings())
        self.assertEqual(
            [choice.id for choice in choices],
            ["ollama:qwen3.5:9b", "openai:gpt-6.2-sol"],
        )
        self.assertEqual(choices[0].label, "qwen3.5:9b (local, Ollama)")
        self.assertEqual(ai_models.default_model_id(settings()), "ollama:qwen3.5:9b")
        self.assertEqual(
            [choice.id for choice in ai_models.configured_models(settings(OPENAI_API_KEY=""))],
            ["ollama:qwen3.5:9b"],
        )
        self.assertEqual(
            ai_models.resolve_model(settings(), "openai:gpt-6.2-sol").provider, "openai"
        )
        with self.assertRaises(APIError) as caught:
            ai_models.resolve_model(settings(), "ollama:missing")
        self.assertEqual(caught.exception.code, 400)
