# Huerta

**The till, stock and pricing system for three fruit shops in Zaragoza.**

[![CI](https://github.com/zainkhan20078-spec/huerta/actions/workflows/ci.yml/badge.svg)](https://github.com/zainkhan20078-spec/huerta/actions/workflows/ci.yml)
[![e2e](https://github.com/zainkhan20078-spec/huerta/actions/workflows/e2e.yml/badge.svg)](https://github.com/zainkhan20078-spec/huerta/actions/workflows/e2e.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE.md)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)](#tech-stack)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](#tech-stack)
[![Supabase Postgres](https://img.shields.io/badge/Supabase-Postgres-3FCF8E?logo=supabase&logoColor=white)](#tech-stack)

<p align="center">
  <img src="docs/demo/huerta-demo.gif" width="900" alt="Captioned walkthrough of the Huerta till in Shop 1, recorded in the local demo with the scale simulator: the weight streams in, two taps build a ticket of 4,36 euros paid by card, the network drops and a cash sale is charged offline as Pendiente (1), then the connection returns and the queued sale syncs once">
</p>
<p align="center"><sub>A captioned walkthrough of the local demo (simulated scale, demo data): weighing, charging, and selling through a network drop until the queued sale syncs.<br>The <a href="docs/demo/huerta-demo.mp4">full-quality MP4</a> (63 s) goes on to stock in all three shops, the owner dashboard and pricing a delivery.</sub></p>

Huerta is built to run the counter, the stock and the buying for three fruit and vegetable shops
(fruterías) in Zaragoza. A touchscreen till reads the weight from the shop's scale and keeps
selling through Wi-Fi drops. Every crate that is unloaded, sold, moved between shops or written off
is a row in one append-only stock ledger. Gemini reads the supplier invoices, and the owner checks
and prices every line before anything reaches a till. Transfers between shops are approved from
Telegram or WhatsApp, which also carry the owner's closing report at 21:30 and buying advice at
04:30.

**Status:** not deployed yet. It is being prepared to run in the owner's three shops; so far it has
run against a local demo backend and a scale simulator. [What is verified and what is not](#status).

**Who built it:** Zain Khan, who owns the three shops, set the brief ([docs/SPEC.md](docs/SPEC.md)),
directed the work and checked the running demo. Claude Code, Anthropic's AI coding agent, wrote the
code, tests and docs; the commits credit it as co-author. [How it was built](#how-it-was-built).

## Why this exists

> I am the shop owner. I designed the layout with AI's help. I gave what would be something
> genuinely nice to have in a shop, this is what I thought would be worth it, and now it will run
> in my real shops.
>
> Zain Khan

## How it was built

Huerta was built in December 2026.

- **The brief: Zain Khan**, the owner of the three shops. He decided what the system must do and,
  in his words, designed the layout with AI's help. The brief is kept verbatim in
  [docs/SPEC.md](docs/SPEC.md): six build prompts and one analytics query.
- **The code, tests and docs: Claude Code**, Anthropic's AI coding agent, working from that brief.
  Zain directed the work and checked the running demo. The commits credit Claude as co-author.
- **The checks:** the test suites (Vitest unit, route and SQL tests; Playwright end-to-end),
  reviews by separate AI agents, and CI: GitHub Actions runs `npm run check` and the Playwright
  suite on every push to `main` and on every pull request; the badges at the top show the latest
  result.

Shop-floor requirements in his brief, and where the code meets them:

- The buying advice runs at 04:30, before the wholesale market (SPEC §S5.3;
  [vercel.json](vercel.json), [cron.ts](src/lib/reports/cron.ts)).
- One delivery is unloaded across the three shops in partial stops, and every crate is booked to the
  shop it was unloaded at (§S1, §S3; [highlight 4](#engineering-highlights)).
- Crates are matched to invoice lines by the brand printed on them as well as the produce (§S1, §S2;
  [matching.ts](src/lib/ai/matching.ts)).
- Markup starts at 35 %, with 20 / 35 / 50 % presets, and turns red below 15 % (§S3;
  [money.ts](src/lib/money.ts)). Markup and margin are computed on the supplier cost plus 4 % IVA and
  0,5 % recargo de equivalencia; 10 % IVA products are not handled.
- Fridays and Saturdays count +30 %, Mondays and Tuesdays −15 %, and white grapes 3.5× for
  Nochevieja (§S5.3; [advisor.ts](src/lib/forecast/advisor.ts),
  [calendar migration](supabase/migrations/20261216000100_calendar.sql)).
- Checkout must not block when the Wi-Fi drops (§S6.3; [highlight 1](#engineering-highlights)).
- Counter-grade touch rules: buttons at least 64 px tall, nothing that depends on hover, and
  fixed-width digits so a live weight never jitters (§S6; [Button.tsx](src/components/ui/Button.tsx),
  [WeightDisplay.tsx](src/components/pos/WeightDisplay.tsx)).

Huerta was developed under the working name Fruterías, which the brief still uses; internal
identifiers (IndexedDB and storage keys, the JWT issuer and audiences) keep `fruterias`.

## What it does

The screens are in Spanish, the shops' language.

**At the counter** (one tablet per shop)

- **Till with live weight.** A large weight readout, product cards by category (Todo, Fruta,
  Verdura, Hortaliza, Ofertas) with the €/kg price, one tap to add the weighed line, and **Cobrar**
  to record the sale as paid by cash, card or Bizum (Huerta records the method; it is not connected
  to a card terminal or to Bizum).
- **Offline-safe checkout.** Cobrar saves the sale on the tablet first and syncs it in the
  background. The status reads *En línea y al día* or *Sin conexión: 2 ventas por enviar*; sales the
  server rejects go to a list where staff can retry or discard them.
- **Scale connection.** Talks to an RS-232/USB shop scale through the browser's Web Serial API,
  with the baud rate and poll command set per tablet, and reconnects to the last adapter. A
  simulator bar can stand in for tests (on in the demo, off in a shop unless the owner switches it
  on, with a permanent warning).
- **Stock in the other shops.** *Otras tiendas* shows the kg and crates of every product in
  all three shops, marked *Bajo* or *Agotado*. Tapping another shop's cell requests crates from it
  (*Pedir traspaso*): a pending transfer is created and the owner is alerted. Sales never wait on
  recorded stock, so a shop's stock can go negative until more is booked in: the till screenshots
  sell 1,250 kg of Aceituna Empeltre marked *Sin stock*, and [the MP4](docs/demo/huerta-demo.mp4)
  then shows Shop 1 at −1,250 kg.
- **Merma.** Weighs produce that has gone to waste and, after a confirmation, writes it off that
  shop's stock. Repeating the request cannot write it off twice.
- **PIN sign-in.** A 4-digit owner PIN opens the owner screens; the shop PIN pairs a tablet to one
  shop's till for 30 days. Wrong PINs are capped per client and overall.

**For the owner**

- **Dashboard.** Pending transfers with *Aprobar* / *Rechazar*, the number of products waiting to be
  published, and today's revenue, tickets, average ticket and gross margin per shop, plus the
  last 7 days. It has its own phone layout.
- **Day close.** *Cierre*: whether one day adds up, to the gram, per shop and product (opening stock,
  deliveries, transfers, sales, waste, closing stock), what needs a look, takings by payment method,
  and a CSV. It speaks for the records only: nobody counts the shelves.
- **What to buy.** *Compra para mañana*: the 04:30 advice product by product, with the reason for each
  figure, and a list to take to the market. It never places an order.
- **Deliveries and pricing.** *Escanear facturas*: Gemini reads photos or PDFs of supplier invoices into
  draft lines. *Escanear cajas*: it counts the crates in a photo, matches them to an invoice
  line and asks which shop they were unloaded at. Each draft shows the supplier's cost, the crates
  per shop, a *Revisar* flag when the AI's figures look wrong, a markup % (20 / 35 / 50 presets)
  linked both ways to the €/kg price, and an *OFERTA* toggle. *Publicar en las 3 tiendas*
  publishes prices and stock to every till; *Añadir a mano* covers produce without a factura.
- **Transfer approvals by message.** A transfer request reaches the owner on Telegram (inline
  buttons) or on WhatsApp through Twilio (quick replies, or typing `APROBAR <código>`). Approving
  moves the grams between the two shops' stock. Only the owner's own chat or number is accepted.
- **Closing report at 21:30.** For each product sold: kg and € in each shop and combined, remaining
  stock, merma, and revenue and gross margin per shop and in total.
- **Buying advice at 04:30.** For each active product: the 7-day average sold, a weekday factor,
  demand multipliers from a Zaragoza and Aragón holiday and fiesta calendar (shipped as data up to
  December 2027) and the current stock, turned into recommended crates to buy, with an alert when
  that differs from the owner's usual order.

**For whoever runs it**

- **Demo mode.** The whole app on a laptop with no Supabase project, Docker or cloud account, on an
  in-process Postgres built from the real migrations and a seed of fictional suppliers and
  products. Every screenshot and the recording here come from it.
- **Health check and runbook.** `GET /api/health` reports whether the database answers and which
  commit is running; [docs/OPERATIONS.md](docs/OPERATIONS.md) covers logs, outages at the till, a
  lost tablet and yearly tasks.

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/1-till-ticket.jpg" width="380" alt="The Huerta till in Shop 1: a live weight of 0,640 kg marked Estable, product cards with their price per kilo, and a two-line ticket totalling 17,67 euros"><br><sub><b>The till.</b> Live weight from the scale (here the built-in simulator), one tap per product, a two-line ticket of 17,67 €.</sub></td>
    <td width="50%" valign="top"><img src="docs/screenshots/2-till-charged.jpg" width="380" alt="The till after charging: a green confirmation reads Cobrado 17,67 euros, Venta guardada, Se sincroniza automáticamente"><br><sub><b>Charged.</b> The sale is stored on the tablet before the ticket clears, then synced.</sub></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/7-till-offline.jpg" width="380" alt="The till offline: the status pill reads Modo Offline, Pendiente (1), and a green confirmation reads Cobrado 1,29 euros, Venta guardada, Se sincroniza automáticamente"><br><sub><b>Offline.</b> The till keeps charging with no network; the sale waits on the tablet, <i>Pendiente (1)</i>, until it syncs.</sub></td>
    <td width="50%" valign="top"><img src="docs/screenshots/3-stock-other-shops.jpg" width="380" alt="Stock Otras Tiendas: a table of products with kg and crates in Shop 1, Shop 2 and Shop 3, cells marked Bajo or Agotado"><br><sub><b>Stock Otras Tiendas.</b> Every product in all three shops; tap a cell to request crates.</sub></td>
  </tr>
</table>
<table>
  <tr>
    <td rowspan="2" valign="top"><img src="docs/screenshots/6-owner-phone.png" width="200" alt="The owner dashboard on a phone: one pending transfer with Aprobar and Rechazar, five products waiting to be published, today's sales per shop and the last 7 days"><br><sub><b>Owner dashboard on a phone</b> (390 px wide, fictional demo sales).</sub></td>
    <td valign="top"><img src="docs/screenshots/4-owner-dashboard.jpg" width="560" alt="The owner dashboard on a desktop: a pending transfer request, the unloading link, and today's revenue, tickets, average ticket and gross margin for each shop"><br><sub><b>Owner dashboard.</b> Transfer approvals, unpublished deliveries, today's sales and margin per shop (fictional demo sales).</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/screenshots/5-unloading-pricing.jpg" width="560" alt="Unloading and pricing: a draft line for Caqui Persimon from a demo factura, flagged Revisar, with the supplier cost, crates unloaded per shop and a 35 percent markup"><br><sub><b>Unloading and pricing.</b> A draft line from a scanned factura, flagged <i>Revisar</i>, with the markup linked to the €/kg price.</sub></td>
  </tr>
</table>

## Architecture

```mermaid
flowchart LR
  subgraph shop ["In each shop"]
    scale["Scale, RS-232 or USB"]
    tablet["Till tablet: POS page and IndexedDB sale queue"]
  end
  owner["Owner: phone or browser"]
  subgraph app ["Next.js app (Vercel fra1, planned)"]
    proxy["proxy.ts: PIN session gate"]
    api["Route handlers under /api"]
    actions["Owner pages and server actions"]
    cron["Vercel Cron: 21:30 report, 04:30 advice"]
  end
  subgraph supa ["Supabase"]
    db[("Postgres: RPCs, append-only ledger, RLS")]
    realtime["Realtime"]
    storage["Storage: scans, crate photos, product images"]
  end
  gemini["Google Gemini"]
  bot["Telegram, or WhatsApp via Twilio"]

  scale -->|"Web Serial weight frames"| tablet
  tablet -->|"sales, merma, transfer requests"| proxy
  owner -->|"pages, photo uploads, actions"| proxy
  proxy -->|"/api/pos, /api/ai, /api/notifications"| api
  proxy -->|"dashboard, publish, unloading, approve or reject"| actions
  api -->|"callRpc as service role"| db
  actions -->|"readRows and callRpc as service role"| db
  api -->|"invoice and crate photos, JSON schema"| gemini
  api -->|"raw photos, 4:3 product crops"| storage
  db -->|"products, ledger, transfers"| realtime
  realtime -->|"live prices and stock, 1 h JWT"| tablet
  api -->|"alerts, nightly report, buying advice"| bot
  bot -->|"signed approve or reject webhook"| api
  cron -->|"Bearer CRON_SECRET"| api
```

- **The browser never writes to the database.** Every stock and money write is one Postgres
  function (RPC), called by the server with the service role.
- **Parse once at the boundary.** Every mutation input is validated with Zod, and so is every value
  that comes back from the database, an RPC, Realtime or the AI.
- **One rhythm per kind of work.** Route handlers go through `route()`, server actions through
  `action()`, database reads through `readRows()` / `callRpc()`, browser requests through
  `requestJson()` / `useMutation()`. Expected failures are `AppError`s with a Spanish message.
- **Access** is a PIN per role, turned into a signed cookie. `proxy.ts` is an optimistic gate;
  every handler, action and page checks the session again.

The rules every change follows, the HTTP API and the auth model are in
[ARCHITECTURE.md](ARCHITECTURE.md); the schema and its security model in
[docs/DATABASE.md](docs/DATABASE.md).

### Tech stack

| Layer | Choice |
| --- | --- |
| App | Next.js 16.5 (App Router, Turbopack), React 19.3, TypeScript 5.9 in strict mode |
| UI | Tailwind CSS 4.3, lucide-react icons, Archivo font |
| Data | Supabase: Postgres (PG 15 target), Realtime, Storage; `@supabase/supabase-js` 2.120 |
| Validation | Zod 4.6 |
| AI | Google Gemini through `@google/genai` (default model `gemini-2.5-flash`), structured JSON output |
| Auth | `jose` 6.3: HS256 session and Realtime JWTs |
| Till | `idb` 8 (IndexedDB sale queue), Web Serial API (scale) |
| Images | `sharp` 0.35 (normalising photos, 4:3 product crops) |
| Messaging | Telegram Bot API and Twilio WhatsApp API over plain `fetch` (no SDK) |
| Hosting (planned) | Vercel, region `fra1`, Vercel Cron |
| Tests | Vitest 5.1, PGlite 0.6 (in-process Postgres for SQL tests and the demo), Playwright 1.66 |
| Tooling | Node.js 24, ESLint 10 with `eslint-config-next` |

## Engineering highlights

1. **A sale is saved on the tablet before the ticket clears.** It gets a UUID on the device and is
   written to IndexedDB with strict durability (then localStorage; if neither works, memory, and the
   till shows a warning); the till then sends it in the background. `record_sale` in Postgres is
   idempotent on that UUID, so a retry after a timeout cannot record the sale twice. It also never
   refuses a sale for lack of recorded stock, because an offline ticket must always be recorded: that
   is why the till in the screenshots above can sell an item marked *Sin stock*.
   ([useCheckout.ts](src/hooks/useCheckout.ts), [sale-store.ts](src/lib/offline/sale-store.ts),
   [record_sale](supabase/migrations/20261216000000_init.sql#L1227))

2. **Stock is an append-only ledger, and the database enforces it.** Stock is the sum of the ledger
   rows. Row triggers reject UPDATE and DELETE, a statement trigger rejects TRUNCATE, and those
   privileges are revoked even from `service_role`. Partial unique indexes on `reference_id` let each
   sale line, unloading, transfer side or merma be posted only once, so retries cannot corrupt stock.
   ([ledger triggers](supabase/migrations/20261216000000_init.sql#L834-L839),
   [revoke](supabase/migrations/20261216000000_init.sql#L2589),
   [one-post-per-document indexes](supabase/migrations/20261216000000_init.sql#L342-L350),
   [DATABASE.md](docs/DATABASE.md))

3. **Live stock without gaps or double counts.** Postgres hands out identity ids at INSERT, not at
   COMMIT, so a reader can see ledger row N+1 before row N commits; a till that only applies rows
   above its last id would then skip N for good. `inventory_snapshot()` takes a SHARE lock that
   waits for in-flight writers, so its `max_ledger_id` is a safe mark. The till applies a Realtime
   ledger insert only if its id is above that mark and has not been seen, and reloads the full
   snapshot every 30 s (every 8 s when Realtime is off).
   ([catalog.ts](src/lib/pos/catalog.ts), [live-catalog-store.ts](src/lib/pos/live-catalog-store.ts),
   [inventory_snapshot](supabase/migrations/20261216000000_init.sql#L2077-L2093))

4. **Unloading never loses or invents a gram.** When a supplier line is unloaded across several
   shops, each unloading posts the difference of
   `floor(cumulative crates × total grams / crates bought)` before and after it. A fully unloaded
   line therefore posts exactly the invoiced weight.
   ([apportioning in init.sql](supabase/migrations/20261216000000_init.sql#L973-L1023),
   [DATABASE.md](docs/DATABASE.md))

5. **AI output is checked, not trusted.** Gemini's structured JSON is parsed with Zod, then sanity
   checks (cost range, kg per crate, printed line total against cost × weight) flag a line for
   review, with reasons in Spanish, instead of changing values. Gemini's crate-to-line match is
   cross-checked with a word and character-pair similarity score that also rejects line ids that
   do not exist. Uploads are recognised by their first bytes, not the declared file type, and a
   crate-photo crop becomes a till image only after the owner confirms it.
   ([invoice-postprocess.ts](src/lib/ai/invoice-postprocess.ts), [matching.ts](src/lib/ai/matching.ts),
   [analyze-crate-photo.ts](src/lib/ai/analyze-crate-photo.ts), [sniff.ts](src/lib/storage/sniff.ts))

6. **PIN sign-in that holds under parallel guessing.** A 4-digit PIN becomes an HS256 JWT in an
   httpOnly cookie: 12 h for the owner, 30 days for a till, bound to one shop. Before the PIN is
   compared, Postgres records a provisional failure under an advisory lock, with caps of 5 failures
   per 15 minutes per client and 50 per hour overall. If the limiter fails, nobody signs in. PINs
   are compared in constant time. A tablet that has signed in before is not shut out when the
   overall cap trips: one last used by the owner skips it, and a paired till can then still sign in
   with the shop PIN only. So a flood of wrong guesses from elsewhere cannot lock the shops out of
   their own tills, and pairing a till earns no extra guesses at the owner PIN. The owner PIN typed on
   a till opens only that till, so no owner session is left on a shared tablet.
   ([actions.ts](src/app/login/actions.ts), [pin-limiter.ts](src/lib/auth/pin-limiter.ts),
   [login-decision.ts](src/lib/auth/login-decision.ts))

The end-to-end tests read as a day in the shops, for example:

- [a sale charged offline waits on the device and reaches the server once the network is back](e2e/pos-offline.spec.ts)
- [a two-line ticket paid by card is recorded with the till's total and takes the exact grams off the stock](e2e/pos-sale.spec.ts)
- [Tienda 1 asks Tienda 3 for a crate, the owner approves it and the crate's grams move between the shops](e2e/transfer.spec.ts)
- [a merma of 250 g of Lechuga takes exactly 250 g off the shop's stock](e2e/merma.spec.ts)

<details>
<summary><b>Six more:</b> the sync queue's rules per HTTP status, access rules in the database, whole grams and integer cents, the scale driver, the bot and crons acting once, the demo and the quality gate</summary>

7. **The sync queue acts on what the server actually answered.** No answer, 408, 425, 429 or
   5xx: retry with backoff (2 s, doubling up to 60 s). 401: pause until the PIN is entered again.
   Any other 4xx: move the sale to a *failed* list where staff retry or discard it, so one bad sale
   does not block the ones queued after it. A 2xx counts only if it acknowledges that exact
   `sale_id`, and `navigator.locks` keeps two tabs from sending at the same time.
   ([sale-queue.ts](src/lib/offline/sale-queue.ts), [sale-queue.test.ts](tests/pos/sale-queue.test.ts))

8. **Access rules live in the database, and tests keep them there.** All 20 public functions are
   `SECURITY DEFINER` with an empty `search_path`, and only `service_role` may execute them.
   Row-level security is on for all 15 tables, with 5 read-only policies for the short-lived
   Realtime JWT; everything else is denied by default. A SQL test suite checks all of this, plus
   that every foreign key has an index.
   ([security.test.ts](tests/sql/security.test.ts), [DATABASE.md](docs/DATABASE.md))

9. **Whole grams and integer cents, end to end.** The scale parser turns the digit string into
   grams with integer arithmetic, never `parseFloat(x) * 1000` (1.005 × 1000 = 1004.999…). The
   till's money helpers round half-up on integer sub-units, the same way as PostgreSQL's `round()`,
   and `record_sale` recomputes every line total on the server as `round(grams × €/kg / 1000, 2)`.
   ([parse.ts](src/lib/scale/parse.ts), [money.ts](src/lib/money.ts),
   [record_sale](supabase/migrations/20261216000000_init.sql#L1227))

10. **A scale driver with no React in it, tested without a device.** It reads the Web Serial byte
    stream, splits it into frames, and parses the common `ST,GS,+001.230kg` frame format and
    Mettler MT-SICS frames (neither was tested with a Dibal scale). It can poll the scale (`W` or ENQ), marks the reading stale after 2 s of
    silence, runs port operations one at a time and reconnects to the last USB adapter. A product tap
    is accepted only for a stable, positive, fresh reading of at most 100 kg.
    ([controller.ts](src/lib/scale/controller.ts), [parse.ts](src/lib/scale/parse.ts),
    [weighing.ts](src/lib/pos/weighing.ts))

11. **The bot and the scheduled jobs act only once.** Telegram calls are checked against a secret
    header in constant time, Twilio calls by their HMAC-SHA1 signature. Each update is de-duplicated
    with `claim_webhook_event`, and `approve_stock_transfer` locks the row and does nothing if the
    transfer is already approved. The jobs are scheduled twice in UTC to cover daylight saving
    time, with a Madrid-hour check and a database claim (`try_start_cron_run`), so only one run a
    day sends.
    ([route.ts](src/app/api/webhooks/bot/route.ts), [cron.ts](src/lib/reports/cron.ts),
    [vercel.json](vercel.json))

12. **A demo that runs the real code, and one quality gate.** Demo mode runs the app unchanged: a
    route inside the app imitates Supabase's REST and Storage APIs on an in-process Postgres
    (PGlite) built from the real migrations and seed. It answers 404 when `NODE_ENV=production`, and
    CI fails if a shop's build contains any of it. The hosted [public demo](docs/PUBLIC_DEMO.md)
    works the same way: its own Postgres in memory, no database, no keys, and a private copy of the
    shops for every visitor. `npm run check` runs strict type
    checking, ESLint with zero warnings, the unit and SQL suites, a check that the generated
    database types are current, and `next build` with no environment variables. A pull-request job
    fails if an existing migration was edited, and a separate workflow runs Playwright against the
    demo.
    ([postgrest.ts](src/lib/demo/postgrest.ts), [config.ts](src/lib/demo/config.ts),
    [ci.yml](.github/workflows/ci.yml), [e2e.yml](.github/workflows/e2e.yml))

</details>

## By the numbers

Measured on 17 December 2026 on the development laptop (Windows), just before publishing.

| Measure | Value |
| --- | --- |
| Unit, route and SQL tests (Vitest) | **1,072 tests in 82 files, all passed** |
| SQL test suites among them, running the real migrations on in-process Postgres | 9 |
| End-to-end tests (Playwright) | **14 in 9 spec files, plus 2 sign-in setup steps; all 16 passed**, in Chromium with the e2e workflow's settings and in Microsoft Edge |
| Database | 15 tables; row-level security on all 15, with 5 read policies and everything else denied; 48 SQL functions (20 public, 28 private helpers) |
| `any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable` in `src/` | 0 |

<details>
<summary>Code size, and how these were measured</summary>

| Measure | Value |
| --- | --- |
| Application code | 19,854 non-blank lines of TypeScript in 217 files (141 `.ts`, 76 `.tsx`) |
| Test code | 14,693 non-blank lines in 106 files |
| SQL | 2,820 non-blank lines: migrations 2,488, demo seed 254, local stubs 78 |
| App routes | 6 pages and 14 API route handlers (one of them serves only the local demo) |
| React component files | 59 |

File and line counts are over git-tracked files, from the repository root. "Non-blank" means not
empty and not only whitespace; comment lines are included.

```bash
npx vitest run                                         # tests and files
git ls-files 'tests/sql/*.test.ts' | wc -l             # SQL suites
npx playwright test --list                             # "Total: 16 tests in 10 files" = 14 + 2 setup
npx playwright test                                    # Microsoft Edge: 16 passed
CI=true npx playwright test                            # bundled Chromium, with e2e.yml's env: 16 passed
git ls-files 'src/*.ts' 'src/*.tsx' | xargs cat | grep -cv '^[[:space:]]*$'
git ls-files 'tests/*' 'e2e/*' | xargs cat | grep -cv '^[[:space:]]*$'
git ls-files 'supabase/*.sql' | xargs cat | grep -cv '^[[:space:]]*$'
cat supabase/migrations/*.sql | grep -oiE 'create[[:space:]]+table' | wc -l
cat supabase/migrations/*.sql | grep -ciE 'enable[[:space:]]+row[[:space:]]+level[[:space:]]+security'
cat supabase/migrations/*.sql | grep -oiE 'create[[:space:]]+policy' | wc -l
cat supabase/migrations/*.sql | grep -oiE 'create[[:space:]]+(or[[:space:]]+replace[[:space:]]+)?function' | wc -l
git ls-files 'src/app/*' | grep -cE '/page\.tsx$'      # and '/route\.ts$'
git ls-files 'src/components/*.tsx' | wc -l
git grep -nE '@ts-ignore|@ts-expect-error|eslint-disable' -- src | wc -l
git grep -nE ': *any([^A-Za-z0-9_]|$)|as any([^A-Za-z0-9_]|$)|<any>' -- src | wc -l
```

</details>

## Status

Huerta is **not deployed yet**. It is being prepared to run in the owner's three shops in Zaragoza.

**Verified so far** (on the development laptop, 17 December 2026)

- The Vitest suite passes: 1,072 tests in 82 files, including the 9 SQL suites that run the real
  migrations on in-process Postgres.
- The Playwright suite passes against the demo backend: 14 end-to-end tests plus 2 sign-in setup
  steps, in Microsoft Edge and in Chromium with the e2e workflow's settings.
- `npm run check`, the CI quality gate, passes with `CI=true` and `TZ=UTC` in a clean copy of the
  files to be pushed, with no environment file. This was a rehearsal of the CI job on Windows,
  before the first push; on GitHub the job runs on Linux (`ubuntu-latest`).
- The whole app runs in demo mode (PGlite backend, built-in scale simulator), where the owner has
  checked it. Every screenshot and the recording on this page come from there.

**On GitHub:** GitHub Actions runs both workflows ([ci.yml](.github/workflows/ci.yml),
[e2e.yml](.github/workflows/e2e.yml)) on every push to `main` and on every pull request; the CI and
e2e badges at the top show the latest result.

**Not verified yet**

- **A real Supabase project.** The app has never run against one. The Realtime path (1 h JWT,
  `postgres_changes`) is written and unit-tested, but in demo mode Realtime answers 501 and the
  tills poll every 8 s instead.
- **A real scale.** Only the simulator has been used. The frame parser and the scale driver are
  covered by unit tests, not yet by hardware.
- **Real keys for Gemini, Telegram and Twilio.** Never used. In demo mode the invoice and crate
  scans return canned results, and no bot message has been sent.
- **Production hosting.** Nothing is on Vercel yet, so the 21:30 and 04:30 jobs have never run on
  schedule.
- **Content-Security-Policy** is sent as Report-Only for now, not enforced.

Next: the go-live checklist in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), from an empty Supabase
project to the first sale on each till.

## Quick start: run it locally

Demo mode needs no Supabase project, Docker or cloud account: it builds an in-process Postgres
(PGlite) from the real migrations and a demo seed. You need Node.js 24 and npm.

```bash
git clone https://github.com/zainkhan20078-spec/huerta.git
cd huerta
npm ci
```

Create `.env.local` (git-ignored) for the demo in one paste, in a POSIX shell (macOS, Linux or Git
Bash on Windows). The two PINs are for the local demo only; change them if you like.

```bash
cat > .env.local <<EOF
DEMO_MODE=1
NEXT_PUBLIC_SUPABASE_URL=http://localhost:3100/api/demo-supabase
NEXT_PUBLIC_SUPABASE_ANON_KEY=demo-anon-key
SUPABASE_SERVICE_ROLE_KEY=demo-service-role-key
AUTH_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64'))")
OWNER_PIN=2468
STAFF_PIN=1357
EOF
```

Then start it and open <http://localhost:3100>:

```bash
npm run dev:demo
```

Sign in with `OWNER_PIN` for the owner screens and every till, or with `STAFF_PIN` on a till. The
first request builds the demo database; the console logs `demo.db_created` when it is ready.
Without `GEMINI_API_KEY` the invoice and crate-photo scans return canned results, so every screen
works with no AI account.

Every npm script, the same `.env.local` written by hand, and the e2e suite:
[docs/SETUP.md](docs/SETUP.md). Where the demo data lives and how to reset it:
[docs/DEMO.md](docs/DEMO.md).

### Deploy

Going live is a checklist in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), from empty Supabase and
Vercel projects to the first sale on each till. CI ([ci.yml](.github/workflows/ci.yml)) runs
`npm run check` and the public demo on every push to `main` and every pull request, and on pull
requests rejects edits to existing migrations; [e2e.yml](.github/workflows/e2e.yml) runs Playwright. Branch protection for
your own copy: [docs/SETUP.md](docs/SETUP.md#put-it-on-github).

## Project structure

```
src/app/            pages, layouts, error and loading screens, API route handlers (src/app/api/)
src/components/     ui/ (design-system primitives), product/, pos/ (till), admin/ (owner)
src/hooks/          client hooks: sale queue, checkout, live catalog, scale, mutations
src/lib/            server and shared code: auth, money, scale driver, offline queue, AI, bot, reports, demo backend
src/proxy.ts        the PIN-session gate in front of pages and APIs
supabase/           migrations (the schema), seed.sql (demo data only), local-stubs.sql, config.toml
scripts/            database type generator, demo reset, the schema loader shared by tests and demo
tests/              Vitest: unit, route and SQL suites (SQL on PGlite)
e2e/                Playwright suite against the demo backend
docs/               the documents below, the screenshots and the demo recording (docs/demo/)
.github/workflows/  CI (ci.yml), e2e (e2e.yml) and the weekly look at the holiday calendar (calendar.yml)
```

| Document | For |
| --- | --- |
| [docs/SPEC.md](docs/SPEC.md) | The owner's brief, verbatim. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Maintainers: rules, request rhythm, API, auth, design system. |
| [docs/DATABASE.md](docs/DATABASE.md) | Schema, ledger, RPCs, security model, migrations. |
| [docs/AUTOMATION.md](docs/AUTOMATION.md) | Owner bot (Telegram / WhatsApp), nightly report, buying advice, crons. |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | From empty Supabase and Vercel projects to the first sale; backups. |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Runbook: health check, logs, outages at the till, lost tablet, yearly tasks. |
| [docs/DEMO.md](docs/DEMO.md) | The local demo backend. |
| [docs/PUBLIC_DEMO.md](docs/PUBLIC_DEMO.md) | Hosting a public showcase with invented data. |
| [docs/SETUP.md](docs/SETUP.md) | Local setup in full, every npm script, CI and branch protection. |

## License

Huerta is **source-available, not open source**. It is licensed under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md).

- You are free to read it, learn from it, and use and change it for non-commercial purposes, as
  the license defines them.
- Any business use, such as running it in a shop, needs a separate paid commercial license from the
  owner. To ask for one, [open a GitHub issue](https://github.com/zainkhan20078-spec/huerta/issues/new?title=Commercial%20license)
  titled **Commercial license**.

Required Notice: Copyright 2026 Zain Khan (https://github.com/zainkhan20078-spec)
