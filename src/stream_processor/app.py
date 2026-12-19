"""DynamoDB Stream processor for ShelterRequest updates and cancellations."""

from __future__ import annotations

import json
import math
import os
from datetime import datetime, timezone
from typing import Any

try:
    import boto3
    from botocore.exceptions import ClientError
except ImportError:  # Allows local unit testing without boto3 installed
    boto3 = None  # type: ignore

    class ClientError(Exception):  # type: ignore
        def __init__(self, error_response: dict[str, Any], operation_name: str = "") -> None:
            self.response = error_response
            super().__init__(str(error_response))


URGENCY_RANK: dict[str, int] = {
    "critical": 4,
    "high": 3,
    "medium": 2,
    "low": 1,
}

_DEFAULT_DDB: Any = None
_DEFAULT_SNS: Any = None


def _get_ddb() -> Any:
    global _DEFAULT_DDB
    if _DEFAULT_DDB is None:
        if boto3 is None:
            raise RuntimeError("boto3 is required when no DynamoDB client is injected")
        _DEFAULT_DDB = boto3.client("dynamodb")
    return _DEFAULT_DDB


def _get_sns() -> Any:
    global _DEFAULT_SNS
    if _DEFAULT_SNS is None:
        if boto3 is None:
            raise RuntimeError("boto3 is required when no SNS client is injected")
        _DEFAULT_SNS = boto3.client("sns")
    return _DEFAULT_SNS


def _unmarshal_value(av: dict[str, Any]) -> Any:
    if "S" in av:
        return av["S"]
    if "N" in av:
        num = av["N"]
        return float(num) if "." in num else int(num)
    if "BOOL" in av:
        return av["BOOL"]
    if "NULL" in av:
        return None
    if "M" in av:
        return {k: _unmarshal_value(v) for k, v in av["M"].items()}
    if "L" in av:
        return [_unmarshal_value(v) for v in av["L"]]
    return None


def _unmarshal_item(raw: dict[str, Any] | None) -> dict[str, Any]:
    if not raw:
        return {}
    return {k: _unmarshal_value(v) for k, v in raw.items()}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in kilometers between two coordinates."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _acquire_idempotency_lock(ddb: Any, table_name: str, event_id: str, now: str) -> bool:
    """Return True if this stream eventID has not been processed yet."""
    try:
        ddb.put_item(
            TableName=table_name,
            Item={
                "PK": {"S": f"IDEMPOTENCY#STREAM#{event_id}"},
                "SK": {"S": "METADATA"},
                "entityType": {"S": "StreamIdempotency"},
                "eventId": {"S": event_id},
                "processedAt": {"S": now},
            },
            ConditionExpression="attribute_not_exists(PK)",
        )
        return True
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            return False
        raise


def _find_linked_active_claims(ddb: Any, table_name: str, request_id: str) -> list[dict[str, Any]]:
    claims: list[dict[str, Any]] = []
    scan_kwargs: dict[str, Any] = {
        "TableName": table_name,
        "FilterExpression": "entityType = :et AND requestId = :rid AND #status = :active",
        "ExpressionAttributeNames": {"#status": "status"},
        "ExpressionAttributeValues": {
            ":et": {"S": "Claim"},
            ":rid": {"S": request_id},
            ":active": {"S": "active"},
        },
    }
    while True:
        resp = ddb.scan(**scan_kwargs)
        for item in resp.get("Items", []):
            claims.append(_unmarshal_item(item))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        scan_kwargs["ExclusiveStartKey"] = last_key
    return claims


def _mark_claim_needs_review(
    ddb: Any,
    table_name: str,
    claim: dict[str, Any],
    reason: str,
    now: str,
) -> bool:
    try:
        ddb.update_item(
            TableName=table_name,
            Key={
                "PK": {"S": claim["PK"]},
                "SK": {"S": claim["SK"]},
            },
            UpdateExpression=(
                "SET #status = :needs_review, reviewReason = :reason, "
                "updatedAt = :now, GSI1SK = :gsi1sk"
            ),
            ConditionExpression="#status = :active",
            ExpressionAttributeNames={"#status": "status"},
            ExpressionAttributeValues={
                ":needs_review": {"S": "needs_review"},
                ":active": {"S": "active"},
                ":reason": {"S": reason},
                ":now": {"S": now},
                ":gsi1sk": {"S": f"CLAIM#needs_review#{claim.get('claimedAt', now)}#{claim['claimId']}"},
            },
        )
        return True
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            return False
        raise


def _get_item(ddb: Any, table_name: str, pk: str, sk: str) -> dict[str, Any]:
    resp = ddb.get_item(TableName=table_name, Key={"PK": {"S": pk}, "SK": {"S": sk}})
    return _unmarshal_item(resp.get("Item"))


def _resolve_volunteer_stop(ddb: Any, table_name: str, claim: dict[str, Any]) -> tuple[float, float] | None:
    if claim.get("currentLat") is not None and claim.get("currentLng") is not None:
        return float(claim["currentLat"]), float(claim["currentLng"])
    bundle = _get_item(ddb, table_name, f"BUNDLE#{claim['bundleId']}", "METADATA")
    cp_id = bundle.get("collectionPointId")
    if not cp_id:
        return None
    cp = _get_item(ddb, table_name, f"CP#{cp_id}", "METADATA")
    if cp.get("lat") is not None and cp.get("lng") is not None:
        return float(cp["lat"]), float(cp["lng"])
    return None


def _pick_best_alternative_shelter(
    ddb: Any,
    table_name: str,
    excluded_request_id: str,
    excluded_shelter_id: str,
    volunteer_coords: tuple[float, float] | None,
) -> dict[str, Any] | None:
    resp = ddb.query(
        TableName=table_name,
        IndexName="GSI1",
        KeyConditionExpression="GSI1PK = :open_pk",
        ExpressionAttributeValues={":open_pk": {"S": "REQ_STATUS#open"}},
    )

    candidates: list[tuple[int, float, dict[str, Any]]] = []
    shelter_cache: dict[str, dict[str, Any]] = {}

    for raw in resp.get("Items", []):
        req = _unmarshal_item(raw)
        if req.get("requestId") == excluded_request_id or req.get("shelterId") == excluded_shelter_id:
            continue

        sid = req["shelterId"]
        if sid not in shelter_cache:
            shelter_cache[sid] = _get_item(ddb, table_name, f"SHELTER#{sid}", "METADATA")
        shelter = shelter_cache[sid]

        dist_km = 0.0
        if volunteer_coords and shelter.get("lat") is not None and shelter.get("lng") is not None:
            dist_km = round(
                haversine_km(
                    volunteer_coords[0],
                    volunteer_coords[1],
                    float(shelter["lat"]),
                    float(shelter["lng"]),
                ),
                2,
            )

        urgency = str(req.get("urgency", "low"))
        rank = URGENCY_RANK.get(urgency, 0)
        candidates.append(
            (
                -rank,
                dist_km,
                {
                    "shelterId": sid,
                    "shelterName": shelter.get("name", sid),
                    "locality": shelter.get("locality"),
                    "requestId": req["requestId"],
                    "item": req.get("item"),
                    "qty": req.get("qty"),
                    "urgency": urgency,
                    "distanceKm": dist_km,
                },
            )
        )

    if not candidates:
        return None
    candidates.sort(key=lambda entry: (entry[0], entry[1]))
    return candidates[0][2]


def _is_relevant_change(event_name: str, old_item: dict[str, Any], new_item: dict[str, Any]) -> str | None:
    """Return 'cancelled' or 'updated' if the ShelterRequest change requires review."""
    if event_name == "REMOVE":
        return "cancelled"
    if event_name != "MODIFY":
        return None
    if new_item.get("status") == "cancelled" and old_item.get("status") != "cancelled":
        return "cancelled"
    watched = ("status", "urgency", "qty", "item")
    if any(new_item.get(k) != old_item.get(k) for k in watched):
        return "updated"
    return None


def lambda_handler(
    event: dict[str, Any],
    context: Any = None,
    *,
    ddb_client: Any = None,
    sns_client: Any = None,
) -> dict[str, Any]:
    """Process DynamoDB Stream events for ShelterRequest updates/cancellations."""
    ddb = ddb_client or _get_ddb()
    sns = sns_client or _get_sns()
    table_name = os.environ.get("TABLE_NAME", "BlanketRunTable")
    topic_arn = os.environ.get("SNS_TOPIC_ARN", "")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    processed = 0
    skipped_duplicates = 0
    notifications_sent = 0
    claims_flagged = 0

    for record in event.get("Records", []):
        event_name = record.get("eventName", "")
        ddb_data = record.get("dynamodb", {})
        new_item = _unmarshal_item(ddb_data.get("NewImage"))
        old_item = _unmarshal_item(ddb_data.get("OldImage"))
        target = new_item or old_item

        sk = str(target.get("SK", ""))
        if target.get("entityType") != "ShelterRequest" and not sk.startswith("REQ#"):
            continue

        change_type = _is_relevant_change(event_name, old_item, new_item)
        if not change_type:
            continue

        event_id = record.get("eventID") or f"{target.get('requestId', sk)}-{ddb_data.get('SequenceNumber', '')}"
        if not _acquire_idempotency_lock(ddb, table_name, event_id, now):
            skipped_duplicates += 1
            continue

        request_id = target["requestId"]
        shelter_id = target["shelterId"]
        linked_claims = _find_linked_active_claims(ddb, table_name, request_id)
        reason = f"ShelterRequest {request_id} was {change_type}"

        affected_claims: list[dict[str, Any]] = []
        for claim in linked_claims:
            if not _mark_claim_needs_review(ddb, table_name, claim, reason, now):
                continue
            claims_flagged += 1
            coords = _resolve_volunteer_stop(ddb, table_name, claim)
            best_alt = _pick_best_alternative_shelter(
                ddb,
                table_name,
                excluded_request_id=request_id,
                excluded_shelter_id=shelter_id,
                volunteer_coords=coords,
            )
            affected_claims.append(
                {
                    "claimId": claim["claimId"],
                    "volunteerId": claim["volunteerId"],
                    "bundleId": claim["bundleId"],
                    "newStatus": "needs_review",
                    "alternativeShelter": best_alt,
                }
            )

        if topic_arn and affected_claims:
            payload = {
                "event": "SHELTER_REQUEST_CHANGED",
                "changeType": change_type,
                "requestId": request_id,
                "shelterId": shelter_id,
                "affectedClaims": affected_claims,
                "timestamp": now,
            }
            sns.publish(
                TopicArn=topic_arn,
                Subject=f"Blanket Run: Request {request_id} {change_type}",
                Message=json.dumps(payload),
                MessageAttributes={
                    "changeType": {"DataType": "String", "StringValue": change_type},
                    "requestId": {"DataType": "String", "StringValue": request_id},
                },
            )
            notifications_sent += 1

        processed += 1

    return {
        "processed": processed,
        "skippedDuplicates": skipped_duplicates,
        "claimsFlagged": claims_flagged,
        "notificationsSent": notifications_sent,
    }
