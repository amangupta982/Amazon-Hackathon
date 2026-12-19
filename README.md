# Blanket Run

**Blanket Run** is a winter-relief logistics platform for Delhi NCR built for the AWS Hackathon.

## Problem Statement

During severe North Indian winter cold waves, donated blankets and jackets often sit uncoordinated at neighborhood collection hubs while night shelters (*Rain Baseras*) face sudden occupancy surges and communicate urgent needs over unstructured English and Hinglish WhatsApp/SMS messages. Without real-time inventory locking and route visibility, multiple volunteers waste trips claiming the same bundle, shelter requests go stale mid-delivery, and coordinators lack a live citywide view of stock, active runs, and critical shortages.

## Architecture

```mermaid
flowchart LR
  User["Volunteer / Shelter / Coordinator<br/>(React + Vite on AWS Amplify)"] -->|JWT Sign-In| Cognito["Amazon Cognito<br/>(Groups: volunteer, shelter, coordinator)"]
  User -->|REST API + Bearer JWT| APIGW["Amazon API Gateway"]
  User -->|Route Calculation| Location["Amazon Location Service<br/>(CalculateRouteCommand)"]
  User <-->|Live Claim & needs_review Sync| LiveSync["AWS AppSync / WebSocket<br/>(4s Polling Fallback)"]

  APIGW --> ClaimFn["AWS Lambda: Claim<br/>(src/claim/app.py)"]
  APIGW --> ParseFn["AWS Lambda: Bedrock Intake<br/>(backend/lambdas/parse_shelter_message)"]

  ClaimFn -->|Atomic TransactWriteItems| DDB["Amazon DynamoDB<br/>(BlanketRunTable + GSIs)"]
  DDB -->|DynamoDB Streams| StreamFn["AWS Lambda: Stream Processor<br/>(src/stream_processor/app.py)"]
  StreamFn --> LiveSync

  ParseFn -->|Forced JSON ToolUse| Bedrock["Amazon Bedrock<br/>(Claude 3.5 Haiku)"]
```

## How Each AWS Service Is Used

| AWS Service | Role in Blanket Run |
|---|---|
| **AWS Amplify** | Hosts the mobile-first React + Vite frontend (`frontend/`) and connects `aws-amplify/auth` to Cognito. |
| **Amazon Cognito** | Authenticates users via User Pool JWTs and enforces role-based access (`cognito:groups`: `volunteer`, `shelter`, `coordinator`). |
| **Amazon API Gateway** | Exposes the OpenAPI 3.0.3 REST endpoints (`/bundles`, `/claims`, `/requests`, `/deliveries`) backed by Cognito authorizers. |
| **AWS Lambda** | Runs serverless handlers for atomic bundle claiming (`src/claim/app.py`), DynamoDB stream processing (`src/stream_processor/app.py`), and Bedrock message parsing (`backend/lambdas/parse_shelter_message/handler.py`). |
| **Amazon DynamoDB** | Single-table design (`BlanketRunTable` with `GSI1` and `GSI2`) using `TransactWriteItems` + conditional expressions to prevent double-claims, plus Streams for live state propagation. |
| **Amazon Location Service** | Calculates suggested pickup-to-shelter routes (`CalculateRouteCommand`) with distance and ETA for claimed bundles in the Volunteer view. |
| **Amazon Bedrock** | Converts unstructured English and Hinglish shelter messages into validated `{item, qty, urgency, location, deadline}` JSON via forced `toolChoice`, with a confidence-gated manual form fallback. |
| **AWS AppSync / WebSocket** | Pushes real-time claim status and `needs_review` updates to active volunteers without page refreshes (with automatic 4-second polling fallback). |

## Repository Structure

- [`frontend/`](frontend/) — Amplify React (Vite + TypeScript) web app with Cognito login, OpenAPI mock server, Volunteer/Shelter/Coordinator views, Amazon Location Service routing, and live sync.
- [`api/openapi.yaml`](api/openapi.yaml) — OpenAPI 3.0.3 REST API contract.
- [`schema/dynamodb-schema.md`](schema/dynamodb-schema.md) & [`schema/table-definition.json`](schema/table-definition.json) — DynamoDB single-table design.
- [`data/seed-data.json`](data/seed-data.json) — Delhi NCR winter seed dataset (4 collection points, 5 shelters, 20 bundles, sample requests & claims).
- [`template.yaml`](template.yaml) — AWS SAM template for DynamoDB, Cognito, API Gateway, and Lambda functions.
- [`src/claim/app.py`](src/claim/app.py) & [`src/stream_processor/app.py`](src/stream_processor/app.py) — Claim transaction and DynamoDB Stream processor Lambdas.
- [`backend/lambdas/parse_shelter_message/`](backend/lambdas/parse_shelter_message/) — Amazon Bedrock shelter message intake Lambda + 10 English/Hinglish test cases.
- [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) — 2:45 live hackathon demo script.

## Local Development

### 1. Frontend (Mock OpenAPI + Demo Cognito Mode)

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173/`. You can sign in directly with any of the 3 Cognito demo roles (`Volunteer`, `Shelter Manager`, `Coordinator`).

To verify the production bundle:

```bash
cd frontend
npm run build
```

### 2. Backend Tests & Schema Validation

```bash
# Validate schema, OpenAPI spec, and seed data
python3 scripts/validate.py

# Run Bedrock intake Lambda unit tests (10 English & Hinglish messages)
python3 -m unittest backend/lambdas/parse_shelter_message/test_lambda.py -v

# Run claim & stream processor tests
python3 -m unittest discover -s tests -v
```

## Deploy to AWS

### 1. Deploy Backend (AWS SAM)

```bash
sam build
sam deploy --guided
```

Note the output Cognito `UserPoolId`, `UserPoolClientId`, and API Gateway URL.

### 2. Configure & Deploy Frontend (AWS Amplify)

Set the environment variables in `frontend/.env` (or in the Amplify Console):

```env
VITE_COGNITO_USER_POOL_ID=<your-user-pool-id>
VITE_COGNITO_CLIENT_ID=<your-client-id>
VITE_API_BASE_URL=<your-api-gateway-v1-url>
VITE_USE_MOCK_API=false
VITE_AWS_REGION=ap-south-1
VITE_LOCATION_ROUTE_CALCULATOR=<your-route-calculator-name>
VITE_APPSYNC_WS_URL=<your-appsync-or-websocket-url>
```

Build and deploy `frontend/dist` via AWS Amplify Hosting.
