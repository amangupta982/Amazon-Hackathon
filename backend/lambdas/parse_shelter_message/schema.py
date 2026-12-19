"""JSON Schema definition and strict validator for shelter message extraction."""

from __future__ import annotations

from typing import Any, Dict, List, Tuple

ALLOWED_ITEMS = ("blanket", "jacket")
ALLOWED_URGENCIES = ("low", "medium", "high", "critical")

SHELTER_REQUEST_JSON_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["item", "qty", "urgency", "location", "deadline", "confidence"],
    "properties": {
        "item": {
            "type": "string",
            "enum": list(ALLOWED_ITEMS),
            "description": "Normalized winter relief item type: blanket or jacket.",
        },
        "qty": {
            "type": "integer",
            "minimum": 1,
            "maximum": 5000,
            "description": "Requested item quantity as a positive integer.",
        },
        "urgency": {
            "type": "string",
            "enum": list(ALLOWED_URGENCIES),
            "description": "Urgency level inferred from the shelter message.",
        },
        "location": {
            "type": "string",
            "minLength": 2,
            "maxLength": 200,
            "description": "Night shelter name or Delhi NCR locality.",
        },
        "deadline": {
            "type": ["string", "null"],
            "description": "ISO-8601 timestamp or clear time window (e.g. 'tonight 10 PM'), or null if unspecified.",
        },
        "confidence": {
            "type": "number",
            "minimum": 0.0,
            "maximum": 1.0,
            "description": "Model confidence score between 0.0 and 1.0.",
        },
    },
}


def validate_extracted_payload(payload: Any) -> Tuple[bool, List[str]]:
    """
    Validates a parsed Bedrock JSON payload against SHELTER_REQUEST_JSON_SCHEMA.
    Returns (is_valid, errors).
    """
    errors: List[str] = []
    if not isinstance(payload, dict):
        return False, ["Payload must be a JSON object."]

    required = ("item", "qty", "urgency", "location", "deadline", "confidence")
    for field in required:
        if field not in payload:
            errors.append(f"Missing required field: '{field}'.")

    item = payload.get("item")
    if item not in ALLOWED_ITEMS:
        errors.append(f"Invalid 'item': {item!r}. Expected one of {ALLOWED_ITEMS}.")

    qty = payload.get("qty")
    if isinstance(qty, bool) or not isinstance(qty, int) or qty < 1 or qty > 5000:
        errors.append(f"Invalid 'qty': {qty!r}. Expected integer between 1 and 5000.")

    urgency = payload.get("urgency")
    if urgency not in ALLOWED_URGENCIES:
        errors.append(
            f"Invalid 'urgency': {urgency!r}. Expected one of {ALLOWED_URGENCIES}."
        )

    location = payload.get("location")
    if not isinstance(location, str) or len(location.strip()) < 2 or len(location) > 200:
        errors.append("Invalid 'location': must be a non-empty string (2-200 chars).")

    deadline = payload.get("deadline")
    if deadline is not None and (not isinstance(deadline, str) or not deadline.strip()):
        errors.append("Invalid 'deadline': must be a non-empty string or null.")

    confidence = payload.get("confidence")
    if (
        isinstance(confidence, bool)
        or not isinstance(confidence, (int, float))
        or not (0.0 <= float(confidence) <= 1.0)
    ):
        errors.append("Invalid 'confidence': must be a number between 0.0 and 1.0.")

    return len(errors) == 0, errors


def build_manual_form_fallback(
    draft: Dict[str, Any] | None,
    confidence: float,
    reason: str,
    raw_message: str,
) -> Dict[str, Any]:
    """Builds a structured manual-form fallback response when confidence is low or validation fails."""
    safe_draft = draft if isinstance(draft, dict) else {}
    return {
        "status": "fallback_manual_form",
        "fallbackToManualForm": True,
        "confidence": round(float(confidence), 3),
        "reason": reason,
        "rawMessage": raw_message,
        "draft": {
            "item": safe_draft.get("item") if safe_draft.get("item") in ALLOWED_ITEMS else None,
            "qty": safe_draft.get("qty") if isinstance(safe_draft.get("qty"), int) else None,
            "urgency": (
                safe_draft.get("urgency")
                if safe_draft.get("urgency") in ALLOWED_URGENCIES
                else "medium"
            ),
            "location": safe_draft.get("location") if isinstance(safe_draft.get("location"), str) else "",
            "deadline": safe_draft.get("deadline") if isinstance(safe_draft.get("deadline"), str) else None,
        },
        "manualForm": {
            "title": "Confirm Shelter Request Details",
            "fields": [
                {
                    "name": "item",
                    "type": "select",
                    "options": list(ALLOWED_ITEMS),
                    "required": True,
                    "prefill": safe_draft.get("item") if safe_draft.get("item") in ALLOWED_ITEMS else None,
                },
                {
                    "name": "qty",
                    "type": "integer",
                    "min": 1,
                    "required": True,
                    "prefill": safe_draft.get("qty") if isinstance(safe_draft.get("qty"), int) else None,
                },
                {
                    "name": "urgency",
                    "type": "select",
                    "options": list(ALLOWED_URGENCIES),
                    "required": True,
                    "prefill": (
                        safe_draft.get("urgency")
                        if safe_draft.get("urgency") in ALLOWED_URGENCIES
                        else "medium"
                    ),
                },
                {
                    "name": "location",
                    "type": "string",
                    "required": True,
                    "prefill": safe_draft.get("location") if isinstance(safe_draft.get("location"), str) else "",
                },
                {
                    "name": "deadline",
                    "type": "string",
                    "required": False,
                    "prefill": safe_draft.get("deadline") if isinstance(safe_draft.get("deadline"), str) else "",
                },
            ],
        },
    }
