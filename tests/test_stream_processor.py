"""Unit tests for ShelterRequest DynamoDB Stream processor Lambda."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

from src.stream_processor.app import ClientError, lambda_handler

SEED_PATH = Path(__file__).resolve().parent.parent / "data" / "seed-data.json"


def _marshal(value: Any) -> dict[str, Any]:
    if value is None:
        return {"NULL": True}
    if isinstance(value, bool):
        return {"BOOL": value}
    if isinstance(value, (int, float)):
        return {"N": str(value)}
    if isinstance(value, str):
        return {"S": value}
    if isinstance(value, list):
        return {"L": [_marshal(v) for v in value]}
    if isinstance(value, dict):
        return {"M": {k: _marshal(v) for k, v in value.items()}}
    raise TypeError(f"Unsupported type: {type(value)}")


def _marshal_item(item: dict[str, Any]) -> dict[str, Any]:
    return {k: _marshal(v) for k, v in item.items()}


class FakeStreamDynamoDB:
    """Minimal in-memory DynamoDB supporting get/put/update/scan/query for stream tests."""

    def __init__(self, seed_data: dict[str, Any]) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}
        for cp in seed_data["collectionPoints"]:
            cid = cp["collectionPointId"]
            self.items[(f"CP#{cid}", "METADATA")] = _marshal_item(
                {"PK": f"CP#{cid}", "SK": "METADATA", "entityType": "CollectionPoint", **cp}
            )
        for sh in seed_data["shelters"]:
            sid = sh["shelterId"]
            self.items[(f"SHELTER#{sid}", "METADATA")] = _marshal_item(
                {"PK": f"SHELTER#{sid}", "SK": "METADATA", "entityType": "Shelter", **sh}
            )
        for b in seed_data["bundles"]:
            bid = b["bundleId"]
            self.items[(f"BUNDLE#{bid}", "METADATA")] = _marshal_item(
                {"PK": f"BUNDLE#{bid}", "SK": "METADATA", "entityType": "Bundle", **b}
            )
        for r in seed_data["shelterRequests"]:
            sid, rid = r["shelterId"], r["requestId"]
            self.items[(f"SHELTER#{sid}", f"REQ#{rid}")] = _marshal_item(
                {
                    "PK": f"SHELTER#{sid}",
                    "SK": f"REQ#{rid}",
                    "GSI1PK": f"REQ_STATUS#{r['status']}",
                    "entityType": "ShelterRequest",
                    **r,
                }
            )
        for c in seed_data["claims"]:
            bid, cid = c["bundleId"], c["claimId"]
            self.items[(f"BUNDLE#{bid}", f"CLAIM#{cid}")] = _marshal_item(
                {
                    "PK": f"BUNDLE#{bid}",
                    "SK": f"CLAIM#{cid}",
                    "entityType": "Claim",
                    **c,
                }
            )

    def put_item(self, TableName: str, Item: dict[str, Any], ConditionExpression: str = "") -> dict[str, Any]:
        key = (Item["PK"]["S"], Item["SK"]["S"])
        if ConditionExpression == "attribute_not_exists(PK)" and key in self.items:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "PutItem")
        self.items[key] = copy.deepcopy(Item)
        return {}

    def get_item(self, TableName: str, Key: dict[str, Any]) -> dict[str, Any]:
        key = (Key["PK"]["S"], Key["SK"]["S"])
        item = self.items.get(key)
        return {"Item": copy.deepcopy(item)} if item else {}

    def update_item(
        self,
        TableName: str,
        Key: dict[str, Any],
        UpdateExpression: str,
        ConditionExpression: str = "",
        ExpressionAttributeNames: dict[str, str] | None = None,
        ExpressionAttributeValues: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        key = (Key["PK"]["S"], Key["SK"]["S"])
        item = self.items.get(key)
        vals = ExpressionAttributeValues or {}
        if ConditionExpression == "#status = :active":
            if not item or item.get("status", {}).get("S") != vals[":active"]["S"]:
                raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
        assert item is not None
        item["status"] = copy.deepcopy(vals[":needs_review"])
        item["reviewReason"] = copy.deepcopy(vals[":reason"])
        item["updatedAt"] = copy.deepcopy(vals[":now"])
        item["GSI1SK"] = copy.deepcopy(vals[":gsi1sk"])
        return {}

    def scan(
        self,
        TableName: str,
        FilterExpression: str = "",
        ExpressionAttributeNames: dict[str, str] | None = None,
        ExpressionAttributeValues: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        vals = ExpressionAttributeValues or {}
        rid = vals[":rid"]["S"]
        status = vals[":active"]["S"]
        matched = [
            copy.deepcopy(item)
            for item in self.items.values()
            if item.get("entityType", {}).get("S") == "Claim"
            and item.get("requestId", {}).get("S") == rid
            and item.get("status", {}).get("S") == status
        ]
        return {"Items": matched}

    def query(
        self,
        TableName: str,
        IndexName: str,
        KeyConditionExpression: str,
        ExpressionAttributeValues: dict[str, Any],
    ) -> dict[str, Any]:
        open_pk = ExpressionAttributeValues[":open_pk"]["S"]
        matched = [
            copy.deepcopy(item)
            for item in self.items.values()
            if item.get("GSI1PK", {}).get("S") == open_pk
        ]
        return {"Items": matched}


class FakeSNS:
    def __init__(self) -> None:
        self.published: list[dict[str, Any]] = []

    def publish(self, **kwargs: Any) -> dict[str, Any]:
        self.published.append(kwargs)
        return {"MessageId": f"msg-{len(self.published)}"}


def _seed() -> dict[str, Any]:
    return json.loads(SEED_PATH.read_text(encoding="utf-8"))


def _make_modify_event(
    event_id: str,
    old_req: dict[str, Any],
    new_req: dict[str, Any],
) -> dict[str, Any]:
    base = {"entityType": "ShelterRequest", "PK": f"SHELTER#{new_req['shelterId']}", "SK": f"REQ#{new_req['requestId']}"}
    return {
        "Records": [
            {
                "eventID": event_id,
                "eventName": "MODIFY",
                "dynamodb": {
                    "OldImage": _marshal_item({**base, **old_req}),
                    "NewImage": _marshal_item({**base, **new_req}),
                },
            }
        ]
    }


def test_cancelled_request_flags_claim_picks_best_shelter_and_publishes_sns(monkeypatch: Any) -> None:
    monkeypatch.setenv("SNS_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:BlanketRunShelterAlerts")
    seed = _seed()
    ddb = FakeStreamDynamoDB(seed)
    sns = FakeSNS()

    old_req = seed["shelterRequests"][0]  # req-001 (shl-01, open, critical)
    new_req = {**old_req, "status": "cancelled"}
    event = _make_modify_event("evt-cancel-001", old_req, new_req)

    result = lambda_handler(event, ddb_client=ddb, sns_client=sns)
    assert result == {
        "processed": 1,
        "skippedDuplicates": 0,
        "claimsFlagged": 1,
        "notificationsSent": 1,
    }

    claim = ddb.items[("BUNDLE#bnd-003", "CLAIM#clm-001")]
    assert claim["status"]["S"] == "needs_review"
    assert "cancelled" in claim["reviewReason"]["S"]

    assert len(sns.published) == 1
    msg = json.loads(sns.published[0]["Message"])
    assert msg["changeType"] == "cancelled"
    assert msg["requestId"] == "req-001"
    alt = msg["affectedClaims"][0]["alternativeShelter"]
    # req-004 (shl-04) is the only remaining open critical request
    assert alt["shelterId"] == "shl-04"
    assert alt["urgency"] == "critical"
    assert alt["distanceKm"] > 0


def test_urgency_tie_broken_by_closest_distance(monkeypatch: Any) -> None:
    monkeypatch.setenv("SNS_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:BlanketRunShelterAlerts")
    seed = _seed()
    # Upgrade req-005 (shl-05 Jama Masjid, closer to cp-01 Connaught Place than shl-04 Anand Vihar) to critical
    seed["shelterRequests"][4]["urgency"] = "critical"
    ddb = FakeStreamDynamoDB(seed)
    sns = FakeSNS()

    old_req = seed["shelterRequests"][0]
    new_req = {**old_req, "qty": 40, "urgency": "high"}  # updated
    event = _make_modify_event("evt-tie-001", old_req, new_req)

    result = lambda_handler(event, ddb_client=ddb, sns_client=sns)
    assert result["claimsFlagged"] == 1
    msg = json.loads(sns.published[0]["Message"])
    assert msg["changeType"] == "updated"
    # Jama Masjid (shl-05) is ~2.7 km from CP vs Anand Vihar (shl-04) ~9.8 km
    assert msg["affectedClaims"][0]["alternativeShelter"]["shelterId"] == "shl-05"


def test_idempotency_skips_duplicate_stream_event(monkeypatch: Any) -> None:
    monkeypatch.setenv("SNS_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:BlanketRunShelterAlerts")
    seed = _seed()
    ddb = FakeStreamDynamoDB(seed)
    sns = FakeSNS()

    old_req = seed["shelterRequests"][0]
    new_req = {**old_req, "status": "cancelled"}
    event = _make_modify_event("evt-dup-001", old_req, new_req)

    first = lambda_handler(event, ddb_client=ddb, sns_client=sns)
    second = lambda_handler(event, ddb_client=ddb, sns_client=sns)

    assert first["processed"] == 1
    assert first["notificationsSent"] == 1
    assert second == {
        "processed": 0,
        "skippedDuplicates": 1,
        "claimsFlagged": 0,
        "notificationsSent": 0,
    }
    assert len(sns.published) == 1


def test_ignores_insert_and_non_request_records(monkeypatch: Any) -> None:
    monkeypatch.setenv("SNS_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:BlanketRunShelterAlerts")
    ddb = FakeStreamDynamoDB(_seed())
    sns = FakeSNS()

    event = {
        "Records": [
            {
                "eventID": "evt-insert-1",
                "eventName": "INSERT",
                "dynamodb": {"NewImage": _marshal_item({"entityType": "ShelterRequest", "SK": "REQ#req-999"})},
            },
            {
                "eventID": "evt-bundle-1",
                "eventName": "MODIFY",
                "dynamodb": {
                    "OldImage": _marshal_item({"entityType": "Bundle", "SK": "METADATA", "status": "available"}),
                    "NewImage": _marshal_item({"entityType": "Bundle", "SK": "METADATA", "status": "claimed"}),
                },
            },
        ]
    }
    result = lambda_handler(event, ddb_client=ddb, sns_client=sns)
    assert result == {
        "processed": 0,
        "skippedDuplicates": 0,
        "claimsFlagged": 0,
        "notificationsSent": 0,
    }
    assert sns.published == []
