"""Unit tests for the Blanket Run POST /claims Lambda handler."""

from __future__ import annotations

import json
from pathlib import Path

from src.claim.app import lambda_handler
from tests.ddb_simulator import InMemoryDynamoDBClient

SEED_PATH = Path(__file__).resolve().parent.parent / "data" / "seed-data.json"


def _make_event(
    bundle_id: str,
    shelter_id: str = "shl-01",
    sub: str = "vol-test-01",
    groups: list[str] | None = None,
    extra: dict | None = None,
) -> dict:
    body = {"bundleId": bundle_id, "shelterId": shelter_id}
    if extra:
        body.update(extra)
    return {
        "requestContext": {
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": sub,
                        "cognito:groups": ["volunteer"] if groups is None else groups,
                    }
                }
            }
        },
        "body": json.dumps(body),
    }


def _seeded_client() -> InMemoryDynamoDBClient:
    client = InMemoryDynamoDBClient()
    client.seed_from_json(json.loads(SEED_PATH.read_text(encoding="utf-8")))
    return client


def test_claim_available_bundle_succeeds() -> None:
    ddb = _seeded_client()
    resp = lambda_handler(_make_event("bnd-001"), ddb_client=ddb)
    assert resp["statusCode"] == 201
    data = json.loads(resp["body"])
    assert data["bundleId"] == "bnd-001"
    assert data["status"] == "active"
    assert ddb.items[("BUNDLE#bnd-001", "METADATA")]["status"]["S"] == "claimed"


def test_claim_already_claimed_bundle_returns_409() -> None:
    ddb = _seeded_client()
    first = lambda_handler(_make_event("bnd-001", sub="vol-a"), ddb_client=ddb)
    assert first["statusCode"] == 201

    second = lambda_handler(_make_event("bnd-001", sub="vol-b"), ddb_client=ddb)
    assert second["statusCode"] == 409
    body = json.loads(second["body"])
    assert body["code"] == "BUNDLE_UNAVAILABLE"
    assert "bnd-001" in body["message"]


def test_claim_nonexistent_bundle_returns_409() -> None:
    ddb = _seeded_client()
    resp = lambda_handler(_make_event("bnd-999"), ddb_client=ddb)
    assert resp["statusCode"] == 409
    assert json.loads(resp["body"])["code"] == "BUNDLE_UNAVAILABLE"


def test_volunteer_cannot_hold_more_than_two_claims() -> None:
    ddb = _seeded_client()
    assert lambda_handler(_make_event("bnd-001", sub="vol-cap"), ddb_client=ddb)["statusCode"] == 201
    assert lambda_handler(_make_event("bnd-002", sub="vol-cap"), ddb_client=ddb)["statusCode"] == 201

    third = lambda_handler(_make_event("bnd-005", sub="vol-cap"), ddb_client=ddb)
    assert third["statusCode"] == 409
    body = json.loads(third["body"])
    assert body["code"] == "CLAIM_LIMIT_EXCEEDED"
    assert "maximum of 2" in body["message"]
    # Ensure failed transaction did not mutate bnd-005
    assert ddb.items[("BUNDLE#bnd-005", "METADATA")]["status"]["S"] == "available"


def test_shelter_role_forbidden() -> None:
    ddb = _seeded_client()
    resp = lambda_handler(_make_event("bnd-001", groups=["shelter"]), ddb_client=ddb)
    assert resp["statusCode"] == 403


def test_missing_sub_unauthorized() -> None:
    ddb = _seeded_client()
    event = {"requestContext": {}, "body": json.dumps({"bundleId": "bnd-001", "shelterId": "shl-01"})}
    resp = lambda_handler(event, ddb_client=ddb)
    assert resp["statusCode"] == 401


def test_coordinator_can_specify_volunteer_id() -> None:
    ddb = _seeded_client()
    resp = lambda_handler(
        _make_event(
            "bnd-001",
            sub="coord-01",
            groups=["coordinator"],
            extra={"volunteerId": "vol-target-99"},
        ),
        ddb_client=ddb,
    )
    assert resp["statusCode"] == 201
    assert json.loads(resp["body"])["volunteerId"] == "vol-target-99"
