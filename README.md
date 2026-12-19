# Blanket Run

**Blanket Run** is a winter-relief logistics platform (India / Delhi NCR) built for the AWS Hackathon. It coordinates volunteers moving donated blankets and jackets from collection points to night shelters.

## Phase 0 Artifacts

- [`schema/dynamodb-schema.md`](schema/dynamodb-schema.md) — DynamoDB single-table design (`BlanketRunTable`), key patterns, GSIs, access patterns, and Cognito RBAC roles.
- [`api/openapi.yaml`](api/openapi.yaml) — OpenAPI 3.0.3 REST API contract for bundles, claims, shelter requests, and deliveries with Cognito JWT auth.
- [`data/seed-data.json`](data/seed-data.json) — Delhi winter seed dataset (4 collection points, 5 shelters, 20 bundles, plus sample requests and claims).
- [`scripts/validate.py`](scripts/validate.py) — Automated validation checks for schema consistency, OpenAPI spec, and seed data integrity.
