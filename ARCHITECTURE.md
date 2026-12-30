# Huerta — Architecture

Till, stock and supplier-invoice system for **3 shops in Zaragoza** (Shop 1, Shop 2, Shop 3):
AI-assisted wholesale unloading, owner price review, touchscreen POS with a serial scale,
inter-shop transfers approved from Telegram/WhatsApp, the day close, nightly reports, and buying advice
(on screen and at 04:30).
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
1. **Zero `any`** (explicit or `as any`). Use `unknown` + Zod. No `@ts-ignore`/`@ts-expect-error`/`eslint-disable`, but
   for `no-require-imports` on a `require()` behind `process.env.PUBLIC_DEMO === "1"`, which keeps a module out of a shop's build (§10).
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
src/components/pos/, admin/   screens of each module (admin/ holds day-close/, purchase/ and settings/ too)
src/components/demo/          what only the demos show: the strip, "Empezar de nuevo", the English help lines
src/hooks/                    client hooks (§7.3): useMutation, useTransient, useSaleQueue, useCheckout,
                              useSpoilageMode, useLiveCatalog, useSerialScale / useScaleSnapshot
src/lib/                      shared and server code
  errors.ts, http.ts, actions.ts, log.ts, env.ts      the server bases (§4)
  contracts.ts                Zod schemas and limits shared by browser and server
  money.ts, time.ts, shops.ts, images.ts, cn.ts       pure helpers (client-safe)
  quantity.ts, stock.ts, shop-day.ts   kilos or units; what a person sees as stock; what is known of a shop's day
  closing/                    what a tablet queues besides sales: events, questions, the closing's data, its clock
  auth/                       sessions, PIN limiter, page guards, bearer secrets
  supabase/                   service client, readRows/DbError, callRpc/RPC_ERRORS, DbNum/DbInt/DbId, generated types
  client/                     browser-only: requestJson, AI uploads, image compression, draft edits
  ai/, storage/               Gemini extraction, crate analysis, uploads and file sniffing
  pos/, offline/, scale/, audio/   till logic, offline sale queue, serial scale, chime
  admin/                      owner-screen queries and pricing
  day-close/, purchase/       /admin/cierre and /admin/compra: loader, pure view model, CSV
  features/                   the switches of "Funciones": registry, rules, server and client helpers (§4.9)
  bot/, notifications/, reports/, forecast/   owner bot, transfer alerts, nightly report, buying advice (message and /admin/compra), cron runner
  demo/                       local demo backend (docs/DEMO.md); its route answers 404 in production
  public-demo/                the hosted demo (§10); not in a shop's build
supabase/migrations/          the schema (frozen baseline + later files), supabase/seed.sql (demo only)
supabase/local-stubs.sql      Supabase stand-ins for local copies (SQL tests, types, demo); never pushed
supabase/demo/                the public demo's invented shop and settable clock (§10); never run on a real project
scripts/                      gen-db-types.mjs, demo-reset.mjs, lib/schema.mjs (schemaScripts(): stubs + migrations),
                              build-public-demo.mjs, serve-public-demo.mjs, check-build.mjs (§10), check-calendar.mjs
design/demo-artwork/          the source of the product pictures of the demos (its STYLE.md says how to draw one)
tests/                        Vitest: api/, app/, auth/, lib/, pos/, admin/, ai/, automation/, features/, ui/, ops/,
                              sql/, demo/, public-demo/; pg/ needs a real PostgreSQL (CI); fixtures/ holds cases SQL and
                              TypeScript share, support/ the shared helpers, load/ the simulations (§9)
e2e/                          Playwright suite against the demo backend (§9; support/ holds the fixtures);
                              public-demo/ is the hosted demo's own (§10)
.github/workflows/            CI (ci.yml), e2e (e2e.yml) and the weekly holiday-calendar check (calendar.yml)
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
- **No answer is not a refusal.** The database may finish after those 8 s. A write is safe to ask for again only when
  the database does it once however often it is asked (sales, waste, manual items and transfers by their id): the till's
  queue asks until it hears, and `decideTransfer()` (`src/lib/admin/decide-transfer.ts`) asks once more, so an approval that
  went through is never told as a failure. When nobody knows, the screen says so.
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
Shared Zod schemas live in `src/lib/contracts.ts` (and `src/lib/pos/schemas.ts`; what a tablet queues besides
sales in `src/lib/closing/events.ts`). A sale line is weighed (`grams_sold`, `price_per_kg`) or by unit (`units_sold`,
`unit_price` and the offer it was charged with). `sent_at` is the tablet's own time at each attempt: the server uses
it to put a wrong clock right. Every error is the
envelope of §4.1; 401/403 come from §5, a body that fails its schema is 400 `VALIDATION_ERROR`, and a
database failure is 503 `DB_UNAVAILABLE` (§4.3; 503 `NOT_CONFIGURED` for missing variables). The till
parks 4xx sales and retries 5xx ones.

| Route | Auth | Request | Answer |
|---|---|---|---|
| `POST /api/pos/sales` | staff of the shop / owner | `RecordSaleRequest` | 200 `RecordSaleResponse` (`duplicate: true` on replays). 400 for a sale that comes to 0,00 € (`NewSaleSchema`). 404 `SHOP_NOT_FOUND`/`UNKNOWN_PRODUCT`, 409 `SALE_ID_CONFLICT`, 422 `SALE_TOO_OLD`/`INVALID_PAYLOAD` |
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
`src/components/admin/day-close/actions.ts`: `markShopNotOpened`, `restartShopStock`.
`src/components/admin/settings/actions.ts`: `saveClosingDays`.
`src/app/login/actions.ts`: `loginWithPin` (public). All Zod-validated with the schemas in `contracts.ts`.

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
// something a tablet had queued: judged by the switches as they were when it was made
await requireFeatureAt("loyalty_points", shopId, occurredAt);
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
- An installation's own defaults are `baseline` rows in its database, so the app and the functions of the
  database (a transfer never takes a shop below zero while its till is on) go by the same switches. The two demos
  store theirs like any shop: `supabase/seed.sql`, `supabase/demo/catalogue.sql`.
- The scale simulator is off unless the owner switches it on, except in those demos. A simulated weight is refused where weights are accepted
  (`checkScaleWeight`); the server cannot tell a simulated sale from a real one.
- `src/lib/features/server.ts` is the only reader and writer. The public demo uses the same tables, in each
  visitor's own copy of the shop (§10).
- The weekly closing days are edited in "Funciones" too: the day close and the buying screen need them, and
  either can be switched off.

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
  `fruterias-device`, claims `{ did, scope, name }` (`device-token.ts`). `name` is what the browser is called as a till; a
  name in a request is ignored (`till-name.ts`), except once for a browser paired before release 4. It grants no access by itself and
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
  limit, whether this build is a shop or the public demo, and which files its functions get (§10).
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
- "Abrir sin red" (`src/lib/offline-pages/`, `src/components/offline/`): the open till and "Compra" put a whole copy of
  themselves, page and files, in Cache Storage; the worker at `/sw.js` (a route: it answers for the switch) hands it out
  only when the network does not deliver the page within 8 s. The server marks what may be kept (`CopyMark`). Nothing of
  `/api/*`, no POST and no redirect is ever stored. Only in production builds. `copyOf(drawn)` tells code that compares a
  page's time with now that the page is an old one; `delivered-kept.ts` holds what the outbox delivered after it.
  Every answer carries `x-huerta-copies` (`next.config.ts`): without it the worker takes the release for an older one and
  removes itself. The tablet's clock (`src/lib/offline/till-clock.ts`): while a
  poll has made its error certain, a sale or entry stores it (`clock_error`) and has its time for good; after a jump of
  the clock, a sleep or a restart without a network it stores none, and the server puts it right by `sent_at`.
  What the owner's screens keep in localStorage is listed in `src/lib/client/owner-keys.ts` and goes with
  "Salir": add a new key there. Runbook: docs/OPERATIONS.md §3.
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

One idea: Huerta shows its sums. On the till the price card is loud; on the owner's screens the day's
sum is loud; everything else is quiet. Nothing moves under a finger.

### 8.1 Palette, type and rules
- Tokens in `globals.css`: canvas `#F4F4F5`, cards white, lines `#E4E4E7` (decorative), ink `#18181B`,
  muted `#52525B`, field borders `#8A8A93`, key edge `#CFCFD4`, price card and day sum `#1F2623`
  (`bg-pizarra`, unit in `text-tiza`), OFERTA `#FFD21F` (`bg-cartel`), green `#15803D`, red `#DC2626`
  (text `#B91C1C`), amber text `#92400E` on `#FEF3C7`.
- **Colour is state.** Green the next step or confirmed; red impossible, rejected or delete; amber
  needs a look, nothing lost; yellow OFERTA only. Normal has no colour: a sold-out tile is grey with a
  muted "Sin stock" (the till still sells it). Categories have no colour.
- **Type** is Archivo with its width axis: normal width for the interface, *cartel* (the `cartel`
  utility, 75 % and weight 800) for prices, the weight, totals and names on tiles and shop keys.
- **Type scale** (`@theme`, `--text-*: initial`, checked by `tests/ui/type-scale.test.ts`): `text-sm`
  (14/20, the floor), `text-base` (16/24), `text-lg` (18/24: keys, navigation, ticket lines),
  `text-xl` (20/28: h2, tile names), `text-2xl` (24/32: h1 on phones), `text-3xl` (30/36: h1, price),
  `text-4xl`, `text-readout` (56) and `text-readout-lg` (64: the scale).
- **One left edge per page:** 24 px from `lg`, 16 px below. Only dialogs and the PIN pad are centred.
- **Radius by role:** 4 price card and tag, 8 panel and tile, 10 key, 16 dialog. Keys that act now
  have a 2 px lower edge (primary 3 px) that goes while pressed; a chooser is flat and joined, the
  selected part ink (red for "Merma"). One green key per view at most.
- At least **64 px** both ways for every action, no hover-only affordance, no sideways scroll at
  390 px, `num` on every figure, press `scale .98` for 75 ms (none with reduced motion).
- **Forbidden:** gradients, glass, shadows under still things, coloured stripes, decorative icons,
  cards in cards, floating centred pages, "Shop 1" (a shop without a name is "Tienda 1" on screen).

### 8.2 Primitives (`src/components/ui/`)
`Button` (+ `buttonClass`; worded keys are at least 96 px wide), `ButtonLink`, `IconButton`,
`Badge` / `PromoBadge` / `StatusPill` (muted words while all is well), `BrandMark` (the "La coma"
wordmark; icons in `src/app/icon.svg`, `apple-icon.png`, `manifest.ts`), `Card`, `Notice`,
`ErrorNotice`, `Toast` (ink, on the page's left edge, at most 560 px, `TOAST_MS`; placements
`bottom`, `ticket-header`, `owner`), `Modal`, `SegmentedControl` (joined; `tone: "danger"` option),
`TextField`, `NumberStepper`, `Toggle`, `PinPad` (circles or a message in one 48 px row, a slot for
"Volver"), `Spinner`, `Blank` (loading placeholder at final size), `ErrorScreen`.
`cn()` does **not** resolve Tailwind conflicts: change a primitive with its variant props.

### 8.3 Entrance and till
- **Launcher and PIN** (`src/app/page.tsx`, `login/`, `entrance-styles.ts`): wordmark, shops and the
  manager's keys on one edge. In the public demo each shop is a crate with its seasonal picture
  (`src/lib/public-demo/entrance.ts`; the ground colour names the shop all year) and the PIN screen
  shows the same crate and one green key with the published PIN. A real shop has the same keys in
  white. A shop with its till off says "Vende en la balanza"; a switched-off owner screen has no key.
  The demo's launcher ends with a quiet "Empezar de nuevo" (`components/demo/RestartDemo.tsx`), which asks first.
- **Demo:** a 32 px strip on every screen (`components/demo/DemoBanner.tsx`, height in `--demo-strip`);
  the till shows a tag beside the shop's name instead, and no simulator warning (real shops keep it).
- **Till:** Venta, Otras tiendas and Merma in one chooser; one status, the worst first (session, sales
  refused, offline, stock not refreshing, fine). Tabs (`components/pos/sale-tabs.ts`): "Más vendidos"
  first (the 24 most sold in the previous seven days, fixed for the visit; the first twelve on the
  first screen), Fruta, Verdura, Hortaliza, "Secos y otros", Ofertas, Todo; long lists offer "A–Z".
  Choosing a tab goes back to the top. "Otras tiendas" has the same tabs, a search over every
  product, and no simulator; rows this shop is short of and another has come first.
- **Tiles** are 4:3 plus one 32 px line, all one height: the price card bottom left, the name in that
  line (photo tiles) or above the price card (without one), the stock only under one crate.
- **Ticket:** × on the left, the whole name, amounts, total and "Cobrar" on one edge.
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
merma always show grams (`formatKg`). "Otras tiendas" shows crates with one decimal and grams under them.

### 8.5 Error, empty and loading screens
Boundaries: root `not-found.tsx`, `error.tsx`, `global-error.tsx`; `pos/[shopId]/error.tsx` and
`loading.tsx`; `admin/error.tsx` and `loading.tsx`. `<ErrorScreen>`: on the left edge, what failed,
what is safe, one key; no codes (`onRequestError` logs the digest). Loading draws the real frame with
`<Blank>` at final size; empty states are one muted sentence where the content would start.
Every screen allows pinch-zoom; `touch-action: manipulation` stops double-tap zoom on the till.

---

## 9. Testing and CI

- `npm run check` is the gate, locally and in CI (`.github/workflows/ci.yml`, Node 24): `typecheck`,
  `lint` (0 warnings), `test` (Vitest), `db:types:check`, `build` with no env vars. CI also checks
  that a shop's build has nothing of the public demo in it, builds and tests that demo on Linux (§10),
  checks that pull requests only add migrations, and tries the stock ledger's locks on a real PostgreSQL 15
  (`npm run test:pg`, skipped with a message where there is no server).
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
- `tests/load/` simulates whole days and many people at once, and compares every figure with a book of its own.
  Started by hand, against this machine only; neither `npm run check` nor CI nor a build looks at it (`tsconfig.json`,
  `eslint.config.mjs`). `node tests/load/day/day.mjs` is a day of the three shops and `node tests/load/run.mjs` their
  rush hours, both on a demo backend they start themselves; after `PUBLIC_DEMO=1 npm run build`,
  `node tests/load/demo/crowd.mjs` sends visitors to the public demo. The head of each file lists its settings.

---

## 10. The public demo

A hosted copy of the app for strangers ([docs/PUBLIC_DEMO.md](docs/PUBLIC_DEMO.md) is the owner's guide).
It runs the real screens, routes and SQL, with Postgres in the server's memory (PGlite) and no database,
key or outside service.

**The build decides.** `PUBLIC_DEMO=1` makes `npm run build` produce the demo: `scripts/build-public-demo.mjs`
runs the migrations and `supabase/demo/catalogue.sql` into a data folder, `next.config.ts` packs it into every
function and writes the flag into the code. So:

- a shop's build has none of the demo's code or invented data in it (a few texts of shared screens stay, never
  shown), and starting it with the flag does nothing. It does know the demo's two published PINs, to refuse them:
  a shop that uses one does not start (`src/lib/env.ts`), and on Vercel is not even built;
- the demo's build has no client for a real database, and is not made at all beside any other variable of
  `.env.example` (`src/lib/public-demo/shop-variables.mjs`). A server that finds one forgets it (`lockdown.ts`).

Everything that decides reads the flag through `src/lib/public-demo/flag.mjs`: spaces and capitals do not matter,
and a value that is neither yes nor no stops the build. `node scripts/check-build.mjs shop|demo` checks a finished build. Where a module or a value must stay out of a
shop's build, write `process.env.PUBLIC_DEMO === "1"` out; anywhere else use `isPublicDemo()`.

**The build makes the coming days ready** (`scripts/lib/demo-images.mjs`), because at Vercel the first visitor's
requests each wake a server of their own, and each builds its shop. For each of the next 35 trading days it
runs the server's own code (`DemoShop.image`) up to that morning, nothing of the day itself, and stores the
folder in `.public-demo/days/` (some 1.2 MB each: zstd with the catalogue as its dictionary). A server unpacks
the one of its trading day and adds today's trade; without one, or with one it cannot read, it builds from the
catalogue as before and says so in its log. So all a shop holds must follow from its trading day and the time,
never from when it was built or the date on the clock: `tests/public-demo/images.test.ts` compares the two
row for row. The log line `public_demo.shop_opened` says how long each step took.

**A visitor's changes live in the visitor's browser** (`visitor.ts`): the list of database functions they called,
compressed and signed in two cookies. Every request brings the list, and whichever server answers applies it in a
transaction that is never committed (`engine.ts`). Applying it twice gives the same rows, because
`supabase/demo/clock.sql` makes the clock and the random ids follow the change. A new RPC that writes must be added
to `VISITOR_RPCS`, or its change is lost at once.

- The browser keeps the last answer. Of two changes made at the same instant in two tabs one is lost, whole, and
  the next load or poll shows the shop without it.
- A full list forgets its oldest sales and waste first; with none left the RPC fails with `DEMO_FULL` (422). It is
  full when the cookie is, or when it would take a server too long to apply (`costOf`, some 0.2 s).
- A cookie that was signed but cannot be read counts as no changes.

**All visitors of a server share one database and one thread** (`DemoShop` in `engine.ts`;
`tests/public-demo/attack.test.ts` holds what an attack found):

- Requests wait in one queue in which internet addresses take turns (`x-forwarded-for`, which Vercel writes itself),
  so a flood from one address holds up that address. The next turn goes to whoever was served or came longest ago.
  (The address is known only while a request waits, and another proxy in front of Vercel would hide it.) At most 300 wait. One more, and the newest of the address with
  most waiting hears `DEMO_BUSY` (503) at once: the till sends it again, the screens explain it. There is no limit in
  seconds, because that turns ordinary visitors away from a slow server.
- Each upload route takes four photos at a time (`uploads.ts`) and answers the rest with `DEMO_BUSY`.
- A feature switch that cannot be read is an error here, never a default (`src/lib/features/server.ts`).
- While changes are being applied the open copy belongs to nobody, so a failure half-way never shows one
  visitor's rows to the next.
- What undone changes leave behind is cleared away (`vacuum` and `checkpoint`) whenever the log has grown by 16 MB.
- Only a failure of the database itself replaces it, at most every ten seconds. Whatever is replaced is closed once
  its last request is answered, because an open one keeps some 100 MB. Never let anything a visitor sends lead there.

**The trade is a pure function of the day** (`trade.ts`, `product-day.ts`): every server invents the same week up to
this minute and goes on with the clock. A day that is over stays as it was, because nothing in it depends on the day
it is looked at from; `tests/public-demo/past-days.test.ts` compares every day of the calendar. So give any new event a
random sequence of its own, and carry nothing over from further back than the last count (`product-day.ts`). The two
requests of a day can be approved at any hour, and those nobody answers are turned down when the shops open again (an
approval from before that still counts: end of `supabase/demo/catalogue.sql`). A visitor who switches a till off gets
no more invented tickets there. After the last day of the holiday calendar it trades on holidays too. The first screens
do not wait for it: their rows are made by the build (`first-screens.json`), and the shop opens once the first screen
has been sent (`DemoShell`).

To run it, build it once (PowerShell: `$env:PUBLIC_DEMO = "1"` first, and `Remove-Item Env:PUBLIC_DEMO` after):

```bash
PUBLIC_DEMO=1 npm run build
node scripts/serve-public-demo.mjs 3200   # as hosted: only the packed files
npm run test:demo                         # two such servers and a browser
PUBLIC_DEMO=1 npm run dev                 # to work on its screens
```

A test that needs another day or hour takes its `test` from `e2e/public-demo/moments.ts`: a server of its own,
at that moment. Give a new state of an owner screen such a test: the unit tests draw a page without the split
between server and browser, so they pass on a page that the built app cannot draw. `tests/app/server-stubs.test.ts`
finds the usual cause: code drawn on the server that uses a hook, a function or a constant of a "use client" file.
Before a release, `node tests/load/demo/kinds-of-day.mjs` asks the built demo for every screen on 22 kinds of day.
