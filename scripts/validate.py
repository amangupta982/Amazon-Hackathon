#!/usr/bin/env python3
"""Phase 0 validation checks for Blanket Run schema, OpenAPI spec, and seed data."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def check_table_definition() -> None:
    path = ROOT / "schema" / "table-definition.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["TableName"] == "BlanketRunTable", "Unexpected TableName"
    assert data["BillingMode"] == "PAY_PER_REQUEST", "Expected PAY_PER_REQUEST"
    gsi_names = {g["IndexName"] for g in data["GlobalSecondaryIndexes"]}
    assert gsi_names == {"GSI1", "GSI2"}, f"Unexpected GSIs: {gsi_names}"
    print("[PASS] schema/table-definition.json")


def check_openapi() -> None:
    path = ROOT / "api" / "openapi.yaml"
    try:
        import yaml  # type: ignore
    except ImportError:
        yaml = None

    raw = path.read_text(encoding="utf-8")
    if yaml is not None:
        spec = yaml.safe_load(raw)
        assert spec["openapi"].startswith("3.0."), "Expected OpenAPI 3.0.x"
        assert "CognitoAuthorizer" in spec["components"]["securitySchemes"]
        required_paths = {
            ("/bundles", "get"),
            ("/claims", "post"),
            ("/claims/{claimId}", "delete"),
            ("/requests", "get"),
            ("/requests", "post"),
            ("/requests/{requestId}", "patch"),
            ("/deliveries", "post"),
        }
        valid_roles = {"volunteer", "shelter", "coordinator"}
        for p, method in required_paths:
            assert p in spec["paths"], f"Missing path: {p}"
            assert method in spec["paths"][p], f"Missing method {method} on {p}"
            op = spec["paths"][p][method]
            roles = set(op.get("x-cognito-roles", []))
            assert roles and roles.issubset(valid_roles), f"Invalid roles on {method} {p}: {roles}"
        print("[PASS] api/openapi.yaml (PyYAML full parse + endpoint/role checks)")
    else:
        for token in [
            "openapi: 3.0.3",
            "CognitoAuthorizer:",
            "/bundles:",
            "/claims:",
            "/claims/{claimId}:",
            "/requests:",
            "/requests/{requestId}:",
            "/deliveries:",
        ]:
            assert token in raw, f"Missing token in openapi.yaml: {token}"
        print("[PASS] api/openapi.yaml (structural token check; PyYAML not installed)")


def check_seed_data() -> None:
    path = ROOT / "data" / "seed-data.json"
    data = json.loads(path.read_text(encoding="utf-8"))

    cps = data["collectionPoints"]
    shelters = data["shelters"]
    bundles = data["bundles"]
    requests = data["shelterRequests"]
    claims = data["claims"]

    assert len(cps) == 4, f"Expected 4 collectionPoints, got {len(cps)}"
    assert len(shelters) == 5, f"Expected 5 shelters, got {len(shelters)}"
    assert len(bundles) == 20, f"Expected 20 bundles, got {len(bundles)}"

    cp_ids = {c["collectionPointId"] for c in cps}
    shelter_ids = {s["shelterId"] for s in shelters}
    bundle_ids = {b["bundleId"] for b in bundles}
    req_ids = {r["requestId"] for r in requests}
    claim_ids = {c["claimId"] for c in claims}

    assert len(cp_ids) == 4, "Duplicate collectionPointId"
    assert len(shelter_ids) == 5, "Duplicate shelterId"
    assert len(bundle_ids) == 20, "Duplicate bundleId"
    assert len(req_ids) == len(requests), "Duplicate requestId"
    assert len(claim_ids) == len(claims), "Duplicate claimId"

    claims_by_id = {c["claimId"]: c for c in claims}
    claims_by_bundle = {c["bundleId"]: c for c in claims}

    for b in bundles:
        assert b["collectionPointId"] in cp_ids, f"Unknown CP in {b['bundleId']}"
        assert b["status"] in {"available", "claimed", "delivered"}, f"Bad status in {b['bundleId']}"
        calc_qty = sum(i["qty"] for i in b["items"])
        assert b["qty"] == calc_qty, f"Qty mismatch in {b['bundleId']}: {b['qty']} != {calc_qty}"
        if b["status"] == "claimed":
            cid = b["activeClaimId"]
            assert cid in claims_by_id, f"Missing activeClaimId {cid} for {b['bundleId']}"
            assert claims_by_id[cid]["status"] == "active", f"Claim {cid} must be active"
        elif b["status"] == "available":
            assert b["activeClaimId"] is None, f"Available bundle {b['bundleId']} has activeClaimId"
        elif b["status"] == "delivered":
            assert b["bundleId"] in claims_by_bundle, f"Delivered bundle {b['bundleId']} missing claim"
            assert claims_by_bundle[b["bundleId"]]["status"] == "completed"

    for r in requests:
        assert r["shelterId"] in shelter_ids, f"Unknown shelterId in {r['requestId']}"
        assert r["urgency"] in {"low", "medium", "high", "critical"}
        assert r["status"] in {"open", "in_progress", "fulfilled", "cancelled"}

    for c in claims:
        assert c["bundleId"] in bundle_ids, f"Unknown bundleId in {c['claimId']}"
        assert c["shelterId"] in shelter_ids, f"Unknown shelterId in {c['claimId']}"
        if c["requestId"] is not None:
            assert c["requestId"] in req_ids, f"Unknown requestId in {c['claimId']}"

    print("[PASS] data/seed-data.json (4 CPs, 5 shelters, 20 bundles, referential integrity)")


def main() -> int:
    check_table_definition()
    check_openapi()
    check_seed_data()
    print("All Phase 0 checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
