# Amma's General Store AI

A voice-first credit (udhaar) ledger for a village general store. The shopkeeper talks to an AI assistant in **Telugu, English or a mix**; the assistant understands the sentence, asks for anything missing, shows a **green / red confirmation card**, and saves the credit only after she confirms. The app interface itself is **English only**.

```
client/   React Native + Expo + TypeScript (Android/web)  -> talks to Gemini Live over our authenticated WebSocket proxy
server/   Node.js + Express + TypeScript + MongoDB Atlas  -> auth, money maths, tool execution, Gemini proxy
```

## How a voice bill works

1. App asks `POST /api/ai/gemini-session`. The server checks its Gemini configuration; the permanent Gemini key never reaches the client.
2. The client opens an authenticated WebSocket to the backend. The backend connects to Gemini Live and proxies session frames.
3. Amma says: *"Ramesh took two kilos of rice at 50 and a litre of oil for 150."* The model calls `preview_credit_transaction`. The phone forwards the call to `POST /api/ai/tools/:name`, the **server** finds/validates the customer, products, quantities, prices, **computes every amount in integer paise** and stores a *pending* bill. Nothing touches balances or stock.
4. The Confirmation screen opens (customer, items, rates, amounts, total, Credit, green/red buttons). The assistant reads the total aloud.
5. **Green button** (or saying "yes"/"avunu"/"sare") -> `confirm_credit_transaction` -> one MongoDB transaction creates the Transaction, increments the customer's debt, creates the customer if new, and reduces stock only when stock is tracked and sufficient. **Red button / "no"** -> pending bill discarded, nothing changes.

### Safety rules that are enforced in code (not just in the prompt)
| Rule | Where |
|---|---|
| AI never writes to MongoDB; only authenticated server functions do | `server/src/services/aiService.ts` |
| Amounts are never computed by the model | `server/src/utils/money.ts` (integer paise, milli-unit quantities) |
| Nothing saved before confirmation (pending bills live in a separate collection) | `PendingTransaction` model |
| Confirmation tied to the exact pending bill; newer preview supersedes older | `previewTransaction` / `confirmPending` |
| Duplicate submissions never double-charge | unique `{ownerId, idempotencyKey}` index + idempotent confirm |
| Voice "yes" must really be heard *after* the bill appeared, else the model's confirm call is rejected | `VoiceContext.tsx` gate |
| No duplicate customers; similar names ("Ramesh" / "Rakesh") must be clarified | unique `{ownerId, normalizedName}` + `findMatches` |
| Totals re-validated from scratch at commit; balance can be reconciled against records | `confirmPending`, `GET /customers/:id` -> `reconciled` |
| JWT auth, bcrypt hashes, zod validation, helmet, rate limits, audit log, no raw audio stored | `server/src/middleware`, `AuditLog` |

> Money is stored and sent as **integer paise** (₹250 = `25000`). The AI tools use rupees.

## 1. Prerequisites
- Node.js 18+ (20 LTS recommended), npm
- A MongoDB Atlas account (free M0 works)
- A Gemini API key with access to the Live API
- Android Studio (SDK + emulator) **or** an EAS account for cloud builds; a real Android phone is best for testing voice

## 2. MongoDB Atlas
1. Create a cluster -> **Database Access**: add a user + password.
2. **Network Access**: allow your IP (or `0.0.0.0/0` for testing; restrict in production).
3. **Connect -> Drivers**: copy the `mongodb+srv://...` URI into `MONGODB_URI`, adding a database name (`/ammas-store`).
Atlas clusters are replica sets, so multi-document **transactions work**. Transaction writes require a replica set; standalone MongoDB instances cannot safely run the ledger's multi-document commits.

## 3. Server
```bash
cd server
npm install
cp .env.example .env        # fill in MONGODB_URI, JWT_SECRET, GEMINI_API_KEY
npm run seed                # optional: demo login amma@example.com / amma12345 + sample data
npm run dev                 # http://localhost:4000   (GET /health to check)
npm test                    # money-arithmetic unit tests
npm run build && npm start  # production
```
Environment variables: `PORT`, `MONGODB_URI`, `MONGODB_DB_NAME` (defaults to `ammas-store`), `JWT_SECRET` (16+ chars), `JWT_EXPIRES_IN`, `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, and `CORS_ORIGIN`. Set `CORS_ORIGIN` to the exact deployed website origin(s) in production; wildcard CORS is rejected there.

**Gemini setup:** set `GEMINI_API_KEY` in `server/.env` only. Never put it in the Expo environment. The backend makes the upstream Gemini Live connection.

For a phone to reach the server, deploy it (Render, Railway, Fly.io, a VPS - **use HTTPS**) or use your computer's LAN IP while testing.

### Deploy the backend on Render

The root `render.yaml` configures the service to build and start from `server/`. For an existing Render web service, use these settings (or create/sync it as a Blueprint):

- **Root Directory:** `server`
- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm start`
- **Health Check Path:** `/`

Set `MONGODB_URI` to your MongoDB Atlas connection string and `CORS_ORIGIN` to the exact deployed client origin(s). `JWT_SECRET` is generated by the Blueprint; `GEMINI_API_KEY` is optional unless using the Gemini voice assistant. The `/health` endpoint reports database readiness and returns `503` until MongoDB is connected and initialized, so Render's process health check uses `/`.

## 4. Client (Android)
Native microphone/audio integrations require an **Expo development build** - *Expo Go will not work*.
```bash
cd client
npm install
npx expo install --fix            # aligns package versions with the installed Expo SDK
cp .env.example .env              # EXPO_PUBLIC_API_URL
```
`EXPO_PUBLIC_API_URL` examples: Android emulator `http://10.0.2.2:4000`, web on the same computer `http://localhost:4000`, real phone on Wi-Fi `http://192.168.x.x:4000`, deployed `https://api.yourdomain.com`. It can also be changed later inside the app (Login -> *Server address*, or Settings). `localhost` on an Android device points to that device, not your computer.

For the Gemini voice assistant, set `GEMINI_API_KEY` in **`server/.env` only**. Never add it to the client environment. `/health` confirms only whether a key is configured; a live session must complete before Gemini can be reported connected.

**Run on a device/emulator (local build)**
```bash
npx expo run:android              # generates ./android, builds, installs the dev client
npm start                         # Metro bundler (dev client)
```
**Build an installable APK (cloud, no Android Studio)**
```bash
npm i -g eas-cli && eas login
eas build -p android --profile preview      # signed APK you can send to the phone
eas build -p android --profile production   # .aab for Google Play
```
Before a production APK or deployed website build, set `EXPO_PUBLIC_API_URL` (and `EXPO_PUBLIC_API_URL_ANDROID` if set) to the deployed backend's HTTPS origin in the build environment. Production builds reject localhost, emulator, and private-network URLs; local defaults are for development only.
**Local release APK:** `npx expo prebuild -p android && cd android && ./gradlew assembleRelease` -> `android/app/build/outputs/apk/release/`.
Tip: add an `icon` and `android.adaptiveIcon` to `app.json` before publishing.

## 5. REST API (all except auth need `Authorization: Bearer <jwt>`)
| Method & path | Purpose |
|---|---|
| POST `/api/auth/register`, `/api/auth/login` | Create account / log in |
| GET `/api/customers`, GET `/api/customers/search?q=`, POST `/api/customers`, GET `/api/customers/:id` | Customers (only `name` required) |
| GET/POST `/api/products`, PUT `/api/products/:id` | Products & stock |
| POST `/api/transactions/preview` | Validate + calculate -> pending bill (nothing saved) |
| POST `/api/transactions/confirm` `{pendingId}` | Commit (idempotent; optional `Idempotency-Key` header) |
| POST `/api/transactions/cancel` `{pendingId}` | Discard pending bill |
| GET `/api/transactions`, GET `/api/transactions/customer/:customerId` | History |
| GET `/api/dashboard/summary` | Home dashboard |
| POST `/api/ai/session` | Mint short-lived OpenAI Realtime credentials |
| POST `/api/ai/tools/:name` | Execute an assistant tool (find_customer, find_product, calculate_credit_bill, preview_credit_transaction, create_customer, confirm_credit_transaction, cancel_pending_transaction, get_customer_balance, get_customer_history) |

## 6. Test checklist (Phase 5)
- **Calculations:** `npm test` in `server`; then say the Ramesh example -> card must show 2 kg × ₹50 = ₹100, 1 litre × ₹150 = ₹150, total ₹250.
- **Missing info:** say "Ramesh took rice" -> assistant must ask quantity, then price; it must never invent them.
- **New customer:** "New customer Suresh took 2 kg rice for 100 rupees on credit" -> card shows *NEW CUSTOMER* and "Create Customer & Save Debt".
- **Similar names:** create Ramesh, then say "Ramesha took rice..." -> assistant must ask which one.
- **Cancel:** red button -> no customer, balance or stock changes; assistant says the cancellation sentence.
- **Duplicate tap:** double-tap green -> only one transaction (`GET /customers/:id` shows `reconciled: true`).
- **Corrections / interruptions:** change a price mid-bill; talk over the assistant; press *Stop speaking*.
- **Connection loss:** toggle airplane mode -> "Reconnecting…", then recovery (a waiting bill is re-announced) or a clear error with a retry mic.
- **Telugu & mixed speech:** try all three; names are stored in English letters so the same person is never duplicated.
- **Accessibility:** large buttons (64 px+), one question at a time, English UI, high contrast.

## 7. Notes & limits
- Only **credit** entries exist (as specified). Recording payments/repayments is a natural next feature (`transactionType: 'payment'`).
- Customer names that the speech model transcribes in different spellings are handled by fuzzy matching + clarification, not silently merged.
- Pending bills expire after 30 minutes.
- Realtime API model names and event names change over time; they are isolated in `server/src/services/aiService.ts` and `client/src/context/VoiceContext.tsx`.
