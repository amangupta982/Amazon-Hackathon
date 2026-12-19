#!/usr/bin/env python3
"""Fires 20 concurrent claims at a single bundle and proves exactly 1 succeeds."""

from __future__ import annotations

import argparse
import json
import sys
import threading
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.claim.app import lambda_handler  # noqa: E402
from tests.ddb_simulator import InMemoryDynamoDBClient  # noqa: E402

CONCURRENCY = 20


def _run_local(bundle_id: str, shelter_id: str) -> list[tuple[int, dict]]:
    seed_path = ROOT / "data" / "seed-data.json"
    ddb = InMemoryDynamoDBClient()
    ddb.seed_from_json(json.loads(seed_path.read_text(encoding="utf-8")))

    barrier = threading.Barrier(CONCURRENCY)

    def attempt(idx: int) -> tuple[int, dict]:
        event = {
            "requestContext": {
                "authorizer": {
                    "jwt": {
                        "claims": {
                            "sub": f"vol-race-{idx:02d}",
                            "cognito:groups": ["volunteer"],
                        }
                    }
                }
            },
            "body": json.dumps({"bundleId": bundle_id, "shelterId": shelter_id}),
        }
        barrier.wait()
        resp = lambda_handler(event, ddb_client=ddb)
        return resp["statusCode"], json.loads(resp["body"])

    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        return list(pool.map(attempt, range(CONCURRENCY)))


def _run_http(url: str, token: str, bundle_id: str, shelter_id: str) -> list[tuple[int, dict]]:
    barrier = threading.Barrier(CONCURRENCY)

    def attempt(_idx: int) -> tuple[int, dict]:
        payload = json.dumps({"bundleId": bundle_id, "shelterId": shelter_id}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
            },
        )
        barrier.wait()
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        return list(pool.map(attempt, range(CONCURRENCY)))


def main() -> int:
    parser = argparse.ArgumentParser(description="20-thread concurrency test for POST /claims")
    parser.add_argument("--bundle-id", default="bnd-001", help="Target bundleId (default: bnd-001)")
    parser.add_argument("--shelter-id", default="shl-01", help="Target shelterId (default: shl-01)")
    parser.add_argument("--url", default=None, help="Live POST /claims URL (optional; runs locally if omitted)")
    parser.add_argument("--token", default="", help="Cognito JWT Bearer token for --url mode")
    args = parser.parse_args()

    if args.url:
        print(f"Firing {CONCURRENCY} concurrent HTTP POST requests to {args.url} for {args.bundle_id}...")
        results = _run_http(args.url, args.token, args.bundle_id, args.shelter_id)
    else:
        print(f"Firing {CONCURRENCY} concurrent claims locally (TransactWriteItems) for {args.bundle_id}...")
        results = _run_local(args.bundle_id, args.shelter_id)

    successes = [r for r in results if r[0] == 201]
    conflicts = [r for r in results if r[0] == 409]
    others = [r for r in results if r[0] not in (201, 409)]

    print(f"Results: 201 Created = {len(successes)}, 409 Conflict = {len(conflicts)}, Other = {len(others)}")
    if successes:
        print(f"Winner: claimId={successes[0][1]['claimId']} volunteerId={successes[0][1]['volunteerId']}")
    if conflicts:
        print(f"Sample 409 response: {conflicts[0][1]}")

    assert len(successes) == 1, f"Expected exactly 1 success, got {len(successes)}"
    assert len(conflicts) == CONCURRENCY - 1, f"Expected {CONCURRENCY - 1} conflicts, got {len(conflicts)}"
    assert not others, f"Unexpected status codes: {others}"
    print(f"[PASS] Proved exactly 1 of {CONCURRENCY} concurrent claims succeeded.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
