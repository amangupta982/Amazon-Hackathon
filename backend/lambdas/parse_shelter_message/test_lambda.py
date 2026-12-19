"""Unit tests for the Amazon Bedrock shelter message parser Lambda."""

import json
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

from backend.lambdas.parse_shelter_message.handler import (
    TOOL_NAME,
    lambda_handler,
    parse_shelter_message,
)
from backend.lambdas.parse_shelter_message.schema import validate_extracted_payload

TEST_MESSAGES_PATH = Path(__file__).parent / "test_messages.json"


def _make_converse_response(payload: dict) -> dict:
    return {
        "output": {
            "message": {
                "role": "assistant",
                "content": [
                    {
                        "toolUse": {
                            "toolUseId": "tool-1",
                            "name": TOOL_NAME,
                            "input": payload,
                        }
                    }
                ],
            }
        }
    }


class TestParseShelterMessageLambda(unittest.TestCase):
    def setUp(self) -> None:
        with TEST_MESSAGES_PATH.open("r", encoding="utf-8") as f:
            self.test_cases = json.load(f)

    def test_ten_english_and_hinglish_messages(self) -> None:
        self.assertEqual(len(self.test_cases), 10)

        for case in self.test_cases:
            with self.subTest(id=case["id"], language=case["language"]):
                mock_client = MagicMock()
                mock_client.converse.return_value = _make_converse_response(
                    case["mockBedrockOutput"]
                )

                with patch(
                    "backend.lambdas.parse_shelter_message.handler._get_bedrock_client",
                    return_value=mock_client,
                ):
                    res = lambda_handler(
                        {"body": json.dumps({"message": case["message"]})}
                    )

                self.assertEqual(res["statusCode"], 200)
                body = json.loads(res["body"])
                self.assertEqual(body["fallbackToManualForm"], case["expectedFallback"])

                # Verify forced JSON toolChoice was sent to Bedrock
                call_kwargs = mock_client.converse.call_args.kwargs
                self.assertEqual(
                    call_kwargs["toolConfig"]["toolChoice"],
                    {"tool": {"name": TOOL_NAME}},
                )

                if case["expectedFallback"]:
                    self.assertEqual(body["status"], "fallback_manual_form")
                    self.assertIn("manualForm", body)
                    self.assertEqual(len(body["manualForm"]["fields"]), 5)
                else:
                    self.assertEqual(body["status"], "parsed")
                    self.assertEqual(
                        set(body["data"].keys()),
                        {"item", "qty", "urgency", "location", "deadline"},
                    )

    def test_schema_validation_failure_triggers_manual_fallback(self) -> None:
        invalid_payload = {
            "item": "heater",  # not in [blanket, jacket]
            "qty": -5,
            "urgency": "critical",
            "location": "Kashmere Gate",
            "deadline": None,
            "confidence": 0.95,
        }
        is_valid, errors = validate_extracted_payload(invalid_payload)
        self.assertFalse(is_valid)
        self.assertGreaterEqual(len(errors), 2)

        mock_client = MagicMock()
        mock_client.converse.return_value = _make_converse_response(invalid_payload)
        result = parse_shelter_message(
            "Send -5 heaters to Kashmere Gate", bedrock_client=mock_client
        )
        self.assertTrue(result["fallbackToManualForm"])
        self.assertEqual(result["status"], "fallback_manual_form")
        self.assertIn("Schema validation failed", result["reason"])

    def test_empty_message_returns_400(self) -> None:
        res = lambda_handler({"body": json.dumps({"message": "   "})})
        self.assertEqual(res["statusCode"], 400)


if __name__ == "__main__":
    unittest.main()
