# Blanket Run — DynamoDB Single-Table Schema

- **Table Name:** `BlanketRunTable`
- **Billing Mode:** `PAY_PER_REQUEST` (On-Demand — ideal for hackathon traffic)
- **Primary Key:** `PK` (Partition Key, `S`), `SK` (Sort Key, `S`)
- **Global Secondary Indexes:**
  - **GSI1** (`GSI1PK`, `GSI1SK`): Status/type-based listings (bundles by status, requests by status, volunteer claims, entity lists)
  - **GSI2** (`GSI2PK`, `GSI2SK`): Direct ID lookups (`claimId`, `requestId`) & collection-point bundle queries

---

## 1. Entity Key Patterns

| Entity | PK | SK | GSI1PK | GSI1SK | GSI2PK | GSI2SK |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **CollectionPoint** | `CP#<cpId>` | `METADATA` | `ENTITY#CP` | `DELHI#<cpId>` | — | — |
| **Bundle** | `BUNDLE#<bundleId>` | `METADATA` | `BUNDLE_STATUS#<status>` | `<createdAt>#<bundleId>` | `CP#<cpId>` | `BUNDLE#<status>#<bundleId>` |
| **Shelter** | `SHELTER#<shelterId>` | `METADATA` | `ENTITY#SHELTER` | `DELHI#<shelterId>` | — | — |
| **ShelterRequest** | `SHELTER#<shelterId>` | `REQ#<requestId>` | `REQ_STATUS#<status>` | `<urgencyRank>#<createdAt>#<requestId>` | `REQ#<requestId>` | `METADATA` |
| **Claim** | `BUNDLE#<bundleId>` | `CLAIM#<claimId>` | `VOLUNTEER#<volunteerId>` | `CLAIM#<status>#<claimedAt>#<claimId>` | `CLAIM#<claimId>` | `METADATA` |
| **Volunteer (Counter)** | `VOLUNTEER#<volunteerId>` | `METADATA` | — | — | — | — |

> **Note on `urgencyRank`:** Map `critical -> 1`, `high -> 2`, `medium -> 3`, `low -> 4` so `GSI1SK` sorts ascending by highest urgency first.

---

## 2. Entity Attributes

### `CollectionPoint`
- `entityType`: `"CollectionPoint"`
- `collectionPointId`: `string` (e.g., `"cp-cp-01"`)
- `name`: `string`
- `locality`: `string` (Delhi neighborhood)
- `address`: `string`
- `lat`: `number`, `lng`: `number`
- `contactPhone`: `string`
- `openHours`: `string`
- `createdAt`: `string` (ISO-8601)

### `Bundle`
- `entityType`: `"Bundle"`
- `bundleId`: `string` (e.g., `"bnd-001"`)
- `collectionPointId`: `string`
- `items`: `list<map>` — e.g., `[{ "item": "blanket", "qty": 10 }, { "item": "jacket", "qty": 5 }]`
- `qty`: `number` (total item count across `items`)
- `status`: `"available" | "claimed" | "delivered"`
- `activeClaimId`: `string | null`
- `createdAt`: `string` (ISO-8601)
- `updatedAt`: `string` (ISO-8601)

### `Shelter`
- `entityType`: `"Shelter"`
- `shelterId`: `string` (e.g., `"shl-01"`)
- `name`: `string`
- `locality`: `string`
- `address`: `string`
- `lat`: `number`, `lng`: `number`
- `capacity`: `number`
- `contactName`: `string`
- `contactPhone`: `string`
- `createdAt`: `string` (ISO-8601)

### `ShelterRequest`
- `entityType`: `"ShelterRequest"`
- `requestId`: `string` (e.g., `"req-001"`)
- `shelterId`: `string`
- `item`: `"blanket" | "jacket"`
- `qty`: `number`
- `urgency`: `"low" | "medium" | "high" | "critical"`
- `status`: `"open" | "in_progress" | "fulfilled" | "cancelled"`
- `notes`: `string` (optional)
- `createdBy`: `string` (Cognito `sub`)
- `createdAt`: `string`, `updatedAt`: `string`

### `Claim`
- `entityType`: `"Claim"`
- `claimId`: `string` (e.g., `"clm-001"`)
- `bundleId`: `string`
- `volunteerId`: `string` (Cognito `sub`)
- `shelterId`: `string`
- `requestId`: `string | null` (optional linked `ShelterRequest`)
- `status`: `"active" | "released" | "completed"`
- `claimedAt`: `string`
- `releasedAt`: `string | null`
- `completedAt`: `string | null`

---

## 3. Access Patterns & Transactions

| Operation | API Endpoint | DynamoDB Operation |
| :--- | :--- | :--- |
| **List all bundles by status** | `GET /bundles?status=available` | `Query` **GSI1**: `GSI1PK = BUNDLE_STATUS#<status>` |
| **List bundles at collection point** | `GET /bundles?collectionPointId=cp-01` | `Query` **GSI2**: `GSI2PK = CP#<cpId>` and `begins_with(GSI2SK, "BUNDLE#")` |
| **Claim bundle** | `POST /claims` | `TransactWriteItems`: (1) `UpdateItem` Bundle `status = claimed`, `activeClaimId = <claimId>` with `ConditionExpression: attribute_exists(PK) AND #status = :available`; (2) `UpdateItem` `VOLUNTEER#<volunteerId>` `ADD activeClaimCount 1` with `ConditionExpression: attribute_not_exists(activeClaimCount) OR activeClaimCount < 2`; (3) `PutItem` Claim `status = active` |
| **Release claim** | `DELETE /claims/{claimId}` | `Query` **GSI2** (`CLAIM#<claimId>`) -> `TransactWriteItems`: (1) `UpdateItem` Claim `status = released` (`ConditionExpression: status = :active` & owner/coordinator check); (2) `UpdateItem` Bundle `status = available`, `activeClaimId = null` |
| **Create shelter request** | `POST /requests` | `PutItem` `PK = SHELTER#<shelterId>`, `SK = REQ#<requestId>` |
| **Update shelter request** | `PATCH /requests/{requestId}` | `Query` **GSI2** (`REQ#<requestId>`) to resolve `PK/SK` -> `UpdateItem` (`qty`, `urgency`, `status`, `GSI1PK`, `GSI1SK`) |
| **List shelter requests** | `GET /requests?status=open` | `Query` **GSI1**: `GSI1PK = REQ_STATUS#<status>` (or `Query` base table `PK = SHELTER#<shelterId>`, `begins_with(SK, "REQ#")` when `shelterId` is passed) |
| **Complete delivery** | `POST /deliveries` | `Query` **GSI2** (`CLAIM#<claimId>`) -> `TransactWriteItems`: (1) `UpdateItem` Claim `status = completed`; (2) `UpdateItem` Bundle `status = delivered`; (3) optional `UpdateItem` `ShelterRequest` `status = fulfilled` |

---

## 4. Cognito Roles (Groups)

Cognito User Pool Groups (`cognito:groups` claim in JWT):

- **`volunteer`**: Browse bundles (`GET /bundles`), list requests (`GET /requests`), claim a bundle (`POST /claims`), release own claim (`DELETE /claims/{claimId}`), complete delivery (`POST /deliveries`).
- **`shelter`**: Browse bundles (`GET /bundles`), create requests for their shelter (`POST /requests`), update their shelter's requests (`PATCH /requests/{requestId}`), list requests (`GET /requests`), confirm/complete delivery (`POST /deliveries`).
- **`coordinator`**: Full administrative access across all endpoints, including releasing any volunteer's claim and updating any shelter's request.
