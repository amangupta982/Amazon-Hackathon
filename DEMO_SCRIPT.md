# Blanket Run — 2:45 Demo Script

**Total Runtime:** 2 minutes 45 seconds  
**Setup before starting:** Open `http://localhost:5173/` on a mobile-sized viewport (or split screen: Volunteer tab on left, Shelter/Coordinator tab on right).

---

## 0:00 — Problem (0:00 – 0:20)

> **Speaker:**  
> "Every December in Delhi NCR, cold waves put thousands of people in night shelters at risk. Donors drop blankets and jackets at neighborhood hubs, and volunteers want to help—but coordination happens over chaotic WhatsApp messages. Two volunteers drive to the same hub for the same bundle, shelter needs change while supplies are in transit, and coordinators are flying blind.  
> **Blanket Run** solves this with real-time winter-relief logistics built on AWS."

*Visual:* Show the **Cognito Login** screen briefly, then tap **Volunteer** to enter the mobile-first Delhi NCR map.

---

## 0:20 — Two Volunteers Claiming the Same Bundle (Conflict Handled) (0:20 – 1:10)

> **Speaker:**  
> "I'm signed in as a **Volunteer**. On the map, I can see all 4 Delhi collection hubs in terracotta and 5 night shelters color-coded by urgency—red means critical need at Kashmere Gate and Anand Vihar.  
> Suppose another volunteer and I both tap **Claim** on bundle `bnd-001` at Connaught Place at the exact same second."

*Action:* Check **"Simulate race condition on next claim"** and tap **Claim** on `bnd-001`.

> **Speaker:**  
> "DynamoDB's atomic `TransactWriteItems` rejects the second write with a `409 Conflict`—no double-pickup. Instead of a cryptic error, the app pops a friendly toast: **'Someone just claimed this, here are 2 nearby alternatives.'**  
> It uses Haversine distance to surface the 2 closest available bundles. I tap **Claim** on the first alternative right inside the toast—and now it's locked to me in **Your Active Runs**, with **Amazon Location Service** drawing my suggested route and ETA on the map."

*Action:* Tap **Claim** on the first alternative in the toast; point to the highlighted route polyline and distance/ETA bar below the map.

---

## 1:10 — Shelter Changes Its Request Mid-Route (1:10 – 1:50)

> **Speaker:**  
> "Now I'm mid-route, and things change on the ground. Let's switch to the **Shelter Manager** view at Kashmere Gate Rain Basera."

*Action:* Switch role to **Shelter** (or switch to the second tab), click **Update** on an open request, increase quantity (e.g., `25` → `40`), set urgency to **Critical**, and click **Save**. Then switch to **Coordinator** and click **Needs Review** on the active claim.

> **Speaker:**  
> "The shelter updates its request—or a coordinator flags an active run as `needs_review` for a quantity check. Switching back to the **Volunteer** view—without refreshing the page—our AppSync/WebSocket & live-polling sync immediately surfaces the **`Needs Review`** badge and updated instructions right on the active run card."

*Action:* Switch back to **Volunteer** view and point to the `Needs Review` badge appearing without a page reload.

---

## 1:50 — Bedrock Intake (1:50 – 2:30)

> **Speaker:**  
> "What about shelter managers who only send a quick SMS or WhatsApp in English or Hinglish?  
> Our **Amazon Bedrock** Lambda (`parse_shelter_message`) takes free-text like:  
> *'Bhaiya Anand Vihar ISBT shelter pe aaj raat 11 baje tak 25 kambal turant chahiye'*  
> and forces strict JSON output via Bedrock Converse `toolChoice`: `{item: 'blanket', qty: 25, urgency: 'critical', location: 'Anand Vihar ISBT Rain Basera', deadline: '2026-12-19T23:00+05:30'}`.  
> Every response is validated against our JSON schema—and if confidence drops below `0.70`, like *'Yahan thoda saaman bhej do jaldi'*, it automatically falls back to a prefilled manual confirmation form so bad data never enters DynamoDB."

*Visual:* Show `test_messages.json` / `python3 -m unittest backend/lambdas/parse_shelter_message/test_lambda.py -v` passing all 10 English & Hinglish test cases.

---

## 2:30 — AWS Architecture & Impact (2:30 – 2:45)

> **Speaker:**  
> "Under the hood, **Amplify** hosts the React app, **Cognito** enforces role-based access, **API Gateway + Lambda + DynamoDB Streams** guarantee atomic zero-conflict claims, **Amazon Location Service** routes volunteers, and **Amazon Bedrock** turns messy Hinglish texts into structured relief requests.  
> Faster pickups, zero wasted volunteer trips, and warmer nights across Delhi. Thank you!"
