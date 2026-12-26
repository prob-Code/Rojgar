# Qythera AI Rojgar ("Rojgar Satthii") — System Design & Play Store Launch Architecture

> **Status:** Working design document (as-is audit + recommended target design)
> **Last verified against code:** 25 Dec 2026 (`npx tsc --noEmit` clean; `vitest` 2/2 passing; backend `node:test` 3/3 passing)
> **Audience:** Founder / product owner, mobile + backend engineers, DevOps, QA
> **Related docs:** [`FIREBASE_SETUP.md`](./FIREBASE_SETUP.md) (setup commands), [`README.md`](./README.md)

---

## 0. TL;DR

**What the app is:** an Expo/React Native marketplace where employers post local one-time tasks ("gigs") or job openings, workers accept and complete tasks, and the customer pays the worker's fixed payout through Razorpay. It supports English/Hindi/Marathi, role switching (worker ⇄ employer), live task map, and an AI assistant ("Rozgar AI").

**What exists today:** a working Expo client + a decent Firebase Cloud Functions payment/lifecycle core + secure RTDB rules — but the main REST backend is still an **in-memory LAN development mock**. The app is **not launchable on the Play Store today**.

### Top launch blockers (must fix before release)

| # | Blocker | Evidence in repo |
|---|---------|------------------|
| 1 | **No real production backend.** Most app features talk to `backend/server.js`, an in-memory mock on `http://192.168.31.22:3001` — data is lost on restart, traffic is plain HTTP, and a Play Store build cannot reach a private LAN IP. | `.env` = `EXPO_PUBLIC_API_URL=http://192.168.31.22:3001/api`; `backend/server.js` uses `Map()` for users/tokens/gigs |
| 2 | **Most REST endpoints the client calls do not exist in the mock.** Only **12 of 37** client API calls are fully implemented (3 return stub/partial data, 22 are missing): jobs, applications, profiles, saved items, notifications, work history, reviews, reports, AI sessions, route and role switch. | `src/services/api.ts` vs `backend/server.js` (see Appendix C) |
| 3 | **Split-brain backend & duplicate identity.** Product data lives in two places (in-memory mock + Firebase RTDB), merged heuristically by ID on the client. The client uses REST `ApiUser._id` as `authUid`, while Firebase rules/functions use the Firebase UID. | `AppContext.tsx` (`authUid = currentUser?._id`), `gigPayments.ts` (`customerUid: uid` from Firebase Auth), `database.rules.json` (`auth.uid`) |
| 4 | **Payments are only half a system.** Order creation/verification is well built, but there is no escrow ledger, no refund flow, no worker payout execution, no handling of `payment.failed`/refunds/disputes; the payout is only a `{status:'eligible'}` marker. Payment happens after acceptance (current flow), not at posting. | `backend/src/index.ts` (`confirmGigCompletion` sets `payoutRecord.eligible`), webhook ignores everything except `payment.captured` |
| 5 | **Live map is not wired end to end.** Client calls a REST route endpoint that the mock doesn't implement; the real `getGigRoute` Cloud Function exists but is never called; no code writes `gigLocations/{gigId}`. | `src/services/gigRoutes.ts`, `src/screens/GigMapScreen.tsx`, `backend/server.js` (no `/route`), grep for `gigLocations` |
| 6 | **AI assistant uses the wrong path.** `AssistantScreen` calls unimplemented REST `/ai/sessions*`; the working callable `chatWithRozgarAssistant` + `rozgarAssistant.ts` client are unused. | `src/screens/AssistantScreen.tsx`, `src/services/rozgarAssistant.ts` |
| 7 | **No push notifications, chat, admin console, crash/error reporting, analytics, or CI.** | not in `package.json`; no FCM code; `.github` has no workflows |
| 8 | **Play Store compliance & release process missing.** No privacy policy / terms / refund policy / account-deletion flow; no Data Safety form; no Play Console closed-testing track; no Play App Signing / release SHA-1 in Firebase/Maps; no production Razorpay KYC/payout setup. | no legal pages in app or hosted; `FIREBASE_SETUP.md` covers dev builds only |

### Recommended target (handles 50k users comfortably)

```
Expo RN app  ──HTTPS──▶  Cloud Run "api" (Node 22 / TS, asia-south1)  ──▶  Firestore Native (system of record + payment ledger)
   │                           │  │  │
   │ Firebase ID token         │  │  └──▶ Secret Manager (Razorpay, Groq, Routes keys)
   ▼                           │  └─────▶ Razorpay Orders / Route or Payouts  (webhook → api)
Firebase Auth (Phone OTP,     │
Google, Email)                 └────────▶ Google Routes API (route proxy)
   │
   ├── Cloud Functions v2 (auth/Firestore triggers, scheduled jobs) ──▶ FCM push / Cloud Tasks
   └── Firebase App Check (Play Integrity)
```

- **Identity:** Firebase Auth UID is the only user ID.
- **Backend:** one stateless **Cloud Run** service (Node 22 + TypeScript) exposing `/v1/*` REST + `/webhooks/razorpay`; Firebase Functions v2 for event/scheduled triggers and optional callables.
- **Data:** **Firestore** (regional `asia-south1`, Mumbai) for users, profiles, tasks, jobs, applications, payments, payouts, ledger, audit; **Cloud Storage** for files; **FCM** for push.
- **Payments:** task is created `PENDING_PAYMENT` → Razorpay order created server-side → verified by HMAC + Razorpay API + webhook (idempotent) → task becomes `ACTIVE` (funded) → worker works → customer confirms/auto-confirm → payout via Razorpay Route or RazorpayX Payouts → ledger.
- **Scale:** 50,000 registered / ~10,000 DAU / ~2,000 peak concurrent / 100–300 peak RPS is **small** for this stack. Expected infra cost at launch: roughly **US$60–$250/month** (₹5k–₹20k) excluding Razorpay fees, Maps, Groq tokens and SMS OTP — verify with the GCP pricing calculator after load testing.
- **Timeline (indicative):** 8–12 weeks for a small team from today to production, overlapping the 14-day Play closed-testing clock with late hardening.

> **Note on the current payment flow:** code and docs disagree in places. This document describes the **actual current code** (payment after a worker accepts, before the worker can start) and then recommends moving to **escrow-at-posting** in the target design.

---

## 1. Goals, scope and assumptions

### 1.1 Actors

| Actor | Description | Main jobs |
|-------|-------------|-----------|
| **Worker** | Local service professional (plumber, electrician, carpenter, cleaner, delivery, other) | Discover nearby open tasks, accept, travel, start, share location, complete, get paid |
| **Employer / Customer** | Household or business that posts tasks/jobs | Post task or job, fund/pay, track worker, confirm completion, review/rate |
| **Admin (internal)** | Operations team | Verify employers/workers, resolve disputes, issue refunds, retry payouts, moderate reports |
| **System** | Payment gateway, maps, AI, push, schedulers | Payment capture, route calculation, AI chat, reminders, auto-confirm, reconciliation |

### 1.2 Functional scope (MVP for Play Store)

- Email/password + **phone OTP** + Google sign-in; role selection and switching.
- Post one-time gig (title, description, category, fixed payout, area/geo) or job opening (salary, type, mode, vacancies, skills).
- Browse/recommend nearby gigs; accept, start, complete; customer confirms completion; live map + route while in progress.
- Razorpay payment (UPI/cards/netbanking/wallet) with server-side verification; refunds/cancellations; worker payouts.
- Job applications (apply, withdraw, shortlist/reject/hire).
- Saved items, notifications (in-app inbox + push), reviews, reports.
- Rozgar AI assistant (Groq via server proxy, rate limited, en/hi/mr).
- Account deletion, privacy policy, terms, refund policy, support contact.

### 1.3 Out of scope for v1 (explicitly deferred)

In-app chat, background location tracking, subscriptions/paid boosts, multi-city expansion features, web admin self-service (internal console is enough), iOS launch (Android first), loyalty/referrals, in-app digital goods (which would require Google Play Billing).

### 1.4 50,000-user planning assumptions

| Metric | Assumption | Notes |
|--------|-----------|-------|
| Registered users | 50,000 | total accounts |
| MAU | ~40% → 20,000 | early-stage marketplace |
| DAU | ~20% of MAU → **10,000** (planning) | 4k–10k range; design for 10k |
| Peak concurrent sessions | ~10–15% of DAU → **1,000–1,500** (plan for 2,000) | lunch/evening peaks |
| API requests / active user / day | 10–20 | reads dominate |
| Average RPS | 2–5 | 100k–200k req/day |
| Peak RPS target (burst 20–30×) | **60–150** → load-test to **300 RPS** | headroom for marketing spikes |
| Active tracked tasks at peak | 100–300 | location write every 10–15 s → 10–30 writes/s |
| Payment orders | 500–2,000 / day | peaks ~1–2 RPS |
| Push notifications | 5–10 / user / day → 50k–100k / day | FCM is free |
| Data volume | 50k users ≈ tens of MB; with 3 yrs of tasks/events ≈ 1–5 GB | trivial for Firestore/Storage |
| Availability target | 99.9% monthly (~43 min downtime) | see §4.9 SLOs |

> **Key insight:** 50,000 users is **not** a hard scaling problem for a managed stack — it is a correctness, security, payments and operations problem. Get one real backend and payment/payout integrity right; scale headroom comes almost for free.

---

## 2. Current architecture (as-is)

### 2.1 Context diagram

```mermaid
flowchart LR
  subgraph Device["Android device (Expo dev build / Expo Go)"]
    UI["Screens\nOnboarding · WorkerTabs · EmployerTabs\nPostGig · GigMap · Assistant"]
    State["AppContext\n(auth, lists, catalogs, prefs)"]
    API["api.ts\nREST + Bearer token\n(SecureStore)"]
    FBA["firebaseAuth.ts\nFirebase JS SDK"]
    GP["gigPayments.ts\nFirebase JS SDK + callables"]
    UI --> State
    State --> API
    State --> FBA
    State --> GP
  end

  subgraph LAN["Developer PC / LAN"]
    Mock["backend/server.js\nnode:http in-memory mock\n:3001 (0.0.0.0)"]
  end

  subgraph Firebase["Firebase project"]
    Auth["Firebase Auth\n(email/password, Google helper)"]
    RTDB["Realtime Database\ngigs · gigLocations\ngigLocations TTL rules"]
    FN["Cloud Functions v2\nasia-south1\npayment · lifecycle · AI · route"]
  end

  RZP["Razorpay API + Checkout SDK"]
  Groq["Groq API"]
  Routes["Google Routes API"]
  Maps["Google Maps SDK"]

  API -- "HTTP (LAN IP)" --> Mock
  FBA --> Auth
  GP --> RTDB
  GP -- "https callable" --> FN
  UI -- "native checkout" --> RZP
  FN --> RTDB
  FN --> RZP
  FN --> Groq
  FN --> Routes
  UI --> Maps
```

### 2.2 Frontend (client)

| Layer | Files | What it does today |
|-------|-------|--------------------|
| Runtime | Expo SDK ~58, React Native 0.88, React 19.3, TypeScript 6 (strict), `react-native-web` | Android-first; dev-client scripts (`expo start --dev-client`); EAS profiles in `eas.json` |
| Navigation | `App.tsx` (native stack, role-based root), `WorkerScreens.tsx` (5 bottom tabs: Nearby, MyGigs, Map, Saved, Profile), `EmployerScreens.tsx` (EmployerTabs), `PostGigScreen`, `GigMapScreen`, `AssistantScreen` | `initialRouteName` chosen from `role`; `AppErrorBoundary` wraps app |
| State | `src/state/AppContext.tsx` (579 lines) | Single React context: `currentUser`, `role`, `gigs`, `jobs`, `applications`, `savedIds`, catalogs, `workerProfile`, `employerProfile`, notifications, work history, UI prefs in AsyncStorage; `syncFromApi()` loads everything in parallel (REST + Firebase + RTDB) |
| REST client | `src/services/api.ts` (424 lines) | `resolveApiBaseUrl()`: `EXPO_PUBLIC_API_URL` → Expo host LAN `http://<host>:3001/api` → Android emulator `10.0.2.2:3001` → localhost. Bearer token in SecureStore (`rojgar_saathi_auth_token_v1`). No timeout, retry, abort or runtime schema validation. |
| Firebase auth | `src/services/firebaseAuth.ts` | Firebase JS SDK v13 initialized from `Constants.expoConfig.extra.firebase` (built by `app.config.js` from local `google-services.json`). Email/password + `ensureFirebaseEmailSession` (called from `Onboarding.tsx` right after REST login/register). Google helper exists but is **not wired** into the login screen. `signOutUser()` on logout. |
| Gigs / payments | `src/services/gigPayments.ts` | RTDB reads/writes (`createPaymentGigRecord`, `fetchFirebaseGigs`, `fetchGigPaymentStatus`); callables `acceptGigTask`, `startGigTask`, `completeGigTask`, `confirmGigCompletion`, `createGigPaymentOrder`, `verifyGigPayment`. |
| Routes | `src/services/gigRoutes.ts` | `getGigRoute()` calls REST `GET /local-work/requests/:id/route` (not implemented in mock) and decodes the polyline; falls back to straight-line. |
| AI | `src/screens/AssistantScreen.tsx` (uses REST `/ai/sessions*`), `src/services/rozgarAssistant.ts` (callable, **unused**) | Split/wrong wiring. |
| Local logic | `src/services/recommendations.ts` + test | Client-side score of open gigs by skill match (55), proximity (30%), payout (15%). |
| UI kit | `src/components/ui.tsx`, `src/components/gigs.tsx`, `src/theme.ts` | Custom primitives (`Page`, `Card`, `Input`, `PrimaryButton`, `Badge`, `GigCard`, `LiveGigMap`), teal/green theme. |
| i18n | `src/i18n.ts`, `src/locales/{en,hi,mr}.json` (308 keys each), `src/locales/data/gigs.ts` | react-i18next; models/mappers for `Gig`, `JobListing`, `ApiWorkRequest`, `ApiJob`, `coordinatesForArea`. |

### 2.3 Backend components

| Component | Location | Reality |
|-----------|----------|---------|
| **Mock REST API** | `backend/server.js` (166 lines, plain `node:http`, port 3001, binds `0.0.0.0`, CORS `*`) | In-memory `Map`s for users, tokens, gigs. Passwords hashed with `scryptSync` + per-user salt and compared with `timingSafeEqual` (good). Tokens are random 32-byte hex (in memory). Implements only a subset of routes (Appendix C). State is lost on restart. No HTTPS, no rate limiting, no validation library. |
| **Firebase Cloud Functions** | `backend/src/index.ts` (681 lines, Node 22, `firebase-functions` v7, region `asia-south1`) | 7 callables + 1 HTTP webhook; Firebase Admin SDK; uses RTDB Admin SDK; calls Razorpay REST, Groq, Google Routes. |
| **RTDB security rules** | `database.rules.json` (74 lines) | Default deny; query-scoped reads; create-only client writes for `gigs`; field validation; `payment` immutable from clients; `gigLocations` participant-only with 2-minute freshness. |
| **Firebase config** | `firebase.json` | Database rules + Functions source `backend` (runtime nodejs22, predeploy build) + emulators (auth 9099, database 9000). No Hosting, Storage, Firestore or App Check config. |
| **Build config** | `app.json`, `app.config.js`, `eas.json` | Package/bundle `com.rojgarsatthii.app`, version 1.0.0, plugins: `expo-secure-store`, `expo-location`, `expo-status-bar`. `app.config.js` reads `google-services.json` at build time and injects `extra.firebase` (apiKey, appId, authDomain, projectId, Google client IDs, databaseURL); Maps keys from `GOOGLE_MAPS_ANDROID_API_KEY` / `GOOGLE_MAPS_IOS_API_KEY`. EAS: `development` (dev client), `preview` (internal), `production` (autoIncrement), `submit.production`. |
| **Tests** | `src/services/recommendations.test.ts` (vitest, 2 tests), `backend/test/razorpaySecurity.node.js` (node:test, 3 tests) | All pass. No integration/E2E/rules/load tests. No CI. |

### 2.4 Cloud Functions inventory (current)

| Function | Type | Auth / validation | Behaviour | maxInstances |
|----------|------|-------------------|-----------|--------------|
| `createGigPaymentOrder` | callable | Auth required; gig owned by caller, `status === 'accepted'`, payout > 0 → paise | Transaction on `gigs/{id}/payment`: `creating` lease (5 min) → Razorpay `POST /orders` (INR, receipt `gig_<uuid>`, notes.gigId) → `pending` with `orderId`/`amountPaise`. Returns existing `pending` order for same amount; rejects if `paid`; stale `creating` lease can be retried; cleans up on failure. | 5 |
| `verifyGigPayment` | callable | Auth; strict regex on `order_*`, `pay_*`, 64-hex signature | Checks saved payment `pending`, order and amount match; HMAC-SHA256 `orderId|paymentId` with `RAZORPAY_KEY_SECRET` (`timingSafeEqual`); fetches payment from Razorpay; checks id/order/amount/currency; captures if `authorized`; requires `captured`; transaction `pending → paid` (`paymentId`, `paidAt`); idempotent if already paid with same paymentId. | 5 |
| `razorpayPaymentWebhook` | HTTP `onRequest` | Raw-body HMAC `x-razorpay-signature` with `RAZORPAY_WEBHOOK_SECRET` | Only handles `payment.captured`. Validates entity; finds gig by `payment/orderId` (expects exactly 1); idempotent if already paid with same paymentId; transaction `pending → paid`; returns 200/400/401/404/409. Ignores all other events with 200 `{ignored:true}`. | 10 |
| `acceptGigTask` | callable | Auth | RTDB transaction: `open → accepted`, sets `workerUid`, `acceptedAt`; rejects own task; idempotent for same worker; otherwise `already-exists`. | 10 |
| `startGigTask` | callable | Auth | Transaction: caller must be `workerUid`, status `accepted`, **and `payment.status === 'paid'`** → `in_progress`, `startedAt`. | 10 |
| `completeGigTask` | callable | Auth | Transaction: caller is `workerUid`, `in_progress → completed`, `completedAt`. | 10 |
| `confirmGigCompletion` | callable | Auth | Transaction: caller is `customerUid`, status `completed`, not yet confirmed → sets `completionConfirmedAt` and `payoutRecord: {status:'eligible', eligibleAt}`. **No money is moved.** | 10 |
| `chatWithRozgarAssistant` | callable | Auth; message ≤ 2000 chars; language en/hi/mr; history ≤ 10 entries | Rate limit 10 req/min/uid via RTDB transaction (`assistantRateLimits/{uid}`); calls Groq `openai/gpt-oss-20b` (max 512 completion tokens); returns `{reply}`. Never exposes API key. | 10 |
| `getGigRoute` | callable | Auth; participant only; gig `in_progress`; `gigLocations/{gigId}` exists, worker match, updated < 120 s | Rate limit 1 req/15 s per gig (`gigRouteRateLimits/{gigId}`); Google Routes API `computeRoutes` (DRIVE, TRAFFIC_AWARE); returns `encodedPolyline`, `distanceMeters`, `durationSeconds`. **Not called by the current client.** | default |

**Secrets (Secret Manager, `defineSecret`):** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `GROQ_API_KEY`, `GOOGLE_ROUTES_API_KEY`. Keys never reach the app.

### 2.5 Data storage today

**A. Realtime Database (Firebase)**

```
gigs/{gigId}
  id, title, description, area, customer, customerUid, workerUid?, workerId?,
  payout, category, distanceKm, etaMinutes, latitude, longitude,
  status: 'open' | 'accepted' | 'in_progress' | 'completed',
  createdAt, acceptedAt?, startedAt?, completedAt?, completionConfirmedAt?,
  payment: {
    status: 'creating' | 'pending' | 'paid',
    orderId?, paymentId?, amountPaise?, currency?, createdAt?, paidAt?, requestId?
  } | absent,
  payoutRecord: { status: 'eligible', eligibleAt } | absent

gigLocations/{gigId}     ← rules exist, but no client writer was found
  { workerUid, latitude, longitude, updatedAt }

assistantRateLimits/{uid}   ← functions only
gigRouteRateLimits/{gigId}  ← functions only
```

Rules summary (`database.rules.json`):
- Root read/write denied; clients need auth.
- `gigs` indexed on `status`, `customerUid`, `workerUid`; read allowed only for open-gig queries, own customer query, own worker query, or single gig if open/participant.
- Create allowed only by the customer with `status: 'open'`, no `workerUid`, and all required typed fields; validated `payout > 0`, valid category, lat/lng ranges.
- Client **updates to gigs are blocked** (`!data.exists()` on `.write`) — lifecycle/payment updates happen only through Cloud Functions (Admin SDK). `payment` is also explicitly immutable from clients.
- `gigLocations`: read/write only by participants; worker must be in progress; readers only if `updatedAt > now - 120000`.
- `assistantRateLimits` / `gigRouteRateLimits`: default deny (functions only).

**B. Mock REST server (in-memory)**

`users` (`_id` random hex, email, scrypt hash, role, roles, language…), `tokens` (token → userId), `gigs` (Mongo-style shape: `_id`, `employerId`, `employerUserId`, `serviceCategoryId`, `categorySlug`, `budget{min,max}`, `workLocation{address}`, `status: open|assigned|in_progress|completed`, …). Everything disappears on restart.

### 2.6 Authentication & identity flow today (dual identity — important)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant App as Expo app
  participant API as Mock REST API
  participant FA as Firebase Auth

  U->>App: Register / Login (email + password)
  App->>API: POST /auth/register | /auth/login
  API-->>App: { user{ _id, ... }, token }   (token stored in SecureStore)
  App->>FA: ensureFirebaseEmailSession(email, password)
  FA-->>App: Firebase user (uid)
  App->>App: completeAuthSession(user, token, role)
  Note over App: authUid = user._id (REST id)\nFirebase session restored separately by SDK
```

- The app has **two independent sessions**: a REST bearer token (mock server) and a Firebase Auth session.
- `AppContext.authUid` = REST `_id`; every RTDB rule and Cloud Function compares `auth.uid` = **Firebase UID**.
- `createPaymentGigRecord()` stores `customerUid = Firebase UID`; REST-created gigs carry `employerUserId = REST _id`. The client merges both lists and hides duplicates by `id`.
- Consequence: ownership checks that compare `gig.customerUid === authUid` (e.g. worker "your task" state) are unreliable; any production record must use one ID.
- Since the mock has no persistent data, **there is no production data to migrate** — unify identities before launch rather than migrating later.
- `ensureFirebaseEmailSession` also adds a second auth call per login (source of earlier `auth/too-many-requests` issues when credentials are re-entered repeatedly).

### 2.7 Task lifecycle & payment flow today

```mermaid
stateDiagram-v2
  [*] --> open: employer posts task\n(REST mock + RTDB mirror)
  open --> accepted: worker accepts\nacceptGigTask transaction
  accepted --> accepted: payment pending → paid\ncreateGigPaymentOrder → verifyGigPayment / webhook
  accepted --> in_progress: worker starts\nstartGigTask (requires payment=paid)
  in_progress --> completed: worker completes\ncompleteGigTask
  completed --> confirmed: customer confirms\nconfirmGigCompletion → payoutRecord.eligible
```

Step by step (as coded today):
1. **Post task:** `PostGigScreen` validates title/description/area/payout (integer ≥ 1) → `publishGig` → `POST /local-work/requests` (mock creates in-memory gig) → `createPaymentGigRecord` writes a mirror doc to RTDB `gigs/{id}` with `status: 'open'`, `customerUid: Firebase uid`.
2. **Accept:** worker taps accept → callable `acceptGigTask` (RTDB tx) → REST mirror `/accept` (best effort; failures logged, Firebase treated as authoritative) → `syncFromApi`.
3. **Pay:** customer's Employer tab shows **Pay Now** for accepted unpaid gigs → `createGigPaymentOrder` → `react-native-razorpay` native checkout (blocked in Expo Go/web with an alert) → `verifyGigPayment` → customer UI shows paid.
4. **Start:** worker starts only when `payment.status === 'paid'` (enforced in `startGigTask` tx). Server/REST mirror `/start` does not check payment.
5. **Complete:** worker marks complete (`completeGigTask`).
6. **Confirm:** customer confirms (`confirmGigCompletion`) → `payoutRecord = { status: 'eligible' }`. **No transfer/payout occurs.** The payout is "eligible" only.
7. **Job openings:** `publishJobListing` → REST `POST /jobs` (not implemented in the mock; fails today) → draft if employer unverified, active otherwise. Applications similarly depend on unimplemented REST routes.

Payment hardening already present (keep it): order creation reservation transaction, server-side amount from task payout, HMAC signature verification with `timingSafeEqual`, independent Razorpay API verification, auto-capture of `authorized` payments, idempotent verification and webhook, webhook raw-body signature check, single matching gig lookup, secrets in Secret Manager.

### 2.8 External services

| Service | Used for | Where key lives |
|---------|----------|-----------------|
| Firebase Auth | Email/password today; Google helper (native module) | Public Firebase config via `google-services.json` |
| Firebase Realtime Database | Gigs (mirror/system for lifecycle), gigLocations, rate limits | Rules in `database.rules.json`; URL from `google-services.json` |
| Firebase Cloud Functions v2 | Payments, lifecycle, AI, route | Secrets in Secret Manager |
| Razorpay | Order creation + native checkout + verification + webhook | `RAZORPAY_KEY_ID`/`KEY_SECRET`/`WEBHOOK_SECRET` (functions); key ID returned per order to client |
| Groq | `openai/gpt-oss-20b` chat completions | `GROQ_API_KEY` (functions) |
| Google Routes API | Road route worker → task | `GOOGLE_ROUTES_API_KEY` (functions) |
| Google Maps SDK | Native map rendering | `GOOGLE_MAPS_ANDROID_API_KEY` / `GOOGLE_MAPS_IOS_API_KEY` at build time (restricted) |
| Google Sign-In | Native Google auth | Google client IDs from `google-services.json` |

### 2.9 Verified working vs missing / broken (inspection on 25 Dec 2026)

**Working**
- TypeScript compiles cleanly (`npx tsc --noEmit` → 0 errors); existing tests pass (vitest 2/2, backend 3/3).
- Register/login against mock server (in-memory) works on the LAN; API health, catalog basics, gig posting/browse/accept/start/complete against the mock.
- RTDB rules and validation; payment order creation/verification core; webhook signature check; lifecycle transactions; `startGigTask` payment gate.
- AI Cloud Function and route Cloud Function logic exist and are reasonably defensive.
- EAS profiles, package name, Expo config plugin for location/secure store, local `google-services.json` pipeline.

**Missing / not wired**
- REST endpoints for jobs, applications, profiles, saved items, preferences, notifications, work history, reviews, reports, AI sessions, role switch, route (see Appendix C).
- `gigLocations` writer + callable `getGigRoute` wiring; route endpoint server-side.
- `AssistantScreen` → `chatWithRozgarAssistant` (currently REST).
- Actual worker payout/transfer; refunds; failed/cancelled payment UX and state; webhook handling for anything except `payment.captured`.
- Push notifications (FCM), in-app messaging/chat, admin console, KYC/verification flows, account deletion.
- Production deployment (HTTPS domain), monitoring, crash reporting, analytics, CI/CD, E2E tests, rules tests.
- Play Store legal/compliance assets.

---

## 3. Gap analysis for Play Store launch + 50,000 users

Priority: **P0 = cannot launch**, **P1 = launch with high risk / fix before scale**, **P2 = improve after launch**.

| Area | Current state | Impact | Fix in target design | Priority |
|------|---------------|--------|----------------------|----------|
| Production backend | In-memory mock on LAN IP, HTTP | App unusable outside the office Wi-Fi; data loss; rejected by Play review/real users | Deploy `api` on Cloud Run behind HTTPS; remove mock from release path; env-driven API URL | P0 |
| Data integrity / single source of truth | REST mock + RTDB merged client-side | Duplicate/missing tasks, inconsistent statuses, lost updates | Firestore as the only system of record; all writes via API/Admin SDK transactions | P0 |
| Identity | REST `_id` vs Firebase UID; two sessions | Broken ownership checks, security gaps, confusing errors | Firebase UID everywhere; ID token verified by API; single session; `users/{uid}` doc | P0 |
| Missing REST endpoints | ~23 of 37 client calls absent in mock | Jobs, applications, profiles, saved, notifications, reviews, reports, AI tabs do nothing | Full `/v1` API on Cloud Run + Firestore | P0 |
| Payments: completion/refunds/failures | Only capture + verify; ignore other webhook events; no refunds; payment after acceptance | Customers can be charged with no clean reversal path; workers distrust unfunded tasks; disputes unmanageable | Escrow-at-posting (`PENDING_PAYMENT → ACTIVE` on verified capture); refunds; handle failed/cancelled/refunded/dispute events; ledger | P0 |
| Worker payouts | `payoutRecord.status = 'eligible'` only | Workers never receive money; core promise broken | Razorpay Route or RazorpayX Payouts + linked accounts + payout state machine + ledger + reconciliation | P0 |
| Payment client path | Razorpay checkout only on native dev/prod build; alert in Expo Go/web | Fine for production build; document it; test on real device | Keep `react-native-razorpay`; EAS production AAB; verify ProGuard rules; test live with ₹1 | P0 (test) |
| Legal / Play compliance | No privacy policy, terms, refund policy, deletion flow, Data Safety | Play Console rejection; DPDP/consumer-law exposure | Host legal pages + in-app links; account deletion; Data Safety; Play Console checklist (§6) | P0 |
| Auth UX | Only email/password; Google helper unwired; no password reset; no phone OTP | Poor conversion for Indian blue-collar workers; weak account recovery | Phone OTP primary + optional email/Google; password reset; App Check/Play Integrity | P1 |
| Live map | No `gigLocations` writer; route endpoint missing in mock; callable unused | Map/live tracking doesn't work in production | API location endpoint (throttled, TTL) + route endpoint or callable; foreground location only at launch | P1 |
| AI assistant | Screen calls non-existent REST endpoints | Assistant broken | Wire `AssistantScreen` to `chatWithRozgarAssistant` (or `/v1/ai/chat`); rate limits, budget caps, disclaimer | P1 |
| Notifications | None | Users miss accept/payment/completion events; hurts retention and dispute resolution | FCM push + Firestore notification inbox + device token registry | P1 |
| Trust & safety | Only a report API stub; no admin tools, no verification | Fraud/abuse/refunds handled manually via DB edits; risky | Admin console (verification, disputes, refunds, payout retries, report queue); reviews after completion; phone/ID verification | P1 |
| Observability | `console.*` only | Can't see outages or payment failures; slow incident response | Structured logs, dashboards, alerts, Sentry + Error Reporting, uptime checks, analytics funnel | P1 |
| Security hardening | No App Check, no API rate limits, CORS `*`, no input schema, no account lockout, mock uses HTTP | Abuse, scraping, OTP/payment spam, credential stuffing | App Check + Play Integrity, per-uid/IP rate limits, zod validation, CORS allowlist, Helmet, secret hygiene, audit log | P1 |
| CI/CD & tests | 5 unit tests, no CI, no rules/E2E/load tests | Regressions likely; payment bugs reach users | GitHub Actions gates; emulator rules tests; Maestro E2E; k6 load test; staged rollout | P1 |
| Scale tuning | Functions `maxInstances` 5–10; no min instances; client loads all lists | Cold starts ~2–5 s; throttling/errors during bursts | Cloud Run autoscaling (min 1, max 30) + Firestore; pagination; caching; load test to 300 RPS | P1 |
| Jobs / applications depth | Mock missing; UI mostly there | Jobs track non-functional | Complete API + tests | P1 |
| Backups / DR | None | Data loss risk | Firestore PITR + daily export to GCS + restore drill; runbook | P1 |
| Analytics | None | Can't measure funnel (post → pay → accept → complete) | Firebase Analytics/GA4 events or BigQuery export | P2 |
| Cost guardrails | None | Surprise bills from maps/AI/Razorpay/OTP | Budget alerts, quotas, per-user rate limits, caching | P2 |
| Chat/voice | None | Not required for v1 | Out of scope; contact via phone/deep link | P2 |
| Brand & store presence | Repo says "Rojgar Satthii", workspace says "Qythera AI Rojgar" | Confusing store listing / package name is permanent | Decide brand before first upload; package `com.rojgarsatthii.app` is permanent after first release | P1 |

**What breaks first at 50k (and the mitigation):**
1. **Cold starts / function concurrency** (current `maxInstances: 5–10`, no `minInstances`) → move API to Cloud Run with `min-instances=1`, `max-instances=30`; keep functions warm only where needed.
2. **Unbounded client loading** (`limit=50`, reload-all on every mutation, no caching) → paginate + TanStack Query cache + server-side filtering.
3. **Firestore cost / hot documents** (read-heavy screens, rate-limit counters) → query limits, cursor pagination, short caches, per-user sharded counters or Redis for hot counters.
4. **External quotas** (Razorpay, Groq, Routes, SMS OTP) → retries with backoff, timeouts, circuit breaker, quota alerts, per-user limits.
5. **Support load from payment disputes** → admin console, clear cancel/refund policy, notification trail.

---

## 4. Recommended target architecture (to-be)

### 4.1 Design principles

1. **One backend, one database, one identity.** No client-side merging of two stores; Firebase UID is the only user key.
2. **Server is the source of truth for money and state.** Clients request transitions; server validates role, ownership, current state, amount and idempotency in a transaction.
3. **Stateless API on managed infrastructure.** Cloud Run + managed Firebase/GCP services — no servers to patch; region `asia-south1` (Mumbai) for latency and India data residency.
4. **Deny by default.** Firestore/Storage rules deny direct client writes (except narrow safe reads if needed); clients use the API; admin operations require an `admin` custom claim.
5. **Idempotent everywhere it matters.** Payment order creation, verification, webhooks, payout release, task transitions.
6. **Observable and reversible.** Every state change is auditable; every release can be halted (staged rollout / feature flags); backups tested.
7. **Boring, mainstream technology** the team already knows: TypeScript end-to-end, Firebase, Razorpay, Google Maps, Groq.

### 4.2 Target architecture diagram

```mermaid
flowchart TB
  subgraph Client["Expo React Native app (Android, EAS production build)"]
    Screens["Screens + React Navigation"]
    Query["TanStack Query cache\n+ AppContext (session/UI)"]
    AuthSDK["Firebase Auth SDK\n(Phone OTP · Google · Email)"]
    APIsdk["API client (fetch)\nAuthorization: Bearer <ID token>"]
    RzpSDK["react-native-razorpay\nCheckout"]
    MapsSDK["react-native-maps +\nexpo-location (foreground)"]
    FCMClient["expo-notifications / FCM"]
    AppCheck["Firebase App Check\n(Play Integrity)"]
    Sentry["Sentry / Crash reporting"]
    Screens --> Query
    Query --> APIsdk
    Query --> AuthSDK
    Screens --> RzpSDK
    Screens --> MapsSDK
    Query --> FCMClient
  end

  subgraph Edge["Google Cloud (asia-south1)"]
    LB["HTTPS load balancer + managed TLS\napi.<domain>  (Cloud Armor optional)"]
    API["Cloud Run: api\nNode 22 · TS · Fastify/Express\nmin 1 / max 30 instances\n/v1/*  +  /webhooks/razorpay"]
    FN["Cloud Functions v2\nbeforeUserCreated · Firestore triggers\nscheduled jobs · AI callable (optional)"]
    Sched["Cloud Scheduler\n+ Cloud Tasks"]
    FS[("Firestore Native\nusers · tasks · jobs · payments\npayouts · ledger · events")]
    GCS[("Cloud Storage\nprofile/task media · KYC (restricted)")]
    SM["Secret Manager\nRazorpay · Groq · Routes keys"]
    Logs["Cloud Logging · Monitoring\nError Reporting · Trace"]
    BigQuery[("BigQuery (optional)\nanalytics export")]
  end

  subgraph External["External providers"]
    RZP["Razorpay\nOrders · Checkout · Route/Payouts · Webhooks"]
    Maps["Google Maps SDK"]
    Routes["Google Routes API"]
    Groq["Groq Chat Completions"]
    FCM["Firebase Cloud Messaging"]
    SMS["Firebase Phone Auth (SMS)"]
  end

  APIsdk -- "HTTPS JSON" --> LB --> API
  AuthSDK -> SMS
  RzpSDK -> RZP
  MapsSDK -> Maps
  API -- "Admin SDK (transactions)" --> FS
  API --> GCS
  API --> SM
  API -- "Orders · Payouts · verify" --> RZP
  API --> Routes
  API --> Groq
  API --> Logs
  FN --> FS
  FN --> FCM
  FN --> Groq
  Sched --> FN
  Sched -- "OIDC" --> API
  RZP -- "signed webhooks" --> API
  FS -- "export" --> BigQuery
  AppCheck -. "attestation tokens" .-> API
  Sentry -.-> Logs
```

### 4.3 Technology decisions

| Concern | Recommendation | Why | Alternative considered |
|---------|----------------|-----|------------------------|
| Mobile runtime | Keep **Expo SDK 58 + RN + TypeScript**, EAS Builds (`development` dev-client, `preview` internal, `production` release AAB); no Expo Go for release or payment testing | Existing codebase; dev client already required by Razorpay/Google Sign-In; EAS handles signing/versioning | Bare RN (more native work, no benefit) |
| Server state on client | **TanStack Query** for API data + small AppContext for session/role/preferences; remove "load everything on every mutation" | Cache, dedupe, retries, optimistic updates, pagination | Keep AppContext (simpler now, but refetch-heavy) |
| Auth | **Firebase Auth**: Phone OTP (primary for workers), Google, Email/password; custom claims `admin`; App Check/Play Integrity | Phone OTP is expected by Indian workers; Firebase gives verified ID tokens that server can check offline | Auth0/Clerk (extra cost/complexity), custom auth (don't) |
| API hosting | **Cloud Run** single service `api` (Node 22, TS, Fastify or Express, Docker, min 1 / max 30, 1 vCPU / 512 MiB–1 GiB, concurrency 40–80) behind HTTPS LB | Cheapest predictable scale at steady RPS, no cold starts with min 1, easy autoscaling, full Node ecosystem, streaming/logging native | Firebase Functions v2 `onRequest` for whole API (fine, but lower control over cold start/concurrency); App Engine (older) |
| API style | REST `/v1` JSON, envelope `{ success, data, error:{code,message,details?}, requestId }`; callables only where already useful | Matches existing `api.ts` shape; easy to test with curl/k6; works for web later | GraphQL (overkill), tRPC (tight coupling, less tooling for mobile/load tests) |
| System of record | **Firestore Native** (regional `asia-south1`) with composite indexes, transactions, PITR | Managed, scales to 50k trivially, fits existing Firebase footprint; good for docs/lists/state; India region | Realtime Database (fine for small data but weaker querying/geo; keep out of target), Cloud SQL Postgres + PostGIS (strong for relational/geo; see §4.12) |
| Live location | API write endpoint `POST /v1/tasks/{id}/location` (throttled 1/10–15 s) → Firestore `taskLocations/{taskId}` with `expiresAt` TTL; listeners restricted or polled | One auth path; no RTDB dependency; TTL cleanup; tiny volume | RTDB `gigLocations` (existing rules/functions; keep temporarily if you want) |
| Files / KYC | **Cloud Storage** private buckets; signed URLs; KYC docs in separate bucket with least-privilege IAM | Standard, cheap, audit-friendly | — |
| Async / scheduled | **Cloud Tasks** (retries, payout release, webhook side-effects) + **Cloud Scheduler** (auto-confirm, expiry, reconciliation) calling internal OIDC-protected endpoints | Reliable retries/backoff without blocking requests | Pub/Sub + Functions (also fine; add when event fan-out grows) |
| Payments | **Razorpay Orders + Checkout SDK**, server-driven amounts, HMAC + API + webhook verification, idempotent ledger | Already integrated in Functions; industry standard in India | Cashfree/PhonePe (re-evaluate only if Razorpay onboarding/commercials are a problem) |
| Worker payouts | **Razorpay Route** (split settlement to worker linked accounts) or **RazorpayX Payouts** (bank/UPI transfers) — decide with Razorpay + CA | Actual money movement + KYC/compliance; supports UPI/bank rails | Manual bank transfers (not viable at scale), Payoneer/Wise (not India-first) |
| Push | **FCM** via `expo-notifications` (or `@react-native-firebase/messaging`) + server token registry | Free, reliable, Android-native | OneSignal (fine but unnecessary) |
| AI | Keep **Groq** `openai/gpt-oss-20b` behind server proxy with per-user rate limit + monthly budget cap; optional fallback provider | Existing function; server-side key; cheap | Gemini/OpenAI (fallback only) |
| Maps/routes | Google Maps SDK with restricted keys; **Routes API** called server-side with caching (round origin to ~100 m, cache 15–30 s) | Keys protected; cost controlled | OSRM/Mapbox (not needed) |
| Observability | Cloud Logging/Monitoring/Error Reporting (backend) + **Sentry** RN (frontend) + Firebase Analytics funnel | Fast outage/regression detection | Datadog (costlier) |
| CI/CD | GitHub Actions → tests → build Docker image → deploy Cloud Run staging → smoke → manual approval → prod; EAS Build for app; Firebase rules/indexes deploy | Repeatable, safe releases | Manual deploys (risky) |
| Analytics | Firebase Analytics (client) + Firestore → BigQuery export for funnel/ops | Answers "where do users drop off" | Custom analytics (reinventing) |

### 4.4 Data model (target, Firestore)

All money is stored as **integer paise** (`amountPaise`, `payoutPaise`) to avoid floating-point errors. All timestamps are `Timestamp` + optional numeric epoch for TTL (`expiresAt`).

| Collection / doc | Key fields | Notes |
|------------------|-----------|-------|
| `users/{uid}` | `fullName`, `email?`, `phone?`, `photoUrl?`, `roles: ('worker'\|'employer')[]`, `activeRole`, `preferredLanguage`, `status ('active'\|'suspended'\|'deleted')`, `isPhoneVerified`, `createdAt`, `updatedAt`, `deletedAt?` | `uid` = Firebase UID. Created by `beforeUserCreated` blocking function / first `/v1/me` call. No secrets here. |
| `workerProfiles/{uid}` | `skills: string[]`, `experienceYears`, `dailyWagePaise?`, `availability`, `serviceRadiusKm`, `cityId`, `location: GeoPoint`, `geohash`, `verificationStatus ('unverified'\|'pending'\|'verified'\|'rejected')`, `ratingAvg`, `ratingCount`, `completedTasks`, `cancelledTasks`, `createdAt`, `updatedAt` | Skills reference `catalogs/skills`. |
| `employerProfiles/{uid}` | `companyName`, `description`, `industry`, `verificationStatus`, `ratingAvg`, `ratingCount`, `tasksPosted`, `createdAt`, `updatedAt` | Active job publishing requires `verificationStatus == 'verified'` (existing rule). |
| `tasks/{taskId}` (gigs) | `customerUid`, `customerName`, `title`, `description`, `categoryId`, `categorySlug`, `payoutPaise`, `currency:'INR'`, `area`, `address`, `location: GeoPoint`, `geohash`, `status` (see §4.5), `paymentStatus`, `paymentId?`, `assignedWorkerUid?`, `workerName?`, `acceptedAt?`, `startedAt?`, `completedAt?`, `autoConfirmAt?`, `confirmedAt?`, `cancelledAt?`, `cancelReason?`, `payoutId?`, `version`, `createdAt`, `updatedAt` | Server-only writes. Subcollection `tasks/{id}/events/{eventId}` = append-only audit trail (actor, from, to, at, metadata). |
| `taskLocations/{taskId}` | `workerUid`, `location: GeoPoint`, `updatedAt`, `expiresAt` (TTL +2 min) | Written only while task `IN_PROGRESS` by assigned worker, throttled. |
| `jobs/{jobId}` | `employerUid`, `companyName`, `title`, `description`, `categoryId`, `locationId`, `locationName`, `requiredSkillIds: string[]`, `jobType`, `workMode`, `experienceRequired`, `salaryMinPaise`, `salaryMaxPaise`, `salaryPeriod`, `vacancies`, `status ('draft'\|'active'\|'closed')`, `createdAt`, `updatedAt`, `expiresAt?` | Active only for verified employers. |
| `applications/{applicationId}` | Deterministic ID `${jobId}__${workerUid}` to prevent duplicates. Fields: `jobId`, `employerUid`, `workerUid`, `coverLetter?`, `status ('applied'\|'shortlisted'\|'rejected'\|'hired'\|'withdrawn')`, `appliedAt`, `updatedAt` | Worker can withdraw; employer can shortlist/reject/hire. |
| `payments/{paymentId}` | `taskId`, `customerUid`, `provider:'razorpay'`, `razorpayOrderId?`, `razorpayPaymentId?`, `amountPaise`, `currency:'INR'`, `status` (see §4.5), `method?`, `receipt`, `idempotencyKey`, `failureCode?`, `failureReason?`, `refundedPaise`, `createdAt`, `capturedAt?`, `updatedAt` | Create with deterministic ID from task or idempotency key. Unique lookups: orderId/paymentId via indexed fields (`fieldValue` index needed if queried; better: keep `paymentsByOrder/{orderId} → paymentId` and `paymentsByRazorpayId/{payId} → paymentId` mapping docs). |
| `payouts/{payoutId}` | `taskId`, `workerUid`, `amountPaise` (payout minus fee), `platformFeePaise`, `status ('pending'\|'eligible'\|'processing'\|'paid'\|'failed'\|'on_hold')`, `provider`, `providerTransferId?`, `providerPayoutId?`, `idempotencyKey`, `attempts`, `eligibleAt?`, `processedAt?`, `failureReason?`, `createdAt`, `updatedAt` | Created on task confirmation (or auto-confirm). Processing is idempotent via `idempotencyKey = payout_{payoutId}`. |
| `ledgerEntries/{entryId}` | `type ('payment_captured'\|'platform_fee'\|'refund'\|'payout'\|'adjustment')`, `debitAccount`, `creditAccount`, `amountPaise`, `currency`, `taskId?`, `paymentId?`, `payoutId?`, `createdAt`, `createdBy` | Append-only double-entry-style ledger for reconciliation/audit. Accounts: `customer_funds`, `worker_payable`, `platform_revenue`, `razorpay_clearing`, `gst_payable` (consult CA for GST treatment). |
| `webhookEvents/{eventId}` | Provider event ID (from `X-Razorpay-Event-Id` header or hash of body if absent), `provider`, `eventType`, `receivedAt`, `processedAt?`, `status ('received'\|'processed'\|'ignored'\|'failed')`, `error?`, `payloadHash` | First write inside a transaction to claim the event; duplicate event → return 200 immediately. |
| `refunds/{refundId}` | `paymentId`, `taskId`, `amountPaise`, `reason`, `status ('pending'\|'processed'\|'failed')`, `providerRefundId?`, `createdBy`, `createdAt`, `processedAt?` | Full/partial refunds; ledger entry on success. |
| `reviews/{taskId}__{fromUid}` | `taskId`, `fromUid`, `toUid`, `rating (1–5)`, `comment?`, `createdAt` | Only after task `CONFIRMED`; one per side per task. |
| `reports/{reportId}` | `reporterUid`, `targetType ('task'\|'user'\|'job')`, `targetId`, `reason`, `details?`, `status ('open'\|'reviewing'\|'resolved'\|'dismissed')`, `createdAt`, `resolvedAt?`, `resolvedBy?` | Admin queue. |
| `users/{uid}/notifications/{id}` | `title`, `body`, `type`, `data`, `isRead`, `createdAt` | In-app inbox; FCM sent by trigger/API. |
| `devices/{uid}/tokens/{tokenId}` | `token`, `platform`, `lastSeenAt` | FCM registration; remove invalid tokens on send failure. |
| `savedItems/{uid}__{itemType}__{itemId}` | `uid`, `itemType ('job'\|'task')`, `itemId`, `createdAt` | Deterministic ID → idempotent save/unsave. |
| `catalogs/serviceCategories/{id}`, `catalogs/jobCategories/{id}`, `catalogs/skills/{id}`, `catalogs/locations/{id}` | `name`, `code`, `description?`, `active` | Seeded; cached in API/CDN for minutes. |
| `aiUsage/{uid}_{yyyyMM}` | `count`, `tokens`, `updatedAt` | Monthly budget caps; plus existing per-minute limiter (Redis or transaction). |
| `rateLimits/{key}` or Redis | window counters | Prefer Memorystore Redis if budget allows; otherwise sharded Firestore counters. |
| `users/{uid}/payoutAccount` (private) | `provider`, `linkedAccountId`, `fundAccountId?`, `status`, `holderNameMasked`, `last4?`, `updatedAt` | Bank/KYC details tokenized at Razorpay only; never store raw bank credentials in app-readable docs. Restrict via rules. |

**Indexes (composite, minimum):**
- `tasks`: `(status, createdAt desc)`, `(status, categorySlug, createdAt desc)`, `(customerUid, createdAt desc)`, `(assignedWorkerUid, status, createdAt desc)`, `(status, geohash, createdAt desc)` for area search.
- `jobs`: `(status, createdAt desc)`, `(employerUid, createdAt desc)`.
- `applications`: `(workerUid, appliedAt desc)`, `(jobId, status, appliedAt)`, `(employerUid, status, appliedAt desc)`.
- `payments`: `(customerUid, createdAt desc)`, `(taskId)`, `(status, createdAt)`.
- `payouts`: `(workerUid, createdAt desc)`, `(status, createdAt)`.
- `ledgerEntries`: `(taskId)`, `(createdAt)`.
- `reviews`: `(toUid, createdAt desc)`.
- `savedItems`: `(uid, createdAt desc)`.

**Deletion / retention:** on account deletion, anonymize personal fields in `users`/profiles (keep minimal financial records required by law — consult CA), delete private payout/KYC data, delete device tokens, remove Auth user; retain ledger/tax records per statutory period; hide tasks with open status; document in privacy policy.

### 4.5 Target state machines

#### Task (gig) lifecycle — recommended escrow-at-posting

```
DRAFT? → PENDING_PAYMENT → ACTIVE → ASSIGNED → IN_PROGRESS → COMPLETED → CONFIRMED → PAYOUT_PROCESSING → PAID_OUT
              │                │          │            │              │
              ├─ EXPIRED ──────┴──────────┴────────────┴─ CANCELLED ───┴─ DISPUTED ──▶ (resolved: REFUNDED | PAID_OUT)
              └─ PAYMENT_FAILED → (retry allowed → PENDING_PAYMENT) / CANCELLED
```

| State | Meaning | Allowed next | Who triggers |
|-------|---------|-------------|--------------|
| `PENDING_PAYMENT` | Task created, Razorpay order pending; not visible to workers | `ACTIVE` (verified capture), `CANCELLED`/`EXPIRED` (timeout 30 min) | API (on verify/webhook), scheduler |
| `ACTIVE` | **Funds captured/held**; visible to workers as "open" | `ASSIGNED`, `CANCELLED` (→ full refund), `EXPIRED` (policy) | Worker/API, customer, scheduler |
| `ASSIGNED` | One worker accepted (atomic; first wins) | `IN_PROGRESS`, `CANCELLED` (refund rules), `ACTIVE` (worker cancels/release) | Worker/API, customer support |
| `IN_PROGRESS` | Worker started; location sharing on | `COMPLETED`, `DISPUTED` (support) | Worker/API |
| `COMPLETED` | Worker finished; awaiting customer confirmation; `autoConfirmAt = completedAt + 72 h` | `CONFIRMED` (customer or auto-confirm), `DISPUTED` | Customer, scheduler, admin |
| `CONFIRMED` | Customer accepted (or auto-confirm); payout created `ELIGIBLE` | `PAYOUT_PROCESSING` → `PAID_OUT`, `DISPUTED` (before payout) | API/scheduler |
| `PAID_OUT` | Worker payout succeeded; terminal | `DISPUTED` (post-payout exception only) | System |
| `CANCELLED` / `EXPIRED` / `REFUNDED` | Terminal (refund may be tracked in `payments`/`refunds`) | — | Customer/admin/scheduler |
| `DISPUTED` | Frozen by admin; no payout release | resolved → `CONFIRMED`/`PAYOUT_PROCESSING` or `REFUNDED` | Admin |

> **Why escrow-at-posting:** workers only see funded tasks (trust, fewer wasted trips), no "accepted then customer ghosts" problem, simpler worker UX (accept → work → complete). Current code (`open → accepted → payment → start`) is a valid low-friction alternative if you want free posting; the target design supports it by gating `ASSIGNED → IN_PROGRESS` on `paymentStatus == 'captured'` — but the default recommendation is to fund at posting. **Decide this before building Phase 2.**
>
> **Mapping from today's states:** `open` → `PENDING_PAYMENT` (unpaid) + `ACTIVE` (funded); `accepted` → `ASSIGNED`; `in_progress` → `IN_PROGRESS`; `completed` → `COMPLETED` → `CONFIRMED`; `payment.status` (`creating/pending/paid`) → `payments.status`; `payoutRecord.status=eligible` → `payouts.status=eligible`.

#### Payment lifecycle

```
CREATED → ORDER_CREATED → PENDING → AUTHORIZED → CAPTURED → (PARTIALLY_REFUNDED | REFUNDED)
             │               │            │
             └───────────────┴────────────┴─▶ FAILED / CANCELLED / EXPIRED
```

- Amount is always computed server-side from `tasks.payoutPaise` (never from client input).
- `CAPTURED` is set only by the shared `settlePayment(paymentId, razorpayPaymentId, source)` function, called from **both** `/v1/payments/verify` and the webhook; both paths run in a Firestore transaction that re-checks `status` and `razorpayPaymentId` → safe under races and duplicates.
- Activation of the task (`PENDING_PAYMENT → ACTIVE`) happens in the **same transaction** as `CAPTURED` (or immediately after via a Firestore trigger; same-transaction is simpler). Verification response and webhook can arrive in either order; whichever lands first settles, the second is a no-op returning success.
- Handle at minimum these Razorpay webhook events: `payment.captured`, `payment.failed`, `order.paid` (optional), `refund.created`/`refund.processed`, plus payout/transfer events if using Route/Payouts. Store all events in `webhookEvents` even if ignored.

#### Payout lifecycle

```
PENDING → ELIGIBLE → PROCESSING → PAID
             │            │
             │            └─▶ FAILED (retry with backoff / admin action)
             └─▶ ON_HOLD (dispute) → ELIGIBLE | CANCELLED (refund)
```

- Payout is created when task becomes `CONFIRMED` (manual or 72 h auto-confirm without dispute).
- `amountPaise = payoutPaise - platformFeePaise` (fee policy TBD — 0% at launch is fine).
- Transfer via Razorpay Route transfer / RazorpayX payout with `idempotencyKey = payout_{payoutId}`; record provider ID; handle webhook or poll status; reconcile daily.
- Ledger entries: on capture → debit `razorpay_clearing`, credit `customer_funds` (held) + platform revenue on payout; on payout → debit `worker_payable`, credit `razorpay_clearing`. Exact account design to be reviewed with a CA.

#### Payment / escrow happy-path sequence (target)

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer app
  participant API as api (Cloud Run)
  participant DB as Firestore
  participant RZP as Razorpay
  actor W as Worker app

  C->>API: POST /v1/tasks (Idempotency-Key, title, description, category, payoutPaise, area, location)
  API->>DB: tx: create task PENDING_PAYMENT + payment CREATED + ledger intent
  API->>RZP: POST /orders (amount=payoutPaise, currency=INR, receipt, notes.taskId)
  RZP-->>API: order_id
  API->>DB: save payment ORDER_CREATED + order_id
  API-->>C: 201 { task, payment: { keyId, orderId, amountPaise, currency } }

  C->>RZP: Checkout.open({ key, order_id, amount, prefill })
  RZP-->>C: { razorpay_order_id, razorpay_payment_id, razorpay_signature }

  C->>API: POST /v1/payments/verify { taskId, razorpay_order_id, razorpay_payment_id, razorpay_signature }
  API->>API: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET) == signature?
  API->>RZP: GET /payments/{payment_id} (capture if authorized)
  RZP-->>API: status=captured, order_id, amount, currency
  API->>DB: tx: payment CAPTURED, task → ACTIVE, ledger entries
  API-->>C: { paid: true }

  RZP->>API: POST /webhooks/razorpay (payment.captured | payment.failed | refund.* ...)
  API->>API: verify raw-body HMAC (WEBHOOK_SECRET) + claim event id
  API->>DB: tx (idempotent): settle / record failure / refund
  API-->>RZP: 200 OK

  W->>API: POST /v1/tasks/{id}/accept   (tx: ACTIVE → ASSIGNED, first worker wins)
  W->>API: POST /v1/tasks/{id}/start    (tx: ASSIGNED → IN_PROGRESS; requires captured payment)
  W->>API: POST /v1/tasks/{id}/location (throttled; Firestore TTL doc)
  W->>API: POST /v1/tasks/{id}/complete (tx: IN_PROGRESS → COMPLETED; autoConfirmAt = +72h)
  C->>API: POST /v1/tasks/{id}/confirm-completion (or scheduler auto-confirms)
  API->>DB: tx: task CONFIRMED + payout ELIGIBLE + ledger
  Scheduler->>API: internal release payouts (OIDC)
  API->>RZP: Route transfer / Payout (idempotencyKey = payout_{id})
  RZP-->>API: transfer/payout id
  API->>DB: payout PAID + ledger + notifications
```

#### Payment edge cases (target behaviour)

| Case | Expected behaviour |
|------|--------------------|
| Signature invalid / tampered | Verify returns `400/403`; payment stays pending; task not activated; audit log; no payout possible |
| Amount or order mismatch (client tampered) | Server uses task amount; mismatch with Razorpay → reject, log; never activate |
| User cancels checkout | Payment stays `PENDING`/`EXPIRED`; task stays `PENDING_PAYMENT`; user can retry; auto-cancel after 30 min |
| Payment failed (`payment.failed` webhook) | Record failure code; notify customer; allow retry while task `PENDING_PAYMENT` |
| Network drop after paying | Webhook settles independently; on next app open, payment status refreshes → task `ACTIVE`; verify retry is idempotent |
| Webhook arrives before `/verify` | Webhook settles; `/verify` sees already `CAPTURED` for same payment id → returns success |
| Duplicate webhook / duplicate verify | Event dedupe + tx guard → 200, no double ledger/payout |
| Two workers accept simultaneously | Firestore transaction: first commits `ASSIGNED`; second gets `409 Conflict` |
| Worker tries to start unpaid task | `409` "Payment not verified"; only server state counts |
| Customer cancels before assignment | Full refund via Razorpay refunds; ledger reversed; task `CANCELLED`/`REFUNDED` |
| Dispute after completion | Admin sets `DISPUTED`; payout held; refund or release after review |
| Razorpay API 5xx during order creation/verify | Return `503` with retry message; order-creation lock expires (5 min) and retry succeeds; verify can be retried or settled by webhook |
| Payout API failure | Payout `FAILED`; Cloud Tasks/admin retry with same idempotency key; never double-pay |

### 4.6 API surface (target `/v1`)

Conventions: HTTPS + JSON; auth via `Authorization: Bearer <Firebase ID token>` verified with Firebase Admin `verifyIdToken(token, true)`; App Check token header verified; request/response validation with zod; cursor pagination (`limit`, `cursor`); `Idempotency-Key` required on task creation and payment order; error envelope `{ success:false, error:{ code, message, details? }, requestId }`; success `{ success:true, data }` (keep compatibility with current client). Rate limits per action (e.g., task create 10/min, verify 10/min, AI 10/min, OTP handled by Firebase quotas).

| Group | Endpoint | Auth | Purpose / notes |
|-------|----------|------|----------------|
| Health | `GET /v1/health` | none | Liveness/readiness for uptime checks |
| Auth/me | `GET /v1/me` | user | Bootstrap/return user + profiles; creates docs on first call if triggers aren't used |
| | `PATCH /v1/me` | user | Update name, language, photo, activeRole |
| | `POST /v1/me/role` | user | Switch active role (returns updated user) |
| Catalogs | `GET /v1/catalogs/service-categories`, `/job-categories`, `/skills`, `/locations` | public (cached) | Replaces `/catalog/*`; CDN/cache 5–15 min |
| Profiles | `GET/PUT /v1/workers/me` | worker | Skills, wage, availability, radius, location |
| | `GET/PUT /v1/employers/me`, `POST /v1/employers/me/verification` | employer | Company details, verification request |
| Tasks | `POST /v1/tasks` | employer | Creates `PENDING_PAYMENT` task + Razorpay order; returns task + checkout params; `Idempotency-Key` |
| | `POST /v1/tasks/{id}/payment-order` | customer | Retry / fetch pending order (idempotent) |
| | `GET /v1/tasks` | user/optional | Query: `status=active`, `category`, `lat/lng/radius` (or `area`), cursor; public feed returns safe fields only |
| | `GET /v1/tasks/mine?role=employer\|worker` | user | Posted / accepted tasks |
| | `GET /v1/tasks/{id}` | participant or active | Full details for participants; limited for others |
| | `POST /v1/tasks/{id}/accept` | worker | `ACTIVE → ASSIGNED` tx (not own task) |
| | `POST /v1/tasks/{id}/start` | assigned worker | `ASSIGNED → IN_PROGRESS`; requires captured payment |
| | `POST /v1/tasks/{id}/location` | assigned worker | Body `{lat,lng}`; only `IN_PROGRESS`; throttled 1/10 s; stores TTL doc |
| | `GET /v1/tasks/{id}/route` | participants | Route from latest worker location to task using Routes API (cached; 15 s throttle) |
| | `POST /v1/tasks/{id}/arrive` | assigned worker | Optional arrival event |
| | `POST /v1/tasks/{id}/complete` | assigned worker | `IN_PROGRESS → COMPLETED`; sets `autoConfirmAt` |
| | `POST /v1/tasks/{id}/confirm-completion` | customer | `COMPLETED → CONFIRMED`; creates payout `ELIGIBLE` |
| | `POST /v1/tasks/{id}/cancel` | customer/admin | Rules by state; triggers refund if funded |
| Payments | `POST /v1/payments/verify` | customer | Body `{ taskId, razorpay_order_id, razorpay_payment_id, razorpay_signature }`; HMAC + API verify + settle tx; idempotent |
| | `POST /webhooks/razorpay` | Razorpay signature | Raw-body HMAC; dedupe by event id; handles captured/failed/refund/order/payout events |
| | `GET /v1/payments/mine` | user | Payment history |
| Payouts | `POST /v1/workers/me/payout-account` | worker | Link bank/UPI account via Razorpay (KYC); returns status |
| | `GET /v1/payouts/mine` | worker | Payout history + statuses |
| | Admin: `POST /v1/admin/payouts/{id}/retry` etc. | admin claim | Internal console |
| Jobs | `GET /v1/jobs` | user/optional | Active jobs feed, cursor |
| | `GET /v1/jobs/mine`, `POST /v1/jobs`, `PATCH /v1/jobs/{id}` (close/pause) | employer | Create draft/active based on verification |
| | `GET /v1/jobs/{id}` | user | Detail |
| | `POST /v1/jobs/{id}/apply` | worker | Deterministic application ID prevents duplicates |
| Applications | `GET /v1/applications/mine` | worker | My applications |
| | `PATCH /v1/applications/{id}/status` | employer (own job) | shortlist/reject/hire |
| | `PATCH /v1/applications/{id}/withdraw` | worker (own) | withdraw |
| Saved | `GET /v1/saved-items`, `PUT/DELETE /v1/saved-items/{itemType}/{itemId}` | user | Idempotent |
| Preferences | `PATCH /v1/preferences` | user | Language, job alerts |
| Notifications | `GET /v1/notifications`, `POST /v1/notifications/{id}/read`, `POST /v1/devices` | user | Register FCM token |
| Reviews | `POST /v1/reviews` | participant of confirmed task | rating 1–5, unique per task/side |
| Reports | `POST /v1/reports` | user | Abuse/report queue |
| AI | `POST /v1/ai/chat` (or keep callable `chatWithRozgarAssistant`) | user | `{ message, history, language }`; rate limited; optional session persistence |
| Account | `DELETE /v1/me` | user | Soft-delete + schedule data purge; revoke Auth; required by Play |
| Admin | `/v1/admin/*` | admin claim + audit | Users, verification, tasks, refunds, payouts, reports, metrics |

> **Current REST → target mapping** is mostly path-compatible (`/local-work/requests` → `/tasks`, `/jobs` → `/jobs`, etc.). The client keeps the `{success, data}` envelope so `api.ts` changes are mostly paths + auth header (Firebase ID token instead of mock bearer token).

### 4.7 Security architecture

- **Authentication:** every `/v1` (except health, catalogs, webhook) verifies a Firebase ID token (`verifyIdToken(token, /* checkRevoked */ true)`). Never trust `uid`, `role`, `amount`, or `status` from the request body.
- **Authorization:** ownership + state checks inside Firestore transactions; role checks per endpoint; admin custom claim for admin routes; Firebase Admin SDK bypasses rules only on the server.
- **App Check:** enforce Play Integrity on Android (`enforceAppCheck: true` for callables; verify App Check token in Cloud Run middleware using `firebase-admin/app-check`). Blocks scripted abuse of AI, OTP and payment endpoints.
- **Input validation:** zod schemas, length limits, enum checks, integer paise bounds (e.g., payout ₹10–₹1,00,000), lat/lng ranges, URL/phone normalization; reject unknown fields.
- **Rate limiting & abuse:** per-uid + per-IP token buckets (Redis/Memorystore or Firestore), stricter for auth-adjacent, AI, task creation, payment order creation, reports; Cloud Armor at the edge for volumetric attacks; Firebase Auth phone quotas + App Check for OTP abuse.
- **Payments:** amount server-computed; HMAC with `timingSafeEqual`; independent Razorpay API check; idempotency; webhook raw-body HMAC; dedupe; never log secrets/signatures/full payloads with PII; store provider IDs; audit ledger; reconcile daily; restrict admin refund/payout permissions.
- **Secrets:** Secret Manager (Cloud Run `--set-secrets`, Functions `defineSecret`); no secrets in `EXPO_PUBLIC_*` (those are bundled into the APK) or git; restrict service accounts to least privilege (API: Firestore user, Storage object admin for media bucket, Secret Accessor for only its secrets; Functions: Firebase Admin SDK accounts scoped by function).
- **Firestore/Storage rules:** default deny for all client access. If the app needs direct reads (e.g., live location listener), allow only narrow participant-scoped reads; **all writes via API**. Storage buckets private; uploads via short-lived signed URLs issued by API after validation; KYC bucket separate with stricter IAM.
- **Network:** HTTPS only (TLS terminated at Google LB); CORS allowlist (your web origins only); security headers; HSTS; no plain HTTP endpoints; Cloud Run ingress + IAM (allow public only on `api`; internal endpoints require OIDC identity token).
- **Privacy:** collect minimum PII; mask phone numbers in public task views; encrypt at rest (GCP default) and in transit; data retention & deletion job; no PII in logs; AI prompts: don't send full address/phone, show AI disclaimer; DPDP-compliant consent notice.
- **Supply chain:** lockfiles, `npm audit` in CI, Dependabot/Renovate, pinned Docker base images, no debug endpoints in production, ProGuard/R8 for release, Play App Signing.

### 4.8 Identity unification plan (simple because there is no real data yet)

1. **Firebase Auth is the identity provider.** Client signs in with Firebase (Phone OTP / Google / Email) and gets an ID token + `uid` (e.g., `firebaseUser.uid`).
2. **Client never stores a separate REST bearer token.** ID token is fetched per request (`await user.getIdToken()`) and attached as `Authorization: Bearer`. Remove `rojgar_saathi_auth_token_v1` SecureStore token flow.
3. **`users/{uid}` bootstrap:** Firebase blocking function `beforeUserCreated` (or `onCreate` trigger, or first `GET /v1/me`) creates `users/{uid}` and empty profiles; `activeRole` defaults to selected onboarding role; `roles` supports both.
4. **`authUid` in the client = Firebase `uid`** everywhere (`AppContext`, `Gig.customerUid`, worker/employer checks). Delete the `ApiUser._id` vs Firebase UID duality.
5. **Role switching** is a field update (`PATCH /v1/me` / `POST /v1/me/role`), not a new token.
6. **Existing data:** none in production (mock is in-memory) → no migration. If any real RTDB pilot data exists, map `customerUid`/`workerUid` (already Firebase UIDs from `gigPayments.ts`) and attach legacy REST `_id` as `legacyId` field for reference only.
7. **Google Sign-In SHA-1:** register both the EAS upload-key SHA-1 and the Play App Signing SHA-1 in Firebase project settings; add Web client ID (from `google-services.json`) to `extra.firebase.googleWebClientId`.
8. **Phone OTP:** enable Phone provider; configure Play Integrity/App Check; test on a real Play-signed build (SMS cannot be tested in Expo Go); add fallback if SMS quota/temperature issues arise.

### 4.9 Reliability, observability, backups & DR

**SLIs / SLOs**

| SLO | Target | Measurement |
|-----|--------|-------------|
| API availability | 99.9% / month | LB/Cloud Run 5xx + uptime check `/v1/health` |
| API latency | p95 < 400 ms reads; < 800 ms writes (excluding Razorpay) | Cloud Run request latency / API logs |
| Payment settle time | p95 < 5 s after checkout success | timestamp diff payment created → captured |
| Webhook processing | p95 < 2 s; 100% processed or dead-lettered | webhook logs + `webhookEvents.status` |
| Payment success rate (non-user-cancelled failures) | > 99% | payments table / dashboards |
| Crash-free sessions | > 99.5% | Sentry / Play vitals |
| Backup RPO / RTO | RPO ≤ 5 min; RTO ≤ 1 h | Firestore PITR + restore drill |

**Monitoring & alerts (minimum):**
- API: 5xx rate > 1% (5 min), p95 latency > 1 s, instance saturation/restarts.
- Payments: failure-rate spike, orders stuck in `CREATED/ORDER_CREATED/PENDING` > 10 min, webhook 4xx/5xx, signature failures spike, reconciliation mismatch > 0.
- Tasks: `PENDING_PAYMENT` expiry backlog, `COMPLETED` with no confirmation beyond auto-confirm window, `ELIGIBLE` payouts not processed > 1 h.
- Platform: Firestore error rate, quota usage, Secret Manager access errors, OTP failures, AI 429/error rate, Routes API errors/latency.
- Business: daily signups, posted tasks, paid tasks, completion rate, GMV, payout total, dispute count.

**Backups & DR:**
- Firestore: enable **PITR** (7 days) + **daily managed export** to a Cloud Storage bucket in a second region (`asia-south2` or `asia-southeast1`), retention 30–90 days; export bucket locked with lifecycle + separate project/account for deletion protection.
- Quarterly restore drill into staging; document RTO.
- Cloud Run: images tagged by commit SHA; previous revisions kept for instant rollback; Terraform (or deployment YAML) for reproducible infra.
- Firestore region `asia-south1` is regional (zonal redundancy within region). Multi-region is not available in India; accept regional + cross-region backups; if strict multi-region is required later, evaluate Firestore multi-region or Cloud SQL HA.
- Provider outages: Razorpay status page + retry queues; if Razorpay is down, task creation returns 503 with clear message; webhook reconciliation catches up.
- Runbooks: payment stuck, webhook failing, payout failure, Firestore incident, Auth outage, bad app release (halt staged rollout / server feature flag / force update via Expo Updates).

### 4.10 Scaling plan for 50,000 users

**Why the stack fits**

| Layer | Limit / capacity | Planned config | Headroom |
|-------|------------------|----------------|----------|
| Cloud Run API | Autoscales instances; per-instance concurrency 40–80; ~100–300 simple RPS per vCPU depending on DB calls | min 1, max 30, 1 vCPU / 1 GiB, concurrency 60 | 30 × 60 = 1,800 concurrent in-flight; ~1,000+ RPS with DB latency ~20 ms — 3–10× above 300 RPS target |
| Firestore | Automatic scaling; per-doc write ~1/s sustained (soft); queries need indexes | Single-digit ms reads; transactions for task/payment state; avoid hot docs (no global counters; use per-user docs / sharded counters) | 50k-user volume is tiny; expected ~4–6M reads/day at 10k DAU (≈120–180M/month → tens of $) |
| Cloud Functions v2 | Per-function instances; cold start 1–3 s | Only triggers/scheduled/AI; set min instances 0–1 as needed; current `maxInstances: 5–10` is fine for payment callables if API migrates | AI/run functions can scale independently |
| FCM | Free, massive scale | Token registry + fan-out via triggers | not a bottleneck |
| Cloud Storage | Virtually unlimited | Signed URLs | not a bottleneck |
| Razorpay | Provider-managed | Webhook + verify + retries; keep order creation fast | payment volume 500–2,000/day trivial |
| Groq / Routes | Provider rate limits | Server proxy + per-user limits + cache + budget caps | control in app layer |

**Load-test targets (staging, before launch):**
- Sustained 60 min at **300 RPS mixed** (70% browse task/job reads, 15% task detail/catalog, 10% location writes, 5% write operations) with p95 < 500 ms reads, error rate < 0.5%, autoscale to < 10 instances.
- Burst **1,000 RPS for 2 min** (marketing/WhatsApp blast simulation) — no 5xx, autoscales within 60 s.
- Payment flow: 20 order+verify pairs/sec for 10 min against Razorpay test mode (or mocked provider).
- Location writes: 100 writes/s for 30 min.
- Firestore: verify no hot document (monitor per-doc write rate on `rateLimits`, task docs).

**Optimisations to include from day one:**
- Cursor pagination everywhere (limit ≤ 50); never reload all lists after a mutation (update cache).
- Client caching via TanStack Query (`staleTime` 30–60 s for feeds, infinite query for lists).
- Server caching for catalogs (CDN `Cache-Control` + in-memory TTL).
- Denormalised read fields on `tasks` (customerName, category name) to avoid joins.
- `taskLocations` TTL + server-side throttle; route cache.
- Rate limiting + App Check to shed abusive traffic before Firestore.
- Batch/aggregate counters with sharding if you add likes/views; avoid per-task hot counters.
- BigQuery export for analytics rather than scanning Firestore for dashboards.

**Cost ballpark (order-of-magnitude; validate with GCP Pricing Calculator):**

| Component | Assumption (50k registered / 10k DAU) | Ballpark monthly |
|-----------|----------------------------------------|------------------|
| Cloud Run (`api`) | 1 always-on small instance + bursts, ~5–20M req/month | $15–$60 |
| Firestore | ~100–200M reads, ~10–30M writes, < 10 GB | $30–$120 |
| Firebase Auth | 10k MAU + phone OTP verifications | $0 base; SMS billed per verification (India rates) — budget separately, set quotas |
| Cloud Functions / Scheduler / Tasks / PubSub | triggers + scheduled jobs | $0–$10 |
| Cloud Logging / Monitoring | ~10–30 GB logs | $5–$25 |
| Cloud Storage / Artifact Registry / Cloud Build | media + images | $2–$15 |
| FCM | push | $0 |
| Sentry (team tier) | crash/error tracking | $0–$30 |
| **Infra subtotal (excl. variable external usage)** | | **≈ $60–$250 (₹5k–₹20k)** |
| Razorpay fees | ~2% + GST per transaction (standard; confirm contract) | scales with GMV |
| Google Maps SDK + Routes API | per-request billing; set quota caps | variable — monitor |
| Groq API | token-based; cap with per-user limits | variable — small at launch |
| **Total** | | **infra is affordable; payments/maps/AI are the variable costs** |

> Set **GCP Budgets & Alerts** (e.g., 50%/80%/100% of expected) and per-SKU quotas on Maps/Routes, Razorpay dashboard alerts, and Groq spend limits. These guardrails matter more than capacity at this stage.

### 4.11 Alternative design: Cloud Run + PostgreSQL/PostGIS (when to consider)

If within the next year you expect any of the following — complex reporting/SQL joins for finance, rich geo-search and distance sorting, strong relational integrity across many marketplace entities, or a larger team already fluent in SQL — consider:

```
Expo app → Cloud Run API (same) → Cloud SQL PostgreSQL + PostGIS (asia-south1, HA) + Memorystore Redis (cache, rate limits, queues)
                                 → Cloud Storage (media), Firebase Auth (identity), FCM (push), Secret Manager, Cloud Tasks
```

- Core tables: `users` (uid = Firebase UID), `worker_profiles`, `employer_profiles`, `tasks` (with `geography(Point)`), `task_events`, `jobs`, `applications`, `payments`, `refunds`, `payouts`, `payout_accounts`, `ledger_entries` (double-entry), `webhook_events`, `reviews`, `reports`, `notifications`, `devices`, `saved_items`.
- Pros: SQL + PostGIS for "tasks within 5 km", joins, transactions, finance exports, mature tooling (Prisma/Drizzle, pgAdmin), predictable cost at steady load.
- Cons: more ops than Firestore (migrations, connections via Cloud SQL connector, HA cost ~$50–$100+/month minimum for HA, backup/restore discipline), and it replaces the RTDB/Firestore pieces already written.
- **Verdict:** for a small team launching in weeks, **Firestore + Cloud Run** is the better default at 50k users; revisit Postgres at ~200k+ MAU or when finance/geo complexity demands it. Keep the API layer thin/domain-driven so the storage engine can change later.

---

## 5. Migration roadmap (current → target)

> Timeline is indicative for a small team. Start the Play closed-testing clock as soon as the core flow works (end of Phase 2 / early Phase 3) to overlap the 14-day requirement.

| Phase | Timeline | Key work | Exit criteria |
|-------|----------|----------|---------------|
| **0. Foundations** | Week 1 | Create separate `prod` and `staging` Firebase/GCP projects (Blaze) + Razorpay test account; buy/point domain `api.<domain>`; remove LAN `.env` from release config; set EAS build env/secrets (`google-services.json`, Maps keys); add `lint`, `tsc`, tests to GitHub Actions; clean up stale docs/scripts | CI green on every PR; staging project deployed with `/v1/health`; EAS preview build installs on a real phone |
| **1. Real backend + unified identity** | Weeks 2–4 | Cloud Run `api` skeleton (TS, Docker, auth middleware verifying Firebase ID token, App Check, zod, logging/requestId); Firestore schema + indexes + deny-all rules; implement `/v1/me`, catalogs, profiles, tasks read/write (without payment gate), jobs, applications, saved, notifications, reviews, reports; migrate client `api.ts` to new base URL + ID token; add TanStack Query; wire Phone OTP + Google + Email; remove mock token flow; retire `server.js` from app path | Full non-payment journey works on staging from 2 real devices over mobile data (signup → post task → browse → accept → start → complete → confirm); no in-memory data anywhere |
| **2. Payments, escrow, payouts** | Weeks 4–7 | Product decision: escrow-at-posting (recommended); Razorpay KYC/live keys in Secret Manager; implement `/v1/tasks` + order creation, `/v1/payments/verify`, `/webhooks/razorpay` (captured/failed/refund/order/payout events) with `webhookEvents` dedupe + shared `settlePayment`; task state machine + auto-expire/auto-confirm scheduler; refunds + cancellation policy; Razorpay Route or Payouts onboarding + payout state machine + ledger; reconciliation job; admin console for disputes/refunds/payout retries; Razorpay test-mode matrix (see §7) | All payment edge cases pass in test mode; a ₹1 live end-to-end task completes: pay → accept → complete → confirm → payout received in worker bank/UPI; ledger reconciles to Razorpay settlement report; CA/lawyer sign-off on flow & policies |
| **3. Product completeness & hardening** | Weeks 6–9 (overlap) | FCM push + notification triggers; live map end-to-end (location endpoint + route endpoint/callable + foreground permission UX); wire Assistant to `chatWithRozgarAssistant`; worker verification/KYC basics; employer verification; reviews/reports + admin moderation; account deletion + data export; Sentry/Error Reporting; analytics events (post → pay → accept → complete); accessibility + error/offline states; i18n audit; legal pages in-app + hosted; App Check enforced; rate limits; load test + fixes; remove unused deps (`@react-native-firebase/*` if staying on JS SDK) | QA regression pass on 8+ devices (low-end Android 8+ to Android 15/16); no P0/P1 bugs; load test meets targets; accessibility & privacy review done; Play pre-launch report clean |
| **4. Play Store launch** | Weeks 9–10 | Start closed testing (12+ testers, 14 continuous days for new personal accounts — verify current rule) as soon as Phase 2 is usable; finalize store listing (icon, feature graphic, screenshots, en/hi/mr descriptions); Data Safety + content rating + declarations; privacy policy/terms/refund/deletion URLs live; production AAB via EAS; staged rollout 10% → 50% → 100%; monitor dashboards + Sentry + Play vitals daily; support inbox + incident runbook ready | Production rollout 100%; crash-free > 99.5%; SLOs met for 2 weeks; support tickets triaged |
| **5. Post-launch** | Ongoing | Cost tuning, Firestore query/index tuning, funnel optimisation, feature roadmap (chat, background location, offers, referrals), scale review at 100k+/500k, consider Postgres if triggers hit | Monthly ops review; SLO/error-budget review |

**Files that change in Phase 1–2 (guide, not exhaustive):**

| File / area | Change |
|-------------|--------|
| `src/services/api.ts` | New base URL (`/v1`), Firebase ID token instead of SecureStore token, timeouts/retries, zod parsing; add payment/refund/payout endpoints |
| `src/services/firebaseAuth.ts` | Single auth source of truth; add phone OTP + Google wiring; remove `ensureFirebaseEmailSession`; expose `getIdToken`; auth state listener drives session |
| `src/state/AppContext.tsx` | Session from Firebase auth state; remove REST token; adopt TanStack Query for lists; drop dual-source merging (`fetchFirebaseGigs` merge) |
| `src/services/gigPayments.ts` | Replace RTDB + callables with API calls (or keep callables temporarily); remove `createPaymentGigRecord` dual write |
| `src/screens/EmployerScreens.tsx`, `PostGigScreen` | Escrow-at-posting UI (Post → pay → active; payment pending/paid/retry/cancel states), idempotent submit, payment status display |
| `src/screens/WorkerScreens.tsx`, `GigMapScreen.tsx` | Accept/start/complete/confirm against API; location sharing via API; route via API; fix ownership checks to Firebase UID |
| `src/screens/AssistantScreen.tsx` | Use `rozgarAssistant.ts` / `/v1/ai/chat` |
| `src/screens/Onboarding.tsx` | Firebase-first sign-up/sign-in (phone OTP + email + Google), role selection before account creation, password reset |
| `backend/src/index.ts` | Port payment/lifecycle logic into `api` service (`settlePayment`, state transitions, payouts, webhooks); keep triggers/scheduled functions; add new events |
| `backend/server.js` | Development-only fixture (or delete); never referenced by release builds |
| `database.rules.json`, `firebase.json` | Add `firestore.rules`, `firestore.indexes.json`, Storage rules; remove RTDB config once migrated (or keep minimal RTDB for locations) |
| New: `api/` (Cloud Run service), `admin/` (internal console), `packages/shared/` (types/zod schemas, optional) | Server, admin, shared contracts |
| `.github/workflows/*` | CI: typecheck, unit tests, rules tests (emulator), build, deploy, EAS build |

---

## 6. Google Play launch checklist

### 6.1 App identity & build

- [ ] **Decide brand & package permanently**: current package `com.rojgarsatthii.app`, bundle id same, app name "Rojgar Satthii" (workspace says "Qythera AI Rojgar"). Package cannot change after first upload. Align app name, store listing, icon, privacy policy, domain.
- [ ] Configure **EAS production build**: `eas build -p android --profile production` (AAB); `autoIncrement: true` handles versionCode; versionName from `app.json` (`1.0.0` → `1.0.1`…). Test the **preview** (internal APK) build first.
- [ ] **Play App Signing** (enroll); upload key managed by EAS; store keystore credentials + recovery offline.
- [ ] Register **both SHA-1/SHA-256 fingerprints** (EAS upload key + Play App Signing key) in Firebase (Google Sign-In) and Google Cloud Maps key restrictions (Android package + SHA-1).
- [ ] Inject `google-services.json` into EAS builds via **EAS file environment variable / secret**, not repo (currently in `.gitignore`). Confirm it contains Android + Web OAuth clients and database URL if RTDB is still used.
- [ ] Pass `GOOGLE_MAPS_ANDROID_API_KEY` (restricted to package + signing SHA-1) and any other build-time env in EAS; never use `EXPO_PUBLIC_*` for secrets.
- [ ] Verify `react-native-razorpay` works in the release build (R8/ProGuard, minify rules, Android 13+ edge-to-edge, predictive back). Run a live ₹1 payment on a Play-signed build.
- [ ] Confirm `targetSdkVersion` meets Play's current target API requirement at submission time (Play requires targeting a recent API level each year; Expo SDK 58 defaults should be checked in Play Console).
- [ ] Remove dev-only code/paths from production: LAN `EXPO_PUBLIC_API_URL`, mock server, debug alerts, `@ts-ignore` leftovers where possible.
- [ ] Enable **Expo Updates** (optional) or a server-side min-version/feature flag for safe rollback.

### 6.2 Policy, legal & Play Console declarations

- [ ] **Privacy Policy** (public HTTPS URL, linked in app & Play listing): data collected (name, email, phone, precise location while using the app, payment info handled by Razorpay, AI chat text sent to Groq, device/push tokens), purposes, sharing with processors (Google/Firebase, Razorpay, Groq), retention, deletion, security, grievance contact, children (18+), changes.
- [ ] **Terms of Service** and **Refund/Cancellation Policy** (hosted + in-app links). Cancellation windows, disputes, platform role (marketplace vs employer of record), payouts timing, prohibited tasks.
- [ ] **Account deletion** (Play requirement): in-app path (Profile → Delete account, with confirmation) **and** a web URL where users can request deletion; explain what is deleted vs retained (financial records).
- [ ] **Data Safety form**: personal info (name, email, phone), location (approximate/precise; collected for app functionality; not shared for advertising), financial info (payment info processed by Razorpay; purchase history), app activity (task history, AI chats), app info/device IDs (FCM token); data encrypted in transit; deletion available; data sharing with processors disclosed. Ensure answers match actual implementation.
- [ ] **Content rating** questionnaire (likely Everyone/Teen depending on UGC in reviews/reports; no violence/adult); **target audience** 18+ or 18–65; **ads declaration** = No ads; **financial features**: app facilitates payments for real-world services (not a bank/lending app); **health/Government/news** declarations = No.
- [ ] **Payments policy check**: real-world/offline services paid via Razorpay are generally **not** covered by Google Play Billing; however any **digital** content/subscription/boost inside the app must use Play Billing. Document the assessment; don't add "in-app digital goods" without revisiting.
- [ ] **India-specific**: DPDP Act 2023 (notice/consent, purpose limitation, grievance redressal, reasonable security, breach notification); Consumer Protection (E-Commerce) Rules 2020 for marketplaces (disclosures, grievance officer, refund policy); IT Rules grievance officer if you host user-generated reviews/chat; GST/TDS/TCS and marketplace commission treatment **consult a CA**; Razorpay business KYC & Route/Payouts compliance. This is not legal advice — get a short lawyer/CA review before launch.
- [ ] **Permissions**: location foreground only at launch (never background without strong justification, prominent disclosure, Play declaration, and a demo video); notifications runtime permission (Android 13+); no SMS/call-log/contacts/photo access unless truly required (use photo picker for profile/task images). Ensure `app.json` / manifest has `INTERNET`, `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION` only as needed and the location permission rationale string is accurate.
- [ ] **Support**: support email, phone/WhatsApp optional, response SLA, grievance officer name/contact if required, status/incident comms.
- [ ] **Closed testing**: new personal developer accounts must run a closed test with at least **12 testers opted-in for 14 continuous days** before applying for production (verify current rule in Play Console; organization accounts are exempt). Recruit testers early; collect feedback via in-app/WhatsApp.

### 6.3 Store listing

- [ ] App name, short description (80 chars), full description (en/hi/mr) accurately describing marketplace, payouts, AI assistant, no misleading earnings claims ("earn ₹X/day" is risky — avoid guarantees).
- [ ] Icon 512×512, feature graphic 1024×500, 4–8 phone screenshots (real app, show post task → pay → accept → track → complete), optional promo video.
- [ ] Category (e.g., Business or House & Home/Productivity), tags, contact details, privacy policy URL.
- [ ] App access instructions for reviewers: provide a **demo worker account + demo employer account** (or test credentials) and note Razorpay test mode instructions; reviewers cannot pass Razorpay real checkout easily — describe how to test (e.g., test account + test card/UPI, or note that payments are real-world services). Include sample flow.

### 6.4 Release & post-release

- [ ] Internal testing → closed testing → production **staged rollout** (10% → 50% → 100%, halt on crash/ANR or payment error spike).
- [ ] Play Console: pre-launch report, Android vitals (crash/ANR), user feedback triage; monitor Sentry, Cloud Monitoring dashboards, Razorpay dashboard, support inbox daily for the first 2 weeks.
- [ ] Rollback: halt rollout in Play Console; server feature flag/min-version check; Cloud Run revision rollback.
- [ ] Data deletion requests + grievance process runbook; incident communication template.

---

## 7. Testing & QA strategy

### 7.1 Test pyramid & tooling

| Layer | Tool | Scope | Gate |
|-------|------|-------|------|
| Typecheck / lint | `tsc --noEmit`, ESLint | whole repo | every PR |
| Unit | Vitest (client/services), node:test (functions) | pure logic, state machine guards, amount/format helpers, signature verification, zod schemas | every PR |
| Rules tests | Firebase Emulator + `@firebase/rules-unit-testing` | Firestore/Storage rules deny-by-default, participant reads, input validation | every PR |
| API integration | Supertest + Firestore/Auth emulators; Razorpay mock (or test-mode sandbox) | every endpoint: auth, role, ownership, state transitions, idempotency, error codes | every PR / merge to main |
| E2E mobile | **Maestro** (or Detox) on Android emulator + 1 physical device | critical journeys in §7.2; runs on staging | pre-release + nightly |
| Load | **k6** (or Artillery) against staging | targets in §4.10 | before launch + quarterly |
| Manual exploratory | real devices | low-end Android, poor network, language switch, accessibility, payment real checkout ₹1 | each release candidate |
| Security review | checklist + `npm audit` + dependency review | authz matrix, secrets, rate limits, PII | before launch + quarterly |

### 7.2 Critical E2E journeys

1. Signup (phone OTP) → role select → home loads; login/logout; account delete.
2. Employer posts gig → pays (Razorpay test/live ₹1) → task becomes active → visible to another account's worker.
3. Worker accepts → start blocked before payment (if pay-after-accept kept) or starts funded task → shares location → completes.
4. Employer confirms completion → payout eligible (→ paid with Route/Payouts) → review.
5. Cancel before assignment → refund; cancel after acceptance per policy.
6. Post job (verified vs unverified employer draft) → worker applies → employer shortlists/rejects/hires → worker withdraws.
7. Assistant chat works, rate limit message after 10 requests/min, language switch hi/mr.
8. Offline / backend down → friendly error + retry; no duplicate submission on double-tap.
9. Push notification received (accept, payment paid, completed, confirmed) + in-app inbox.

### 7.3 Payment & lifecycle test matrix (must all pass in Razorpay **test mode** first)

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Happy path checkout (UPI/card test) → verify | Payment `CAPTURED`, task active, ledger entry, UI success |
| 2 | Signature tampered/invalid | Verify rejected; task not active; audit log; no payout |
| 3 | Client sends amount/order mismatch | Server recomputes amount from task; mismatch rejected |
| 4 | User cancels checkout | Task remains pending; retry available; no charge |
| 5 | Payment failure event | Failure recorded, retry possible, customer notified |
| 6 | Verify called twice with same payload | Idempotent success, single ledger entry |
| 7 | Duplicate webhook (same event id) | 200, no double processing |
| 8 | Webhook before client verify | Webhook settles; subsequent verify returns success |
| 9 | Verify before webhook | Verify settles; webhook no-op success |
| 10 | Network drop after payment, app reopened | Webhook/refresh shows active task |
| 11 | Different user tries to verify/pay someone else's task | `403/404` |
| 12 | Two workers accept same task concurrently | Exactly one succeeds; other `409` |
| 13 | Start without captured payment | Rejected |
| 14 | Non-assigned worker tries start/complete/location | `403` |
| 15 | Double-tap post task (same Idempotency-Key) | One task only |
| 16 | Double-tap pay (order already pending) | Same order returned, no duplicate charge |
| 17 | Cancel before assignment | Refund processed, ledger reversed, task cancelled |
| 18 | Refund webhook | Payment `REFUNDED`, ledger updated, notification |
| 19 | Payout processing duplicate retry | Same idempotency key, single payout |
| 20 | Payout failure then retry | `FAILED → PROCESSING → PAID`, no double pay |
| 21 | Auto-confirm after 72 h (scheduler test) | Task `CONFIRMED`, payout eligible |
| 22 | Dispute before payout | Payout on hold, admin resolve flow |
| 23 | Razorpay API timeout/5xx | Clear error; retry works; no partial state |
| 24 | Webhook bad signature | `401`, nothing changed |

### 7.4 Device / network matrix

- Android 8/9 (low-end 2 GB RAM), Android 11–12, Android 13–14, Android 15/16 latest; 480p/720p/1080p screens; 1 physical device from each major brand you can access.
- Network: Wi-Fi, 4G/5G, throttled 2G/3G (Chrome DevTools-like network shaping / device settings), offline→online transitions, airplane mode during payment.
- Languages: en/hi/mr; long strings; font scaling 130%; TalkBack basics.

---

## 8. Operations

### 8.1 Daily / weekly / monthly routines

| Cadence | Task |
|---------|------|
| Real-time | Alerts: 5xx spike, latency, payment failures, webhook failures, payout stuck, crash spike |
| Daily | Check dashboards (signups, tasks posted/paid/completed, GMV, payouts, disputes, AI errors), support inbox, Play vitals; Razorpay settlement vs ledger reconciliation report |
| Weekly | Review failed payments/payouts, stuck tasks, reports queue, dependency/security updates, backup verification sample, cost vs budget |
| Monthly | SLO/error-budget review, access review (IAM/Firebase admins), restore drill (quarterly), load test (quarterly), privacy/deletion requests audit, policy/compliance check |

### 8.2 Incident runbook (summary)

1. **Detect & declare** (alerts/Sentry/Play vitals/support) — assign incident lead.
2. **Mitigate:** rollback Cloud Run revision / halt Play staged rollout / disable AI or payment creation via feature flag / increase rate limits or scale if capacity.
3. **Communicate:** status note to support; if payments affected, identify impacted payments from `payments`/`webhookEvents` and reconcile with Razorpay dashboard; proactively refund/notify.
4. **Resolve & verify:** replay failed webhooks, retry payouts manually with idempotency keys, restore data if needed.
5. **Post-incident:** blameless review, action items, add test/monitor to prevent recurrence.

### 8.3 Key operational dashboards

- API: req/s, p50/p95/p99, 4xx/5xx by route, instances, cold starts, CPU/memory.
- Payments: orders created, captured, failed, cancelled, verify latency, webhook status/age, stuck payments, refunds, ledger vs Razorpay settlement.
- Tasks: posted → active → assigned → in_progress → completed → confirmed conversion, expired/cancelled, location staleness, route error rate.
- Users: signups by auth method, DAU/WAU, retention (D1/D7), notifications delivered/opened.
- AI: requests/min, errors/429, tokens/day, budget.
- Infra: Firestore ops/errors, Storage, Auth (OTP failures), costs.

---

## 9. Risks & open decisions

| Risk | Impact | Mitigation |
|------|--------|------------|
| Shipping before real backend/payouts done | App Store rejection, broken payments, lost trust, refunds | Enforce Phase 0–2 exit criteria; no production release until live ₹1 task → payout works |
| Escrow/refund/payout legal structure not reviewed (who holds funds; GST/TDS; nodal/escrow rules) | Regulatory/legal exposure; Razorpay account risk | Get CA/lawyer review of flow, policies, ledger, Razorpay Route/Payouts setup; use Razorpay as merchant-of-record facilitator per their compliant flow |
| Identity mismatch bugs (UID vs legacy IDs) | Wrong ownership, broken accept/pay, security | Unify on Firebase UID in Phase 1; delete dual token; add tests for ownership |
| Payment race/duplicate handling | Double payouts, double activation, ledger drift | Single `settlePayment` tx, event dedupe, idempotency keys, reconciliation job, payment test matrix |
| Play Console requirements (closed testing, Data Safety mismatch, target SDK) | Launch delay/rejection | Start closed testing early; audit Data Safety against actual code; check current Play requirements before submit |
| OTP abuse / SMS costs | Cost spike, blocked login | App Check/Play Integrity, rate limits, Firebase phone quotas, monitor anomalies |
| Maps/Routes/AI cost blowout | Surprise bill | Quota caps, caching, per-user AI limits, budget alerts, rounding/throttling |
| Solo/small team bus factor & burnout | Delays, fragile ops | Managed services, CI/CD, runbooks, avoid custom infra; prioritize ruthlessly (scope in §1.2 vs §1.3) |
| Firestore geo-search limitations | Poor "near me" results at scale | Start with area/geohash/grid; add geohash index or migrate search to PostGIS/Algolia later |
| Provider outage (Razorpay/Groq/Google) | Payments/AI unavailable | Graceful errors, retries/backoff, webhook reconciliation, fallback AI provider optional; status page |
| Data breach / PII leak | Legal/reputation | Least privilege, App Check, rules tests, no PII in logs, encrypted storage, audit logs, incident plan |
| Brand inconsistency ("Qythera AI Rojgar" vs "Rojgar Satthii") | Store listing confusion; package permanent | Decide brand before first upload; apply consistently across app, docs, legal pages |

**Open decisions (need owner sign-off before Phase 2):**
1. Escrow-at-posting vs current pay-after-accept flow.
2. Razorpay **Route** (linked accounts, split settlement) vs **RazorpayX Payouts** (disbursement API) — depends on Razorpay onboarding + CA advice.
3. Platform commission % at launch (0% vs 5–10%) and who bears Razorpay fees.
4. Final brand name & domain (`api.<domain>`, privacy/terms URLs).
5. Auth methods at launch: phone OTP required? Email optional? Google?
6. Auto-confirm window (e.g., 72 h) and cancellation/refund policy.
7. Launch city/radius (Nagpur first?) and whether to show approximate location publicly.
8. Android-only vs iOS timing (Razorpay + Maps + Google Sign-In all need iOS config).
9. Admin console: build minimal internal web app now vs script-based admin with guarded endpoints initially.
10. Play Console account: personal vs organization (testing requirement, DUNS, multiple admins).

---

## Appendix A — Environment variables, config and secrets

| Name | Where used | Secret? | Notes |
|------|-----------|---------|-------|
| `EXPO_PUBLIC_API_URL` | Client (bundled) | No | Current `.env`: `http://192.168.31.22:3001/api` (dev only, remove for release). Target: `https://api.<domain>/v1` via EAS build env per profile |
| `GOOGLE_MAPS_ANDROID_API_KEY`, `GOOGLE_MAPS_IOS_API_KEY` | Build-time (`app.config.js` → native Maps SDK) | Restricted key (in binary) | Restrict by package/bundle + signing SHA-1; inject via EAS env/secrets |
| `google-services.json` / `GoogleService-Info.plist` | Build-time → `extra.firebase` (+ native config) | Local-only (gitignored) | Provide to EAS via file secret env; contains public Firebase client config |
| `EXPO_PUBLIC_FIREBASE_DATABASE_URL` | Client fallback if `google-services.json` lacks `firebase_url` | No | Only while RTDB is in use |
| `EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID` | Client fallback if no Web OAuth client in JSON | No | Needed for Google Sign-In |
| `RAZORPAY_KEY_ID` | Server (Functions secret today; Cloud Run secret target) | Yes (server) | Key ID is returned per order to client; treat as server-managed anyway |
| `RAZORPAY_KEY_SECRET` | Server | **Yes** | HMAC verification + Razorpay Basic Auth; never in app/logs/git |
| `RAZORPAY_WEBHOOK_SECRET` | Server (webhook) | **Yes** | Set the same value in Razorpay Dashboard webhook config |
| `GROQ_API_KEY` | Server | **Yes** | AI assistant; budget caps |
| `GOOGLE_ROUTES_API_KEY` | Server | **Yes** | Restrict key to Routes API only |
| `EXPO_PUBLIC_*` in general | Client | Never put secrets | Anything `EXPO_PUBLIC_*` is embedded in the app bundle |
| EAS project id (`extra.eas.projectId`) | `app.json` | No | Already configured |
| Firebase/GCP service accounts | CI/deploy | **Yes** | Workload Identity Federation for GitHub Actions; no long-lived JSON keys in repo |
| `PORT` | `backend/server.js` / Cloud Run | No | Cloud Run sets `PORT` (default 8080); mock defaults 3001 |

**Razorpay dashboard setup (test then live):** create account + complete KYC; generate API keys (key id/secret) → Secret Manager; configure webhook URL `https://api.<domain>/webhooks/razorpay` with `RAZORPAY_WEBHOOK_SECRET` and events (`payment.captured`, `payment.failed`, `refund.created`, `refund.processed`, order/payout/transfer events as applicable); enable UPI/cards/netbanking/wallet; set payment capture to **manual/authorized** (server captures after verification) or auto-capture consistently with the verify flow — current code handles both `authorized` (auto-captures) and already-`captured` payments. Configure Route linked accounts / Payouts as chosen. Use test keys for staging; never mix live keys into staging.

---

## Appendix B — Current repository map (key files)

| Path | Lines / type | Role |
|------|--------------|------|
| `App.tsx` | ~135 | Root stack navigator, role-based routes, error boundary, providers |
| `src/state/AppContext.tsx` | 579 | Global state, bootstrap, sync, all user actions |
| `src/services/api.ts` | 424 | REST client, token storage, 37 endpoint helpers, types |
| `src/services/firebaseAuth.ts` | 143 | Firebase JS SDK init, email/password, Google helper, sign-out |
| `src/services/gigPayments.ts` | 156 | RTDB gig sync/cost, payment + lifecycle callables |
| `src/services/gigRoutes.ts` | 61 | Polyline decode + REST route fetch |
| `src/services/rozgarAssistant.ts` | 28 | AI callable client (unused) |
| `src/services/recommendations.ts` (+ test) | 34 + 36 | Local gig ranking |
| `src/screens/Onboarding.tsx` | 246 | Welcome, role select, login/register |
| `src/screens/WorkerScreens.tsx` | 670 | Worker tabs, gig details, job details |
| `src/screens/EmployerScreens.tsx` | 438 | Employer tabs + `PostGigScreen` |
| `src/screens/GigMapScreen.tsx` | 242 | Live tracking map, location, route |
| `src/screens/AssistantScreen.tsx` | 193 | AI chat UI (REST path today) |
| `src/components/ui.tsx`, `src/components/gigs.tsx` | 165, 302 | UI primitives, `GigCard`, `LiveGigMap` |
| `src/locales/data/gigs.ts` | 192 | Domain types, mappers, area coordinates |
| `src/locales/{en,hi,mr}.json` | 308 keys each | Translations |
| `backend/server.js` | 166 | In-memory mock REST API (dev only) |
| `backend/src/index.ts` | 681 | Cloud Functions v2 (payments, lifecycle, AI, routes, webhook) |
| `backend/src/razorpaySecurity.ts` (+ test) | 12 + 23 | HMAC verification helpers + tests |
| `database.rules.json` | 74 | RTDB security rules |
| `firebase.json` | 18 | Firebase deploy config (DB rules, Functions) |
| `app.json`, `app.config.js`, `eas.json` | — | Expo/EAS app config, Firebase/Maps injection, build profiles |
| `FIREBASE_SETUP.md` | — | Setup commands for Firebase, Razorpay, Groq, Google Sign-In, Maps |
| `start_backend.cmd` | 3 | Starts `node server.js` (dev) |

---

## Appendix C — Current REST surface: client vs mock implementation

**Legend:** ✅ implemented in `backend/server.js` · ⚠️ present but stub/partial · ❌ missing (client call fails)

| Client function (`src/services/api.ts`) | Method & path | Mock status |
|------------------------------------------|---------------|-------------|
| `registerAccount` | `POST /auth/register` | ✅ (in-memory) |
| `loginAccount` | `POST /auth/login` | ✅ (in-memory) |
| `fetchCurrentUser` | `GET /users/me` | ✅ |
| `switchUserRole` | `POST /users/me/switch-role` | ❌ |
| `fetchServiceCategories` | `GET /catalog/service-categories` | ✅ (6 categories) |
| `fetchJobCategories` | `GET /catalog/categories` | ⚠️ returns `[]` |
| `fetchSkillsCatalog` | `GET /catalog/skills` | ⚠️ returns `[]` |
| `fetchLocationsCatalog` | `GET /catalog/locations` | ⚠️ one Nagpur entry |
| `fetchWorkerProfile` / `updateWorkerProfile` | `GET` / `PUT /workers/profile` | ❌ |
| `fetchEmployerProfile` | `GET /employers/profile` | ❌ |
| `fetchOpenLocalGigs` | `GET /local-work/requests?status=open&limit=50` | ✅ (filters `open`) |
| `fetchMyEmployerGigs` | `GET /local-work/my-requests?limit=50` | ✅ |
| `fetchMyWorkerGigs` | `GET /local-work/my-gigs?limit=50` | ✅ |
| `fetchActiveJobs` | `GET /jobs?status=active&limit=50` | ❌ |
| `fetchMyEmployerJobs` | `GET /jobs/mine?limit=50` | ❌ |
| `createJobListing` | `POST /jobs` | ❌ |
| `fetchMyApplications` | `GET /applications?limit=50` | ❌ |
| `applyToJob` | `POST /applications` | ❌ |
| `withdrawJobApplication` | `PATCH /applications/{id}/status` | ❌ |
| `publishLocalGig` | `POST /local-work/requests` | ✅ |
| `acceptLocalGig` | `POST /local-work/requests/{id}/accept` | ✅ (`open → assigned`) |
| `startLocalGig` | `POST /local-work/requests/{id}/start` | ✅ (no payment check server-side) |
| `completeLocalGig` | `POST /local-work/requests/{id}/complete` | ✅ |
| `markLocalGigArrived` | `POST /local-work/requests/{id}/arrive` | ✅ (requires `in_progress`) |
| `fetchLocalGigRoute` | `GET /local-work/requests/{id}/route` | ❌ |
| `fetchSavedBookmarks` | `GET /saved-jobs` | ❌ |
| `addSavedBookmark` | `POST /saved-jobs` | ❌ |
| `removeSavedBookmark` | `DELETE /saved-jobs/{id}` | ❌ |
| `updatePreferences` | `PUT /preferences` | ❌ |
| `fetchNotifications` | `GET /notifications?limit=30` | ❌ |
| `markNotificationRead` | `POST /notifications/{id}/read` | ❌ |
| `fetchWorkHistory` | `GET /work-history` | ❌ |
| `submitReview` | `POST /reviews` | ❌ |
| `submitReport` | `POST /reports` | ❌ |
| `fetchAiSessions` | `GET /ai/sessions` | ❌ |
| `sendAiMessage` | `POST /ai/sessions/message` | ❌ |

**Cloud Functions vs client wiring:** `createGigPaymentOrder` ✅ used · `verifyGigPayment` ✅ used · `acceptGigTask` / `startGigTask` / `completeGigTask` / `confirmGigCompletion` ✅ used · `chatWithRozgarAssistant` ❌ not called (screen uses REST AI) · `getGigRoute` ❌ not called (client uses REST route) · `razorpayPaymentWebhook` ⚠️ implemented, must be registered in Razorpay Dashboard.

**Other mock-server notes:** `GET /api/health` exists (`{status:'ok'}`) · CORS `*` · no HTTPS · no body-schema validation beyond manual checks · `server.js` is not Express (plain `node:http`) despite older docs/comments · binds `0.0.0.0` so a phone on the same LAN can reach it.

---

## Appendix D — Glossary

| Term | Meaning |
|------|---------|
| **Gig / Task** | One-time local service job with a fixed payout |
| **Job opening** | Longer-term employment listing (salary, type, mode, vacancies); distinct from a gig |
| **Payout** | Money owed/transferred to the worker for a completed, confirmed task |
| **Escrow (in this doc)** | Platform holds customer funds (captured payment) until task completion is confirmed; then releases payout |
| **Capture** | Razorpay payment state where funds are actually taken (vs `authorized` hold) |
| **Idempotency** | Repeating the same request (retry, double tap, duplicate webhook) has the same effect as doing it once |
| **HMAC** | Keyed hash used to verify Razorpay order signatures and webhook bodies |
| **App Check / Play Integrity** | Google attestation that requests come from your genuine app on a genuine device |
| **PITR** | Firestore point-in-time recovery (restore to any timestamp in the last 7 days) |
| **RPO / RTO** | Max acceptable data loss / max acceptable recovery time after an incident |
| **SLO / SLI** | Service-level objective (target) / indicator (measured signal) |
| **RLS** | Firestore/Storage security rules (row-level equivalent) |
| **FCM** | Firebase Cloud Messaging (push notifications) |
| **UID** | Firebase Authentication user identifier (target: the only user ID) |
| **TTL** | Firestore policy that auto-deletes documents after `expiresAt` |

---

*This document reflects the repository state on 25 Dec 2026; re-verify counts, routes and test results as code changes. It is a technical design aid, not legal, tax or financial advice.*
