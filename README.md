# Fruterías

Till, stock and supplier-invoice system for three fruit and vegetable shops in Zaragoza
(Shop 1, Shop 2, Shop 3). The client's brief is [docs/SPEC.md](docs/SPEC.md).

- **Till (POS).** A touchscreen tablet with a serial scale in every shop: weigh, tap the product,
  charge (cash, card or Bizum). Sales are queued on the tablet, so the till keeps selling through
  short Wi-Fi drops.
- **Stock.** Every movement (unloading, sale, transfer, merma) is a row in an append-only ledger, per
  shop and product. Staff see the other shops' stock and can ask for crates; the owner approves the
  transfer from Telegram or WhatsApp.
- **Invoices with AI.** The owner photographs the supplier's facturas; Gemini reads them into draft
  lines. At unloading, a photo of the crates assigns them to a shop. The owner reviews the prices and
  pushes them to the three tills at once.
- **Owner messages.** A closing report at 21:30 and buying advice at 04:30, on Telegram or WhatsApp.

| Till: ticket | Till: charged | Stock in the other shops |
| --- | --- | --- |
| ![Till with a ticket of two lines](docs/screenshots/1-till-ticket.jpg) | ![Till after charging](docs/screenshots/2-till-charged.jpg) | ![Stock of the other shops](docs/screenshots/3-stock-other-shops.jpg) |

| Owner dashboard | Unloading and pricing |
| --- | --- |
| ![Owner dashboard](docs/screenshots/4-owner-dashboard.jpg) | ![Draft line with markup and final price](docs/screenshots/5-unloading-pricing.jpg) |

## Quick start (demo mode)

Demo mode runs everything on your computer: no Supabase project, no Docker, no cloud account.
A built-in Postgres (PGlite) is created from the real migrations and the demo seed.

You need Node.js 24 and npm.

1. Install the dependencies:

   ```bash
   npm ci
   ```

2. Create `.env.local` (it is git-ignored). Use your own 4-digit PINs and a random secret
   (`openssl rand -base64 48`):

   ```dotenv
   DEMO_MODE=1
   NEXT_PUBLIC_SUPABASE_URL=http://localhost:3100/api/demo-supabase
   NEXT_PUBLIC_SUPABASE_ANON_KEY=demo-anon-key
   SUPABASE_SERVICE_ROLE_KEY=demo-service-role-key
   AUTH_SECRET=<at least 32 random characters>
   OWNER_PIN=<4 digits>
   STAFF_PIN=<4 other digits>
   ```

3. Start it and open <http://localhost:3100>:

   ```bash
   npm run dev:demo
   ```

   Sign in with `OWNER_PIN` for the owner screens and every till, or with `STAFF_PIN` on a till.
   The first request builds the demo database (5 to 10 seconds).

Without `GEMINI_API_KEY` the demo answers the invoice and crate-photo scans with canned results
(a sample factura, a crate count), so every screen works with no AI account; add a real key to
use Gemini. Production always needs the key. [docs/DEMO.md](docs/DEMO.md) explains where the demo
data lives and how to reset it.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev:demo` | Development server on port 3100 (demo mode with the `.env.local` above). |
| `npm run dev` | Development server on port 3000, against whatever `.env.local` points at. |
| `npm run check` | **The quality gate**, the same as CI: typecheck, lint (0 warnings), unit and SQL tests, `db:types:check`, `next build`. Run it before every push. |
| `npm run test:e2e` | Playwright suite in the installed Microsoft Edge. It reuses the `npm run dev:demo` server (or starts it) and **writes to your `.demo/` data**: sales, a merma, a factura, a product, a transfer ([docs/DEMO.md](docs/DEMO.md#the-e2e-suite)). Needs `CRON_SECRET` in `.env.local`. `npm run demo:reset` brings the seed back. |
| `npm run check:all` | `check`, then `test:e2e`. |
| `npm run test` / `npm run test:watch` | Vitest only (`tests/**`). SQL suites run Postgres in-process. |
| `npm run typecheck`, `npm run lint` | `tsc --noEmit`; ESLint with `--max-warnings 0`. |
| `npm run db:types` / `npm run db:types:check` | Regenerate `src/lib/supabase/database.types.ts` from the migrations / fail when it is out of date. |
| `npm run demo:reset` | Delete the demo database and uploads (`.demo/`). Stop the dev server first. |
| `npm run build`, `npm run start` | Production build and server. |

## How it is built

- **Next.js 16 App Router** (React 19, TypeScript strict, Tailwind CSS 4) on **Vercel**, region `fra1`.
- **Supabase Postgres** in the EU. Every stock and money write is one Postgres function (RPC) called
  by the server with the service role; the browser never writes to the database.
- **One rhythm per kind of work:** route handlers go through `route()`, server actions through
  `action()`, database reads through `readRows()`/`callRpc()`, browser requests through
  `requestJson()`/`useMutation()`. Errors are `AppError`s with a Spanish message.
- **Access** is a PIN per role, turned into a signed cookie (owner 12 h, a till 30 days).
- **Owner bot and crons:** Telegram or WhatsApp (Twilio), Vercel Cron twice a day, Gemini for documents.

Details, rules and the directory map: [ARCHITECTURE.md](ARCHITECTURE.md).

## Project layout

```
src/app/          pages, layouts, error/loading screens, API routes (src/app/api/**)
src/components/   ui/ (design-system primitives), product/, pos/, admin/
src/hooks/        client hooks (sale queue, live catalog, scale, mutations)
src/lib/          server and shared code: errors, http, log, env, auth, supabase, ai, bot, reports, …
supabase/         migrations (the schema), seed.sql (demo data only), local-stubs.sql (local copies only), config.toml
scripts/          type generator, demo reset, lib/schema.mjs (the SQL that builds a local database)
tests/            Vitest suites (unit, routes, SQL on PGlite)
e2e/              Playwright suite
docs/             the documents below
```

## Documents

| Document | For |
| --- | --- |
| [docs/SPEC.md](docs/SPEC.md) | The client's brief (verbatim). |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Maintainers: rules, request rhythm, API, auth, design system. |
| [docs/DATABASE.md](docs/DATABASE.md) | Schema, ledger, RPCs, security model, migrations. |
| [docs/AUTOMATION.md](docs/AUTOMATION.md) | Owner bot (Telegram / WhatsApp), nightly report, buying advice, crons. |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | From empty Supabase and Vercel projects to the first sale; backups. |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Runbook: health check, logs, outages at the till, lost tablet, yearly tasks. |
| [docs/DEMO.md](docs/DEMO.md) | The local demo backend. |

## Put it on GitHub

This folder is not a git repository yet. To create one and turn on CI:

```bash
git init -b main
git add -A
git status            # .env.local, .demo/ and .next/ must NOT be listed
git commit -m "Initial import"
gh repo create <owner>/fruterias --private --source . --push
```

Then, on GitHub: **Settings → Branches → Add rule** for `main`: require a pull request and the
status checks **check** and **migrations are append-only** (from `.github/workflows/ci.yml`).
Connect the repository to Vercel ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)) so production deploys
only come from `main`.
