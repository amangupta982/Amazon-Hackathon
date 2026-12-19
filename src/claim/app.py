"""AWS Lambda handler for POST /claims (Blanket Run)."""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from typing import Any

try:
    import boto3
    from botocore.exceptions import ClientError
except ImportError:  # Allows local testing without boto3 installed
    boto3 = None  # type: ignore

    class ClientError(Exception):  # type: ignore
        def __init__(self, error_response: dict[str, Any], operation_name: str = "") -> None:
            self.response = error_response
            super().__init__(str(error_response))


ALLOWED_ROLES = {"volunteer", "coordinator"}
_DEFAULT_DDB_CLIENT: Any = None


def _get_ddb_client() -> Any:
    global _DEFAULT_DDB_CLIENT
    if _DEFAULT_DDB_CLIENT is None:
        if boto3 is None:
            raise RuntimeError("boto3 is required when no DynamoDB client is injected")
        _DEFAULT_DDB_CLIENT = boto3.client("dynamodb")
    return _DEFAULT_DDB_CLIENT


def _response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body),
    }


def _extract_auth(event: dict[str, Any]) -> tuple[str | None, set[str]]:
    """Extract Cognito sub and groups from HTTP API v2 or REST API v1 events."""
    authorizer = event.get("requestContext", {}).get("authorizer", {})
    claims = authorizer.get("jwt", {}).get("claims") or authorizer.get("claims") or {}

    sub = claims.get("sub")
    raw_groups = claims.get("cognito:groups", [])
    if isinstance(raw_groups, str):
        # HTTP API JWT authorizer may serialize groups as "[volunteer]" or "volunteer,coordinator"
        cleaned = raw_groups.strip("[]")
        groups = {g.strip().strip("\"'") for g in cleaned.replace(",", " ").split() if g.strip()}
    elif isinstance(raw_groups, list):
        groups = {str(g).strip() for g in raw_groups if str(g).strip()}
    else:
        groups = set()
    return sub, groups


def _parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw_body = event.get("body")
    if not raw_body:
        raise ValueError("Request body is required")
    if isinstance(raw_body, str):
        data = json.loads(raw_body)
    elif isinstance(raw_body, dict):
        data = raw_body
    else:
        raise ValueError("Invalid request body format")
    if not isinstance(data, dict):
        raise ValueError("Request body must be a JSON object")
    return data


def _map_transaction_conflict(
    exc: ClientError,
    bundle_id: str,
    volunteer_id: str,
    max_claims: int,
) -> dict[str, Any]:
    """Map DynamoDB TransactionCanceledException reasons to clear 409 responses."""
    reasons = exc.response.get("CancellationReasons", [])
    bundle_reason = reasons[0].get("Code") if len(reasons) > 0 else None
    volunteer_reason = reasons[1].get("Code") if len(reasons) > 1 else None

    if bundle_reason == "ConditionalCheckFailed":
        return _response(
            409,
            {
                "code": "BUNDLE_UNAVAILABLE",
                "message": (
                    f"Bundle '{bundle_id}' is not available "
                    "(already claimed, delivered, or does not exist)."
                ),
            },
        )

    if volunteer_reason == "ConditionalCheckFailed":
        return _response(
            409,
            {
                "code": "CLAIM_LIMIT_EXCEEDED",
                "message": (
                    f"Volunteer '{volunteer_id}' already holds the maximum "
                    f"of {max_claims} active claims."
                ),
            },
        )

    if any(r.get("Code") == "TransactionConflict" for r in reasons):
        return _response(
            409,
            {
                "code": "CONFLICT",
                "message": f"Concurrent claim conflict for bundle '{bundle_id}'; please retry.",
            },
        )

    return _response(
        409,
        {
            "code": "CONFLICT",
            "message": f"Unable to claim bundle '{bundle_id}' due to a transaction conflict.",
        },
    )


def lambda_handler(
    event: dict[str, Any],
    context: Any = None,
    *,
    ddb_client: Any = None,
) -> dict[str, Any]:
    """Handle POST /claims to atomically claim an available bundle."""
    sub, groups = _extract_auth(event)
    if not sub:
        return _response(401, {"code": "UNAUTHORIZED", "message": "Missing Cognito identity (sub)."})

    if not groups.intersection(ALLOWED_ROLES):
        return _response(
            403,
            {
                "code": "FORBIDDEN",
                "message": "Requires Cognito role 'volunteer' or 'coordinator'.",
            },
        )

    try:
        payload = _parse_body(event)
    except (ValueError, json.JSONDecodeError) as exc:
        return _response(400, {"code": "BAD_REQUEST", "message": str(exc)})

    bundle_id = payload.get("bundleId")
    shelter_id = payload.get("shelterId")
    request_id = payload.get("requestId")

    if not isinstance(bundle_id, str) or not bundle_id.strip():
        return _response(400, {"code": "BAD_REQUEST", "message": "Field 'bundleId' is required."})
    if not isinstance(shelter_id, str) or not shelter_id.strip():
        return _response(400, {"code": "BAD_REQUEST", "message": "Field 'shelterId' is required."})

    bundle_id = bundle_id.strip()
    shelter_id = shelter_id.strip()

    # Only coordinators may claim on behalf of another volunteerId.
    if "coordinator" in groups and isinstance(payload.get("volunteerId"), str) and payload["volunteerId"].strip():
        volunteer_id = payload["volunteerId"].strip()
    else:
        volunteer_id = sub

    table_name = os.environ.get("TABLE_NAME", "BlanketRunTable")
    max_claims = int(os.environ.get("MAX_ACTIVE_CLAIMS", "2"))
    claim_id = f"clm-{uuid.uuid4().hex[:12]}"
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    claim_item: dict[str, Any] = {
        "PK": {"S": f"BUNDLE#{bundle_id}"},
        "SK": {"S": f"CLAIM#{claim_id}"},
        "GSI1PK": {"S": f"VOLUNTEER#{volunteer_id}"},
        "GSI1SK": {"S": f"CLAIM#active#{now}#{claim_id}"},
        "GSI2PK": {"S": f"CLAIM#{claim_id}"},
        "GSI2SK": {"S": "METADATA"},
        "entityType": {"S": "Claim"},
        "claimId": {"S": claim_id},
        "bundleId": {"S": bundle_id},
        "volunteerId": {"S": volunteer_id},
        "shelterId": {"S": shelter_id},
        "requestId": {"S": request_id.strip()} if isinstance(request_id, str) and request_id.strip() else {"NULL": True},
        "status": {"S": "active"},
        "claimedAt": {"S": now},
        "releasedAt": {"NULL": True},
        "completedAt": {"NULL": True},
    }

    transact_items = [
        {
            "Update": {
                "TableName": table_name,
                "Key": {
                    "PK": {"S": f"BUNDLE#{bundle_id}"},
                    "SK": {"S": "METADATA"},
                },
                "UpdateExpression": (
                    "SET #status = :claimed, activeClaimId = :claimId, "
                    "updatedAt = :now, GSI1PK = :gsi1pk, GSI2SK = :gsi2sk"
                ),
                "ConditionExpression": "attribute_exists(PK) AND #status = :available",
                "ExpressionAttributeNames": {"#status": "status"},
                "ExpressionAttributeValues": {
                    ":claimed": {"S": "claimed"},
                    ":available": {"S": "available"},
                    ":claimId": {"S": claim_id},
                    ":now": {"S": now},
                    ":gsi1pk": {"S": "BUNDLE_STATUS#claimed"},
                    ":gsi2sk": {"S": f"BUNDLE#claimed#{bundle_id}"},
                },
            }
        },
        {
            "Update": {
                "TableName": table_name,
                "Key": {
                    "PK": {"S": f"VOLUNTEER#{volunteer_id}"},
                    "SK": {"S": "METADATA"},
                },
                "UpdateExpression": (
                    "SET entityType = if_not_exists(entityType, :et), "
                    "volunteerId = if_not_exists(volunteerId, :vid), "
                    "updatedAt = :now ADD activeClaimCount :one"
                ),
                "ConditionExpression": (
                    "attribute_not_exists(activeClaimCount) OR activeClaimCount < :maxClaims"
                ),
                "ExpressionAttributeValues": {
                    ":et": {"S": "Volunteer"},
                    ":vid": {"S": volunteer_id},
                    ":now": {"S": now},
                    ":one": {"N": "1"},
                    ":maxClaims": {"N": str(max_claims)},
                },
            }
        },
        {
            "Put": {
                "TableName": table_name,
                "Item": claim_item,
                "ConditionExpression": "attribute_not_exists(PK)",
            }
        },
    ]

    client = ddb_client or _get_ddb_client()
    try:
        client.transact_write_items(TransactItems=transact_items)
    except ClientError as exc:
        error_code = exc.response.get("Error", {}).get("Code")
        if error_code == "TransactionCanceledException":
            return _map_transaction_conflict(exc, bundle_id, volunteer_id, max_claims)
        return _response(500, {"code": "INTERNAL_ERROR", "message": "Failed to persist claim."})

    return _response(
        201,
        {
            "claimId": claim_id,
            "bundleId": bundle_id,
            "volunteerId": volunteer_id,
            "shelterId": shelter_id,
            "requestId": request_id.strip() if isinstance(request_id, str) and request_id.strip() else None,
            "status": "active",
            "claimedAt": now,
            "releasedAt": None,
            "completedAt": None,
        },
    )
