"""
AWS Lambda handler that calls Amazon Bedrock to parse free-text English and
Hinglish shelter messages into validated JSON:
  {item, qty, urgency, location, deadline}

Forces structured JSON output via Bedrock Converse `toolChoice`, validates
against SHELTER_REQUEST_JSON_SCHEMA, and falls back to a manual form when
confidence is below CONFIDENCE_THRESHOLD or validation fails.
"""

from __future__ import annotations

import json
import os
from typing import Any, Dict, Optional

from .schema import (
    SHELTER_REQUEST_JSON_SCHEMA,
    build_manual_form_fallback,
    validate_extracted_payload,
)

DEFAULT_MODEL_ID = os.environ.get(
    "BEDROCK_MODEL_ID", "anthropic.claude-3-5-haiku-20241022-v1:0"
)
DEFAULT_REGION = os.environ.get("AWS_REGION", "ap-south-1")
CONFIDENCE_THRESHOLD = float(os.environ.get("CONFIDENCE_THRESHOLD", "0.70"))

TOOL_NAME = "extract_shelter_request"

SYSTEM_PROMPT = (
    "You are a Delhi NCR winter-relief logistics parser for Blanket Run. "
    "Shelter managers send short free-text messages in English or Hinglish "
    "(e.g., 'kambal' = blanket, 'jacket/garam kapde' = jacket, 'aaj raat' = tonight, "
    "'turant/bahut zaroori' = critical). "
    "Extract {item, qty, urgency, location, deadline, confidence} and ALWAYS call "
    f"the `{TOOL_NAME}` tool with strict JSON. "
    "If the message is ambiguous, missing item or quantity, or unclear about location, "
    "set `confidence` below 0.65 so the UI falls back to a manual confirmation form."
)


def _get_bedrock_client():
    import boto3

    return boto3.client("bedrock-runtime", region_name=DEFAULT_REGION)


def _extract_message_from_event(event: Dict[str, Any]) -> str:
    if "message" in event and isinstance(event["message"], str):
        return event["message"].strip()

    body = event.get("body")
    if isinstance(body, str):
        try:
            parsed = json.loads(body)
            if isinstance(parsed, dict) and isinstance(parsed.get("message"), str):
                return parsed["message"].strip()
        except json.JSONDecodeError:
            return body.strip()
    elif isinstance(body, dict) and isinstance(body.get("message"), str):
        return body["message"].strip()

    return ""


def _parse_bedrock_converse_response(response: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    content_blocks = (
        response.get("output", {}).get("message", {}).get("content", [])
    )
    for block in content_blocks:
        if "toolUse" in block:
            tool_use = block["toolUse"]
            if tool_use.get("name") == TOOL_NAME and isinstance(
                tool_use.get("input"), dict
            ):
                return tool_use["input"]
        if "text" in block and isinstance(block["text"], str):
            text = block["text"].strip()
            try:
                parsed = json.loads(text)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                continue
    return None


def _http_response(status_code: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
        },
        "body": json.dumps(payload),
    }


def parse_shelter_message(
    message: str,
    bedrock_client: Any = None,
    confidence_threshold: float = CONFIDENCE_THRESHOLD,
) -> Dict[str, Any]:
    """Calls Amazon Bedrock to extract & validate a shelter request, with manual-form fallback."""
    client = bedrock_client or _get_bedrock_client()

    try:
        response = client.converse(
            modelId=DEFAULT_MODEL_ID,
            system=[{"text": SYSTEM_PROMPT}],
            messages=[
                {
                    "role": "user",
                    "content": [{"text": f"Shelter message:\n{message}"}],
                }
            ],
            inferenceConfig={"temperature": 0.0, "maxTokens": 400},
            toolConfig={
                "tools": [
                    {
                        "toolSpec": {
                            "name": TOOL_NAME,
                            "description": (
                                "Submit structured winter-relief shelter request JSON."
                            ),
                            "inputSchema": {"json": SHELTER_REQUEST_JSON_SCHEMA},
                        }
                    }
                ],
                "toolChoice": {"tool": {"name": TOOL_NAME}},
            },
        )
    except Exception as exc:  # noqa: BLE001
        return build_manual_form_fallback(
            draft=None,
            confidence=0.0,
            reason=f"Bedrock invocation failed: {exc}",
            raw_message=message,
        )

    extracted = _parse_bedrock_converse_response(response)
    if extracted is None:
        return build_manual_form_fallback(
            draft=None,
            confidence=0.0,
            reason="Bedrock did not return valid structured JSON.",
            raw_message=message,
        )

    is_valid, errors = validate_extracted_payload(extracted)
    confidence = float(extracted.get("confidence", 0.0)) if isinstance(
        extracted.get("confidence"), (int, float)
    ) else 0.0

    if not is_valid:
        return build_manual_form_fallback(
            draft=extracted,
            confidence=confidence,
            reason="Schema validation failed: " + "; ".join(errors),
            raw_message=message,
        )

    if confidence < confidence_threshold:
        return build_manual_form_fallback(
            draft=extracted,
            confidence=confidence,
            reason=(
                f"Confidence {confidence:.2f} is below threshold "
                f"{confidence_threshold:.2f}."
            ),
            raw_message=message,
        )

    return {
        "status": "parsed",
        "fallbackToManualForm": False,
        "confidence": round(confidence, 3),
        "data": {
            "item": extracted["item"],
            "qty": extracted["qty"],
            "urgency": extracted["urgency"],
            "location": extracted["location"].strip(),
            "deadline": extracted["deadline"],
        },
    }


def lambda_handler(event: Dict[str, Any], context: Any = None) -> Dict[str, Any]:
    """AWS Lambda entrypoint for API Gateway or direct invocation."""
    _ = context
    message = _extract_message_from_event(event)
    if not message:
        return _http_response(
            400,
            {
                "code": "BAD_REQUEST",
                "message": "Field 'message' is required and must be non-empty.",
            },
        )

    result = parse_shelter_message(message)
    return _http_response(200, result)
