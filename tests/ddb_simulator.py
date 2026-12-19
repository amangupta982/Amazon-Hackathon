"""Thread-safe in-memory DynamoDB TransactWriteItems simulator for local testing."""

from __future__ import annotations

import copy
import threading
from typing import Any

from src.claim.app import ClientError


class InMemoryDynamoDBClient:
    """Simulates DynamoDB TransactWriteItems with serializable isolation."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.items: dict[tuple[str, str], dict[str, Any]] = {}

    def seed_from_json(self, seed_data: dict[str, Any]) -> None:
        """Load bundles and active volunteer claim counts from data/seed-data.json."""
        with self._lock:
            for b in seed_data.get("bundles", []):
                bid = b["bundleId"]
                self.items[(f"BUNDLE#{bid}", "METADATA")] = {
                    "PK": {"S": f"BUNDLE#{bid}"},
                    "SK": {"S": "METADATA"},
                    "entityType": {"S": "Bundle"},
                    "bundleId": {"S": bid},
                    "collectionPointId": {"S": b["collectionPointId"]},
                    "status": {"S": b["status"]},
                    "activeClaimId": (
                        {"S": b["activeClaimId"]} if b.get("activeClaimId") else {"NULL": True}
                    ),
                }

            volunteer_counts: dict[str, int] = {}
            for c in seed_data.get("claims", []):
                if c.get("status") == "active":
                    vid = c["volunteerId"]
                    volunteer_counts[vid] = volunteer_counts.get(vid, 0) + 1

            for vid, count in volunteer_counts.items():
                self.items[(f"VOLUNTEER#{vid}", "METADATA")] = {
                    "PK": {"S": f"VOLUNTEER#{vid}"},
                    "SK": {"S": "METADATA"},
                    "entityType": {"S": "Volunteer"},
                    "volunteerId": {"S": vid},
                    "activeClaimCount": {"N": str(count)},
                }

    def transact_write_items(self, TransactItems: list[dict[str, Any]]) -> dict[str, Any]:
        """Atomically evaluate ConditionExpressions and apply all writes or cancel."""
        with self._lock:
            reasons: list[dict[str, str]] = []
            cancelled = False
            staged: dict[tuple[str, str], dict[str, Any]] = {}

            for op in TransactItems:
                if "Update" in op:
                    upd = op["Update"]
                    key = (upd["Key"]["PK"]["S"], upd["Key"]["SK"]["S"])
                    existing = staged.get(key) or self.items.get(key)
                    cond = upd.get("ConditionExpression", "")
                    vals = upd.get("ExpressionAttributeValues", {})

                    if not self._eval_condition(cond, existing, vals):
                        reasons.append({"Code": "ConditionalCheckFailed"})
                        cancelled = True
                        continue

                    updated = copy.deepcopy(existing) if existing else {
                        "PK": {"S": key[0]},
                        "SK": {"S": key[1]},
                    }
                    self._apply_update(updated, upd.get("UpdateExpression", ""), vals)
                    staged[key] = updated
                    reasons.append({"Code": "None"})

                elif "Put" in op:
                    put = op["Put"]
                    item = put["Item"]
                    key = (item["PK"]["S"], item["SK"]["S"])
                    existing = staged.get(key) or self.items.get(key)
                    cond = put.get("ConditionExpression", "")
                    vals = put.get("ExpressionAttributeValues", {})

                    if not self._eval_condition(cond, existing, vals):
                        reasons.append({"Code": "ConditionalCheckFailed"})
                        cancelled = True
                        continue

                    staged[key] = copy.deepcopy(item)
                    reasons.append({"Code": "None"})
                else:
                    reasons.append({"Code": "None"})

            if cancelled:
                raise ClientError(
                    {
                        "Error": {"Code": "TransactionCanceledException"},
                        "CancellationReasons": reasons,
                    },
                    "TransactWriteItems",
                )

            self.items.update(staged)
            return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    @staticmethod
    def _eval_condition(
        cond: str,
        item: dict[str, Any] | None,
        vals: dict[str, Any],
    ) -> bool:
        if not cond:
            return True
        if cond == "attribute_exists(PK) AND #status = :available":
            return (
                item is not None
                and item.get("status", {}).get("S") == vals[":available"]["S"]
            )
        if cond == "attribute_not_exists(activeClaimCount) OR activeClaimCount < :maxClaims":
            if item is None or "activeClaimCount" not in item:
                return True
            current = int(item["activeClaimCount"]["N"])
            max_claims = int(vals[":maxClaims"]["N"])
            return current < max_claims
        if cond == "attribute_not_exists(PK)":
            return item is None
        raise NotImplementedError(f"Unsupported ConditionExpression in simulator: {cond}")

    @staticmethod
    def _apply_update(
        item: dict[str, Any],
        expr: str,
        vals: dict[str, Any],
    ) -> None:
        if "#status = :claimed" in expr:
            item["status"] = copy.deepcopy(vals[":claimed"])
            item["activeClaimId"] = copy.deepcopy(vals[":claimId"])
            item["updatedAt"] = copy.deepcopy(vals[":now"])
            item["GSI1PK"] = copy.deepcopy(vals[":gsi1pk"])
            item["GSI2SK"] = copy.deepcopy(vals[":gsi2sk"])
        elif "ADD activeClaimCount :one" in expr:
            item.setdefault("entityType", copy.deepcopy(vals[":et"]))
            item.setdefault("volunteerId", copy.deepcopy(vals[":vid"]))
            item["updatedAt"] = copy.deepcopy(vals[":now"])
            prev = int(item.get("activeClaimCount", {}).get("N", "0"))
            inc = int(vals[":one"]["N"])
            item["activeClaimCount"] = {"N": str(prev + inc)}
        else:
            raise NotImplementedError(f"Unsupported UpdateExpression in simulator: {expr}")
