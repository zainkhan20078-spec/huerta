# Huerta — Architecture

Till, stock and supplier-invoice system for **3 shops in Zaragoza** (Shop 1, Shop 2, Shop 3):
AI-assisted wholesale unloading, owner price review, touchscreen POS with a serial scale,
inter-shop transfers approved from Telegram/WhatsApp, nightly reports and a 04:30 buying advisor.
The owner's brief is [docs/SPEC.md](docs/SPEC.md).

This document is for the people who maintain the code: how it is organised, the rules every
change follows, and the contracts between browser, server and database. The schema is documented in
[docs/DATABASE.md](docs/DATABASE.md), the bot and crons in [docs/AUTOMATION.md](docs/AUTOMATION.md),
running it in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/OPERATIONS.md](docs/OPERATIONS.md).
When the code and this file disagree, fix whichever is wrong in the same change.

---

## 1. Stack and rules

| Concern | Choice |
|---|---|
| Framework | **Next.js 16.5** App Router, TypeScript strict, React 19.3, Turbopack |
| Styling | Tailwind CSS v4 (CSS-first `@theme` tokens in `src/app/globals.css`) |
| DB | Supabase Postgres (**target PG 15 compatibility**), Realtime, Storage |
| AI | Google Gemini `gemini-2.5-flash` via `@google/genai`, structured JSON output |
| Validation | **Zod 4** on every mutation input and every untrusted read (AI output, RPC jsonb, Realtime) |
| Icons | `lucide-react` only |
| Hosting | Vercel, functions in `fra1` (Frankfurt), next to the Supabase project |
| Tests | Vitest (`tests/**`), PGlite (in-process Postgres) for SQL, Playwright (`e2e/**`) |

**Next.js 16 specifics** (read `node_modules/next/dist/docs/` before using an unfamiliar API):
- `middleware.ts` is **renamed `proxy.ts`** (`src/proxy.ts`, export `proxy`). Node runtime by default.
- `params`, `searchParams`, `cookies()`, `headers()` are **async** (`await params`).
- `cacheComponents` is **off**: classic dynamic rendering; pages that read cookies are dynamic.
  Route handlers export only `maxDuration` where it matters; `runtime` and `dynamic` are the defaults.
- `src/instrumentation.ts` runs `register()` once per server start and `onRequestError()` for
  errors Next catches (§4.5).
- Server-action cache APIs: `revalidatePath(path)`, `refresh()` (from `next/cache`). `revalidateTag` needs 2 args.
- `next lint` no longer exists: `npm run lint` (= `eslint --max-warnings 0`). ESLint includes the
  **react-hooks v7** rules as errors: no synchronous `setState` in `useEffect`, no `ref.current` during
  render, no impure calls (`Date.now()`, `Math.random()`, `crypto.randomUUID()`) during render.
- `next dev` writes to `.next/dev`, so `next build` can run next to it, but only one `next dev` per folder.

**Rules (every change):**
1. **Zero `any`** (explicit or `as any`). Use `unknown` + Zod. No `@ts-ignore`/`@ts-expect-error`/`eslint-disable`.
2. **Parse once at the boundary.** Every mutation input is Zod-validated (`parseInput`/`parseBody`);
   every database, RPC, Realtime and AI value is Zod-parsed when it arrives (`readRows`, `callRpc`, `DbNum`).
3. Never read `process.env` at module top level: use the lazy getters in `src/lib/env.ts`.
   `next build` must pass with **no env vars set** (CI builds that way).
4. **Stock and money writes go through RPCs** (one Postgres function per business operation, called by
   the server with the service role). Bookkeeping columns may be updated directly:
   `stock_transfers.notified_at` / `notification_*` and `invoice_lines.proposed_image_url`.
   The browser never writes to Supabase.
5. Money and weight math only through `src/lib/money.ts` (integer sub-units, half-up). Grams are integers everywhere.
6. Business dates are **Europe/Madrid** days (`src/lib/time.ts`; SQL: `(ts AT TIME ZONE 'Europe/Madrid')::date`).
7. User-facing text in plain **Spanish**, sentence case, one name per action. "Caja" is a crate or one
   till ("Caja Tienda 1"); the three tills together are "tiendas". The spec's English labels are now:
   "Escanear facturas", "Escanear cajas", "Publicar en las 3 tiendas", "¿Cuántas cajas de …?" + "¿En qué
   tienda descargas?", "Añadir a mano", "Otras tiendas", "Pedir traspaso", "Margen sobre coste (%)",
   "Precio de venta (€/kg)"; "Cobrar" and "OFERTA" are unchanged. Bot messages and reports keep their
   own wording.
8. **One rhythm per kind of work.** Route handlers use `route()`, server actions `action()`, the browser
   `requestJson()` / `useMutation()` (§4, §7). Expected failures are thrown as `AppError`; nothing returns error objects.
9. **One logger: `src/lib/log.ts`** (§4.5). Nothing else in `src/` calls `console.*` (ESLint `no-console`
   is an error everywhere but `log.ts`). Never log secrets, PINs, tokens, full images or personal data.
10. **No silent fallbacks**: every failure is either answered (an `AppError` the user sees) or logged.

---

## 2. Directory map

```
src/app/                      pages and layouts (App Router)
  page.tsx, login/            launcher, PIN sign-in (login/actions.ts: loginWithPin)
  pos/[shopId]/               the till (page, error, loading)
  admin/                      owner dashboard, unloading/pricing (actions.ts, unloading/actions.ts), the day
                              close (cierre/), what to buy (compra/) and the switches (ajustes/)
  api/                        route handlers (§4.6), all through route()
  error.tsx, global-error.tsx, not-found.tsx
src/instrumentation.ts        production env check at start; onRequestError logging
src/proxy.ts                  optimistic access gate (§5)
src/components/ui/            design-system primitives (§8.2)
src/components/product/       ProductTile, CategoryIcon (shared by till and owner screens)
src/components/pos/, admin/   screens of each module
src/hooks/                    client hooks (§7.3): useMutation, useTransient, useSaleQueue, useCheckout,
                              useSpoilageMode, useLiveCatalog, useSerialScale / useScaleSnapshot
src/lib/                      shared and server code
  errors.ts, http.ts, actions.ts, log.ts, env.ts      the server bases (§4)
  contracts.ts                Zod schemas and limits shared by browser and server
  money.ts, time.ts, shops.ts, images.ts, cn.ts       pure helpers (client-safe)
  auth/                       sessions, PIN limiter, page guards, bearer secrets
  supabase/                   service client, readRows/DbError, callRpc/RPC_ERRORS, DbNum/DbInt/DbId, generated types
  client/                     browser-only: requestJson, AI uploads, image compression, draft edits
  ai/, storage/               Gemini extraction, crate analysis, uploads and file sniffing
  pos/, offline/, scale/, audio/   till logic, offline sale queue, serial scale, chime
  admin/                      owner-screen queries and pricing
  day-close/, purchase/       /admin/cierre and /admin/compra: loader, pure view model, CSV
  features/                   the switches of "Funciones": registry, rules, server and client helpers (§4.9)
  bot/, notifications/, reports/, forecast/   owner bot, transfer alerts, nightly report, buying advisor, cron runner
  demo/                       local demo backend (docs/DEMO.md); never active in production
supabase/migrations/          the schema (frozen baseline + later files), supabase/seed.sql (demo only)
supabase/local-stubs.sql      Supabase stand-ins for local copies (SQL tests, types, demo); never pushed
scripts/                      gen-db-types.mjs, demo-reset.mjs, lib/schema.mjs (schemaScripts(): stubs + migrations)
tests/                        Vitest: api/, app/, auth/, lib/, pos/, admin/, ai/, automation/, sql/, demo/, ops/
e2e/                          Playwright suite against the demo backend (§9; support/ holds the fixtures)
.github/workflows/            CI (ci.yml) and e2e (e2e.yml)
```

---

## 3. Database

The schema lives in `supabase/migrations/` and is documented in **[docs/DATABASE.md](docs/DATABASE.md)**,
the single source for tables, views, functions and grants:

- 3.1–3.4 Enums, tables, indexes, views: [DATABASE.md §1, §4](docs/DATABASE.md#1-entities).
- 3.5 Functions (RPC): [DATABASE.md §3](docs/DATABASE.md#3-functions-rpc).
- 3.7–3.8 Realtime, Storage, RLS and grants: [DATABASE.md §5](docs/DATABASE.md#5-security-model).
- TypeScript mirror: `src/lib/supabase/database.types.ts`, generated by `npm run db:types`
  (`npm run db:types:check` fails when it is stale).
- The baseline migration is frozen since the first production deploy; every change is a new migration
  file that sorts last (CI job "migrations are append-only", [DATABASE.md](docs/DATABASE.md#changing-the-schema)).

### 3.6 RPC error convention
Functions fail with `raise exception '<CODE>' using detail = '<texto>', errcode = 'P0001';` (CODE in
UPPER_SNAKE). PostgREST surfaces it as `{ code: "P0001", message: "<CODE>" }`. `callRpc()`
(`src/lib/supabase/rpc-errors.ts`) maps a known code to an `AppError` through `RPC_ERRORS`:
404 for a missing row (`SHOP_NOT_FOUND`, `UNKNOWN_PRODUCT`, `TRANSFER_NOT_FOUND`, …), 422 for invalid
input or a business rule (`INVALID_PAYLOAD`, `SALE_TOO_OLD`, `CRATES_EXCEED_REMAINING`), 409 for every
other state conflict; never 401. SQLSTATEs map to 422 `CHECK_VIOLATION` (23514), 404 `NOT_FOUND`
(23503), 409 `DUPLICATE` (23505), 422 `INVALID_PAYLOAD` (22P02), 422 `OUT_OF_RANGE` (22003) and
503 `NOT_DEPLOYED` (PGRST202). Anything else is a `DbError` (503 `DB_UNAVAILABLE`).
**A new `raise exception` code needs an entry in `RPC_ERROR_CODES` and `RPC_ERRORS`**:
`tests/lib/supabase/rpc-errors.test.ts` checks that they and the codes the migrations raise are the same
set (none missing, none left over).

---

## 4. Server: request rhythm and HTTP API

### 4.1 Route handlers (`src/lib/http.ts`)
Every `src/app/api/**/route.ts` export is wrapped in `route(source, handler)`, and the handler runs
the same stages in the same order:

```ts
export const maxDuration = 30; // only where the default is not enough
export const POST = route("pos/spoilage", async (request) => {
  const session = await requireSession();                                            // 1 authenticate
  const input = await parseBody(request, SpoilageRequestSchema, "Merma no válida");  // 2 parse
  assertShopAccess(session, input.shop_id);                                          // 3 authorize
  const r = await callRpc(getServiceClient(), "record_spoilage", { … }, SpoilageResponseSchema); // 4 call
  return jsonOk(r, { status: r.duplicate ? 200 : 201 });                             // 5 respond
});
```

`route()` catches every throw, turns it into the envelope `{ error: { code, message, details? } }`
(`message` is the Spanish text to show), logs unexpected failures once (`route.failed`) and sets
`Cache-Control: no-store` on every answer. `jsonError()` is only for deliberate non-error states
(e.g. 501 `REALTIME_NOT_CONFIGURED`).

### 4.2 Server actions (`src/lib/actions.ts`)
Every `"use server"` export returns `action(source, access, run)`: `"owner"` calls `requireOwner()`
first, `"public"` is only the PIN login. Inside `run`: `parseInput` → `callRpc`/`readRows` →
`revalidatePath` → return the data. The result is `ActionResult<T>` =
`{ ok: true, data } | { ok: false, error: { code, message, fieldErrors? } }`; actions never throw to
the client (`redirect()`/`notFound()` still pass through). Unexpected failures are logged once (`action.failed`).

### 4.3 Errors (`src/lib/errors.ts`)
Throw `AppError(status, code, message, details?)` for every expected failure; `ValidationError` (400
`VALIDATION_ERROR`, `details` = field errors such as `"items.0.grams_sold" → ["…"]`) comes from
`parseInput`/`parseBody`. `describeError()` is the only place that turns anything else into a status:

| Thrown | Answer |
|---|---|
| `ValidationError` / `AppError` | its own status, code and message (unexpected when ≥ 500) |
| `ConfigError` (src/lib/env.ts) | 503 `NOT_CONFIGURED` "Servicio no configurado. Revisa las variables de entorno." |
| `DbError`, timeout, abort | 503 `DB_UNAVAILABLE` "No se pudo acceder a la base de datos. Inténtalo de nuevo." |
| anything else | 500 `INTERNAL_ERROR` "Error interno. Inténtalo de nuevo." |

Auth failures are `AuthError`s (`src/lib/auth/auth-error.ts`): 401 `UNAUTHENTICATED` "Sesión caducada.
Introduce el PIN.", 403 `FORBIDDEN` (owner only / other shop), 401 "No autorizado." for machine callers.
AI failures come from `aiAppError()` (`src/lib/ai/errors.ts`): 504 `AI_TIMEOUT`, 429 `AI_RATE_LIMITED`,
422 `AI_BLOCKED`/`AI_INVALID_INPUT`, 502 `AI_BAD_OUTPUT`, 503 `AI_UNAVAILABLE`/`AI_NOT_CONFIGURED`.

### 4.4 Database access (`src/lib/supabase/`)
- `getServiceClient()` (server only, bypasses RLS): queries abort after 8 s, any request (Storage
  included) after 15 s. Bucket names only from `STORAGE_BUCKETS`.
- Reads: `readRows(source, schema, await query)` returns the parsed rows or throws `DbError`.
  Single row: `schema.nullable()` + `.maybeSingle()`; `null` means not found (throw a 404 `AppError`).
- RPCs: `callRpc(db, fn, args, schema)` (§3.6). Use `z.unknown()` for void functions.
- Values: `DbNum`, `DbInt`, `DbId` (`values.ts`) for every database, RPC and Realtime value;
  `z.coerce` only for form fields and query strings.
- Shops: `loadShops(db)` (throws `DbError`); `loadShopsOrLabels(db, source)` only where the names are
  labels (launcher, PIN screen, till tab title, the owner's approve action, bot and transfer-alert texts): a failed read logs
  `shops.names_unavailable` and falls back to "Shop 1"… Client-safe `shopLabel(id)` and `shopName(shops, id)`
  (`src/lib/shops.ts`).

### 4.5 Logging and monitoring (`src/lib/log.ts`, `src/instrumentation.ts`)
`log.info | warn | error(event, fields?, err?)` writes ONE JSON line. Events are dotted lower-case
(`"<area>.<what>"`); fields are primitives only; fields named like a secret (`pin`, `secret`, `token`,
`password`, `authorization`, `cookie`) are written as `"[redacted]"`; errors are reduced to
`{ name, message ≤ 300, code }` without stacks. `error` = needs a person, `warn` = degraded but
answered, `info` = normal milestone. `route()` and `action()` already log unexpected failures: do not
log again before rethrowing. `onRequestError` logs `request.unhandled` with the `digest` the error
screens show as "Ref.". `register()` runs `assertProductionEnv()` when a production server starts, so a
missing variable stops the deploy instead of the first sale. `GET /api/health` probes the database
(docs/OPERATIONS.md §1).

### 4.6 HTTP API
Shared Zod schemas live in `src/lib/contracts.ts` (and `src/lib/pos/schemas.ts`). Every error is the
envelope of §4.1; 401/403 come from §5, a body that fails its schema is 400 `VALIDATION_ERROR`, and a
database failure is 503 `DB_UNAVAILABLE` (§4.3; 503 `NOT_CONFIGURED` for missing variables). The till
parks 4xx sales and retries 5xx ones.

| Route | Auth | Request | Answer |
|---|---|---|---|
| `POST /api/pos/sales` | staff of the shop / owner | `RecordSaleRequest` | 200 `RecordSaleResponse` (`duplicate: true` on replays). 404 `SHOP_NOT_FOUND`/`UNKNOWN_PRODUCT`, 409 `SALE_ID_CONFLICT`, 422 `SALE_TOO_OLD`/`INVALID_PAYLOAD` |
| `POST /api/pos/spoilage` | staff of the shop / owner | `{ event_id uuid, shop_id, product_id uuid, grams int 1..100000, note? ≤ 200 }` | 201 `{ ledger_id, duplicate, remaining_grams }`; 200 when `duplicate`. 404 `SHOP_NOT_FOUND`/`UNKNOWN_PRODUCT`, 409 `SPOILAGE_ID_CONFLICT`, 422 `INVALID_PAYLOAD` |
| `POST /api/pos/transfers` | staff of `to_shop_id` / owner | `TransferRequestInput` (1..`MAX_CRATES_PER_TRANSFER` = 50 crates) | 201 `{ transfer, duplicate: false, notification }`; 200 for a double-tap replay (not notified again). 404 `SHOP_NOT_FOUND`/`UNKNOWN_PRODUCT`, 422 `INVALID_PAYLOAD` |
| `GET /api/pos/inventory` | any session | — | `{ products, inventory, max_ledger_id, transfers, features? }` (polling fallback and reconciliation; one `till_snapshot()`, which carries the switches) |
| `POST /api/ai/parse-invoices` | owner | multipart `files`: jpeg, png, webp, heic, heif or pdf, ≤ `UPLOAD_LIMITS.bytesPerFile` (4 MB) each, and per request at most `filesPerRequest` (8) files and `bytesPerRequest` (4 MB). The browser (`uploadBatches`/`parseInvoices`, `src/lib/client/ai-api.ts`) splits a bigger selection into such requests, sends them one after another and merges the answers | 200 `ParseInvoicesResponse` (per-file `errors[]`). 413 `PAYLOAD_TOO_LARGE` "Demasiados datos en un envío (máximo 4 MB)…", 422 `NO_READABLE_INVOICES`, AI errors (§4.3) |
| `POST /api/ai/analyze-crate-photo` | owner | multipart `photo` (1 image ≤ 4 MB) and optional `invoice_line_ids` (JSON array of uuids: the drafts plus the published lines with crates left). Absent, empty or longer than `MAX_DRAFT_CANDIDATES` (200, `contracts.ts`): the server's default set, every draft plus the lines published in the last 7 days with crates left. At most `MAX_DRAFT_CANDIDATES` candidates either way | 200 `AnalyzeCratePhotoResponse`. 413 `FILE_TOO_LARGE`, 422 `UNREADABLE_PHOTO` (Spanish reason), 409 `NO_DRAFT_LINES`, AI errors. It never writes `proposed_image_url`: `confirmUnloading` attaches the crop |
| `POST /api/notifications/transfer-request` | session (owner, or staff of the requesting shop) or `Bearer INTERNAL_API_SECRET` | `{ transfer_id }` | 200 `{ delivered, channel, error? }` (also when no bot is configured: `delivered: false, channel: "none", error: "NOT_CONFIGURED"`); 502 with the same body when the provider failed. 404 `TRANSFER_NOT_FOUND`, 409 `TRANSFER_NOT_PENDING`, 500 `NOTIFY_FAILED` |
| `POST /api/webhooks/bot` | Telegram `X-Telegram-Bot-Api-Secret-Token` / Twilio `X-Twilio-Signature` | provider payload | 200 always after authentication (avoids retry storms). 401 / 403 `INVALID_SIGNATURE` before it |
| `GET /api/cron/nightly-report`, `GET /api/cron/morning-forecast` | `Bearer CRON_SECRET` (required) or `Bearer INTERNAL_API_SECRET` | `?date=YYYY-MM-DD&force=1&dry_run=1` | 200 with `sent: true`, `skipped: "OUTSIDE_WINDOW" \| "ALREADY_RAN"`, or the dry-run text. 503 `NOT_CONFIGURED` (no `CRON_SECRET`, or no bot channel), 502 `DELIVERY_FAILED` `{ job, date, channel, delivery_error }`; both mark the run failed |
| `GET /api/auth/realtime-token` | any session | — | `{ token, expires_at }`, or 501 `REALTIME_NOT_CONFIGURED` (the tills poll) |
| `POST /api/auth/logout` | none | — | 303 to `/` |
| `GET /api/health` | none | — | 200 `{ status: "ok", db: "up", commit }` / 503 `{ status: "degraded", db: "down", commit }` |
| `/api/demo-supabase/*` | demo keys | Supabase REST/Storage | Demo backend; 404 unless `DEMO_MODE=1` outside production (docs/DEMO.md) |

Request bodies stay under Vercel's 4.5 MB limit: the largest is a 4 MB upload plus 256 KiB of
multipart overhead. Server actions accept 1 MB.

### 4.7 Server actions (owner only unless noted)
`src/app/admin/unloading/actions.ts`: `confirmUnloading`, `undoUnloading`, `publishDrafts`,
`createManualItem`. `src/app/admin/actions.ts`: `approveTransfer`, `rejectTransfer`.
`src/app/admin/ajustes/actions.ts`: `changeFeatureSwitches`, `restoreFeatureDefaults`.
`src/app/login/actions.ts`: `loginWithPin` (public). All Zod-validated with the schemas in `contracts.ts`.

### 4.9 Feature switches ("Funciones", `/admin/ajustes`)
Every feature the owner can switch is one entry in `src/lib/features/registry.ts` (name, one Spanish sentence,
group, default, per shop, `requires`, `locked`, warnings, keep-one rule). The menu, the storage (overrides
only, DATABASE.md §3), the tills and the change history read the entry. **To add a feature**, add the entry
and guard its call sites:

```ts
// src/lib/features/registry.ts
loyalty_points: { name: "Puntos", description: "Suma puntos a cada venta; apagado, no se suman.", group: "caja", defaultOn: true, perShop: true, affectsTills: true },
// route or action: 403 FEATURE_OFF when off
await requireFeature("loyalty_points", shopId);
// job or message
if (await featureOn("loyalty_points")) …
// component under a <FeaturesProvider>
const on = useFeature("loyalty_points");
// scheduled job: { name, feature: "loyalty_points", compute }
```

- Off is enforced on the server and only hides on screen; nothing is deleted.
- `POST /api/pos/sales` never reads the switches: a sale made or queued offline is always accepted.
- Reading never fails: the last switches the server read, then the registry defaults. A till also remembers
  the last ones it received, and applies a change only between tickets.
- The scale simulator is off unless the owner switches it on, except in the two demos (`demoShops` in the
  registry). A simulated weight is refused where weights are accepted
  (`checkScaleWeight`); the server cannot tell a simulated sale from a real one.
- `settingsStore()` is the only reader and writer. In the public demo it keeps each visitor's switches in
  their own browser (`src/lib/public-demo/visitor-switches.ts`): nothing is stored, and a till that sells
  there stays on.
- The weekly closing days are edited in "Funciones" too: the day close and the buying screen need them, and
  either can be switched off.

### 4.8 Owner notification contract (`src/lib/notifications/transfer.ts`)
```ts
type NotifyResult =
  | { delivered: true; channel: "telegram" | "whatsapp" }
  | { delivered: false; reason: "not_configured" | "not_found" | "not_pending" | "load_failed" | "internal" }
  | { delivered: false; reason: "provider"; provider: "telegram" | "whatsapp"; code: string };
notifyTransferRequest(transferId: string): Promise<NotifyResult>; // never throws
notificationSummary(result: NotifyResult): { delivered: boolean; channel: "telegram" | "whatsapp" | "none"; error?: string }; // the wire form
```
`POST /api/pos/transfers` calls it right after creating the pending transfer; a failed alert is
reported in `notification`, never as a failed request.

---

## 5. Auth model

- **PIN gate** (`/login`, `loginWithPin`): `OWNER_PIN` → owner session (12 h), except when the login
  was opened from a till (`next` = `/pos/<id>`): then it mints a **staff** session for that shop, so no
  owner session is left on a shared tablet. `STAFF_PIN` → staff session bound to the shop of the
  `/pos/<id>` being opened (30 days: the tablet stays paired).
- **DB-backed lockout** (`src/lib/auth/pin-limiter.ts`; 5 failures / 15 min per client, 50 / hour
  globally), race-free: `begin_pin_attempt(client_key, trusted)` runs **before** the PIN is compared and
  records the attempt as a provisional failure under an advisory lock; a correct PIN calls
  `mark_pin_attempt_succeeded(attempt_id)` and only then sets cookies. Any RPC error → no session
  (fail closed). `locked: "client"` → "Espera 15 minutos"; `locked: "global"` → no fixed wait is promised.
- **Trusted device**: after every successful login the browser also gets `frt_device` (httpOnly,
  sameSite lax, secure in production, 180 days): an HS256 JWT signed with `AUTH_SECRET`, audience
  `fruterias-device`, claims `{ did, scope }` (`device-token.ts`). It grants no access by itself and
  survives logout. With it the client key is `HMAC(AUTH_SECRET, device:<did>)` instead of the HMAC'd
  IP, and the global cap is skipped: always for `scope: "owner"`; for `scope: "staff"` only when the
  global lock is active, and then **only `STAFF_PIN` can succeed**, so device cookies minted with the
  shop PIN buy no extra `OWNER_PIN` guesses. The 5 / 15 min per-client cap always applies.
- **Session** = HS256 JWT in the httpOnly cookie `frt_session` (`session-token.ts`). Sessions are
  stateless: rotating `AUTH_SECRET` is the way to end them all (docs/OPERATIONS.md §4).
- **Checks.** `src/proxy.ts` gates `/admin/*`, `/pos/<1|2|3>/*`, `/api/ai/*`, `/api/pos/*` and
  `/api/notifications/*` optimistically, and rewrites any other `/pos/<segment>` to the built-in
  `/_not-found` route (a real 404: the till's `loading.tsx` would otherwise stream a 200 first).
  Every handler, action and page re-checks:
  - route handlers: `requireSession()`, then `assertShopAccess(session, shopId)`, or `requireOwner()`;
  - server actions: `action(source, "owner", …)`;
  - pages: `requireOwnerPage(path)` / `requireShopPage(shopId)` (`page-auth.ts`), which redirect to the PIN screen;
  - every link to the PIN screen is `loginHref(path)` (`/login?next=<encoded path>`).
- **Realtime**: the browser asks `/api/auth/realtime-token` for a 1 h Supabase JWT (`role: authenticated`,
  `app_role`, `shop_id`) signed with `SUPABASE_JWT_SECRET`; `getBrowserClient()` uses it via
  `accessToken` (`RealtimeTokenSource`, `src/lib/supabase/browser.ts`). No secret → 501 → realtime is
  off for good and the till polls `/api/pos/inventory`. A 401/403 (session ended) turns realtime off
  until a token is issued again, so the till polls; the poll answers 401 too, and the till shows
  "Sesión caducada" with the PIN link. Other failures (offline, timeout, 5xx) are retried on the next
  heartbeat.
- **Machine callers**: webhooks verify provider signatures; crons verify `Bearer CRON_SECRET`;
  `isInternalCaller()` accepts `Bearer INTERNAL_API_SECRET` (constant-time `matchesBearer`). The owner
  chat id / WhatsApp number is checked before acting on bot buttons.

---

## 6. Configuration

- **Environment variables**: `src/lib/env.ts` (lazy getters, one per feature; optional ones return
  `null` when unset and throw `ConfigError` when set but invalid). The full table with rules and
  sources is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#environment-variables); `.env.example` is the template.
- **`next.config.ts`**: security headers (including a report-only Content-Security-Policy built from
  `NEXT_PUBLIC_SUPABASE_URL`, docs/OPERATIONS.md §7), the image allow-list (only this project's public
  `product-images` bucket, and none for a plain-http project such as the demo, §8.3), server-action body
  limit, and the trace exclusion that keeps PGlite out of the demo route's function.
- **`vercel.json`**: region `fra1` and the cron schedules (docs/AUTOMATION.md §4).

---

## 7. Data flow and the browser rhythm

### 7.1 Validation rules
- Client → server: validate on the client for UX **and** on the server for trust (same schema from `contracts.ts`).
- Server → DB: Zod-validated input → RPC → Zod-parse the jsonb result.
- AI output: Zod-parse Gemini JSON, then sanity checks (ranges, integer crates, cost × weight
  plausibility); set `needs_review` + `review_reasons` instead of silently "fixing".
- Never trust client-sent prices for totals: `record_sale` recomputes `line_total`.

### 7.2 Requests and mutations
- `requestJson(url, { method, json | form, schema, timeoutMs, messages? })` (`src/lib/client/request.ts`)
  is the one browser → route call. It never throws: it returns `ApiResult<T>` =
  `{ ok: true, data } | { ok: false, status, code, message, details? }` with `TIMEOUT` / `NETWORK`
  (status `null`), `INVALID_RESPONSE`, or the server's envelope code. `isSessionError()` spots 401/403.
- `useMutation(fn)` (`src/hooks/useMutation.ts`) runs a server action or a `requestJson` call and gives
  `{ run, pending, error, reset }`. Every modal follows the same order: validate → `run` → on error
  `<ErrorNotice error signInHref={loginHref(path)} />` → on success `onDone(message)` → the parent shows
  one `<Toast>`.
- The offline sale queue (`src/lib/offline/`, IndexedDB) and the live catalog
  (`src/lib/pos/live-catalog-store.ts`) add their own classification on top of `ApiResult`: no answer
  means retry, 401 means sign in again, other 4xx park the sale in the failed list.

### 7.3 Client hooks (`src/hooks/`)
- `useMutation`, `useTransient` (a value that clears itself, e.g. the toast text): every screen.
- The till: `useSaleQueue` (the offline queue), `useCheckout` ("Cobrar": the sale is stored on the
  device before the ticket clears, then sent), `useSpoilageMode` (the "Merma" switch and the merma
  waiting for confirmation, with one event id per confirmation), `useLiveCatalog` (products, stock and
  transfers: Realtime plus periodic reconciliation, polling when Realtime is off, §5).
- The scale: `useSerialScale()` returns the till's one `ScaleController` **without subscribing** (the
  scale sends several readings a second); the till reads `controller.getSnapshot()` at the moment of a
  tap. Only components that show the weight or the scale status call `useScaleSnapshot(controller)`.

---

## 8. Design system (touchscreen POS standard)

### 8.1 Palette and rules
The direction is "el cartel": the price card is the one loud element; everything else is quiet. Colour
means state: green go or saved, red stopped, amber check, yellow offer. Nothing moves under a finger.

- Palette (tokens in `globals.css`): canvas `#F4F4F5` (`bg-canvas`), cards `#FFFFFF` (`bg-surface`),
  card borders `#E4E4E7` (`border-line`, decorative), primary `#15803D` (`bg-primary`), red fills and
  borders `#DC2626` (`bg-alert`), red **text** `#B91C1C` (`text-alert-ink`), amber marks `#B45309`,
  amber **text** `#92400E` (`text-warn-ink`), ink `#18181B`, muted `#52525B`, field borders `#8A8A93`
  (`border-field`: inputs, steppers, toggle, PIN dots), key edge `#CFCFD4`, price card `#1F2623`
  (`bg-pizarra`, unit in `text-tiza`), OFERTA card `#FFD21F` (`bg-cartel`).
- **Type** is Archivo with its width axis, in two voices: *caja* (normal width) for the interface and
  *cartel* (the `cartel` utility: 75 % width, weight 800) for prices, the weight, totals and the name
  on a photo-less tile.
- **Type scale** (`@theme` in `globals.css`, which names the role of each step): the only font sizes.
  Tailwind's defaults are cleared (`--text-*: initial`), so `text-xs` or `text-5xl` generate nothing.
  Steps: `text-sm` (14 px, the floor), `text-base`, `text-lg` (till body copy, tile names), `text-xl`,
  `text-2xl`, `text-3xl` (price card), `text-4xl`, and the till readouts `text-readout` (56 px: ticket
  total, weight below `lg`) and `text-readout-lg` (64 px: weight from `lg` up). Weight follows the role,
  not the size: `font-bold` for headings and figures, `font-semibold` for controls and labels, none for
  body copy.
- **Radius by role:** `rounded-tag` (4: price cards, badges), `rounded-card` (8: static cards, tiles,
  notices), `rounded-key` (10: anything pressable), `rounded-sheet` (16: dialogs), full for the sync
  pill and counts only. Static content is flat; keys have a 2 px lower edge (`shadow-key*`) that goes
  away while pressed; dialogs and toasts cast a shadow.
- **Forbidden:** gradients, glassmorphism / `backdrop-blur`, decorative emojis, `hover:`-dependent UI
  (no hover-only affordances, no tooltips), native `<select>`/dropdowns, decorative shadows and icons on
  headings or tiles, dark mode, **text smaller than `text-sm` and arbitrary font sizes** (`text-[13px]`).
- **Required:** `num` (or `tabular-nums`) on **every** weight, price, percentage and counter;
  `lucide-react` icons on buttons and navigation (phones may drop a tab's icon to fit); at least
  **64 px** height on every action (`min-h-16`; the primitives comply); press feedback
  `active:scale-[0.98]`; segmented controls instead of dropdowns; steppers for counts.
- Status colours come from `src/components/ui/tones.ts` (`Tone`, `TONE_CLASSES`, `toneClass`), never
  from local maps.

### 8.2 Primitives (`src/components/ui/`)
`Button` (+ `buttonClass`), `ButtonLink` (a button-looking `next/link`), `IconButton` (64 px square,
required `label`), `Badge` / `PromoBadge` / `StatusPill` (quiet text while all is well), `BrandMark`,
`Card` (`tone='alert'` for an invalid card), `Notice` (`fill` covers its parent, for the till's tap
notices), `ErrorNotice` (shows "Introducir PIN" for session errors when given `signInHref`), `Toast`
(with `useTransient`; required `placement`: `"bottom"` on the till so the live weight readout stays
visible, `"ticket-header"` over the ticket on wide tills, `"owner"` on owner screens just above the
fixed Publicar bar), `Modal` (sizes md/lg/xl; full-width sheet on phones), `SegmentedControl`
(+ `segmentGroupClass` / `segmentClass`), `TextField`, `NumberStepper` (`unit` is a fixed text such as
"kg" or a `CountWords` such as `CRATE_WORDS`, which agrees with the number: "1 caja", "2 cajas"; the stepper keeps one width as the word changes),
`Toggle`, `PinPad`, `Spinner`, `ErrorScreen`. Product visuals: `src/components/product/ProductTile` and
`CategoryIcon`.

`cn()` joins classes but does **not** resolve Tailwind conflicts: change a primitive's look with its
variant props; `className` is for layout only (margin, width, grid placement, `shrink-0`, padding on `Card`).

### 8.3 POS cards and product images
- POS product cards are **4:3** (`ProductTile size="card"`): the price card sits bottom left (30 px
  condensed figure and "€/kg" on `bg-pizarra`; on `bg-cartel` headed "OFERTA" when `is_promo`). With a
  photo, the name and the crates left go **under** it; without one, the tile is white with a 6 px strip
  in the category colour (`CATEGORY_VISUAL`) and the name in condensed type just above the price card,
  on the same left edge, at most two lines (the size steps down with the name's length). The accessible
  name is "{name}, {price} €/kg[, oferta], {stock}".
- A sold-out card stays a button (the till still sells it) but turns grey: strip and price card in
  `line`, name muted, photo greyed, and "Sin stock" in bold red where the crates were.
- Tapping a category tab, the selected one included, puts the grid back at its top.
- Phones (below `sm`): the ticket shows only payment, a total key that opens the lines, and "Cobrar".
- Only https public objects of **this project's `product-images` bucket** (the host of
  `NEXT_PUBLIC_SUPABASE_URL`) are optimised by `/_next/image` (`isOptimizableProductImage` in
  `src/lib/images.ts`, mirrored by `images.remotePatterns` in `next.config.ts` and checked by
  `tests/auth/image-allowlist.test.ts`); every other URL, including the plain-http demo storage, renders
  `unoptimized`. `isSafeImageSrc` accepts only http(s) URLs and same-origin paths.

### 8.4 Numbers
Formatting only through `src/lib/money.ts` (es-ES, decimal comma). Every formatter groups thousands:
`1.234,50 €`, `1.234,500 kg`, `1.234`. A noun after a count agrees with it through one Spanish plural
rule (`Intl.PluralRules`): `formatCount(n, CRATE_WORDS)` → "1 caja" / "2 cajas", `pluralWord(n, words)`
for the noun alone; the words are a `CountWords` (`{ one, other }`, e.g. `CRATE_WORDS`).
`parseDecimalInput` rejects grouped input, so never pre-fill an input with a formatted value ≥ 1000.

Screens round for reading at a glance; bot messages and reports keep the exact forms above.
`formatStockKg` (stock and intake: "3,8 kg", "39 kg"), `formatCratesCount` ("2 cajas", "0,8 cajas"),
`formatPercentWhole` (margins) and `formatPriceNumber` (the price card). The scale, the ticket and
merma always show grams (`formatKg`).

### 8.5 Error and loading screens
Boundaries: root `not-found.tsx`, `error.tsx`, `global-error.tsx`; `pos/[shopId]/error.tsx` and
`loading.tsx`; `admin/error.tsx` and `loading.tsx`. Every error screen is `<ErrorScreen>` (it shows only
the digest as "Ref.", logged by `onRequestError`), every loading state `<Spinner label="Cargando…" />`.
Every screen allows pinch-zoom; `touch-action: manipulation` stops double-tap zoom on the till.

---

## 9. Testing and CI

- `npm run check` is the gate, locally and in CI (`.github/workflows/ci.yml`, Node 24): `typecheck`,
  `lint` (0 warnings), `test` (Vitest), `db:types:check`, `build` with no env vars. CI also checks
  that PGlite stays out of the demo route's trace, and that pull requests only add migrations.
- `npm run test:e2e`: Playwright against the demo backend. On a laptop it reuses (or starts) the
  `npm run dev:demo` server and writes to its `.demo/` data, in the installed Microsoft Edge; CI
  (`.github/workflows/e2e.yml`) starts its own server on a throwaway data folder, in Chromium
  ([docs/DEMO.md](docs/DEMO.md#the-e2e-suite) lists what a run adds). Specs import `test`/`expect` from
  `e2e/support/fixtures.ts`: `till` (Shop 1, `STAFF_PIN`) and `owner` pages, and every page fails its
  test on an uncaught error or a console message about the report-only Content Security Policy.
- SQL: `tests/sql/*.test.ts` build PGlite from `schemaScripts()` (`scripts/lib/schema.mjs`:
  `supabase/local-stubs.sql` with the Supabase roles, `auth.jwt()/auth.uid()`, `storage.buckets` and
  publication `supabase_realtime`, then every migration by name), add the seed where needed, and
  exercise every function, constraint, trigger and view.
- Routes and actions: `tests/api/**` and friends call the real handlers with the session helpers in
  `tests/support/session.ts` and the fake client in `tests/support/fake-supabase.ts` (never mock
  `@/lib/auth/session`).
- Pure logic (scale parsing, pricing, forecast, report formatting, bot parsing, signatures, offline
  queue classification) has unit tests. `tests/ops/` covers the health route, instrumentation and the
  platform config.
