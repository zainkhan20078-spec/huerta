# Setup, scripts and CI

The long version of the README's [Quick start](../README.md#quick-start-run-it-locally): running
the local demo, every npm script, and putting a copy on GitHub with CI. Going to production is a
separate checklist: [DEPLOYMENT.md](DEPLOYMENT.md).

## Run the local demo

Demo mode runs everything on your computer: no Supabase project, no Docker, no cloud account.
A built-in Postgres (PGlite) is created from the real migrations and the demo seed. How the demo
backend works, where its data lives and what it does not do: [DEMO.md](DEMO.md).

You need Node.js 24 and npm.

1. Install the dependencies:

   ```bash
   npm ci
   ```

2. Create `.env.local` in the project folder (it is git-ignored). Use your own 4-digit PINs and a
   random secret of at least 32 characters, for example from `openssl rand -base64 48` or, with
   only Node.js installed,
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`:

   ```dotenv
   DEMO_MODE=1
   NEXT_PUBLIC_SUPABASE_URL=http://localhost:3100/api/demo-supabase
   NEXT_PUBLIC_SUPABASE_ANON_KEY=demo-anon-key
   SUPABASE_SERVICE_ROLE_KEY=demo-service-role-key
   AUTH_SECRET=<at least 32 random characters>
   OWNER_PIN=<4 digits>
   STAFF_PIN=<4 other digits>
   ```

   The two keys must be exactly these values. They are not secrets: the demo backend accepts
   only them, and only on your own machine. To run the e2e suite as well, add a `CRON_SECRET` of
   16 or more characters.

3. Start it and open <http://localhost:3100>:

   ```bash
   npm run dev:demo
   ```

   Sign in with `OWNER_PIN` for the owner screens and every till, or with `STAFF_PIN` on a till.
   The first request builds the demo database; the console logs `demo.db_created` when it is
   ready.

Without `GEMINI_API_KEY` the demo answers the invoice and crate-photo scans with canned results
(a sample factura, a crate count), so every screen works with no AI account; add a real key to
`.env.local` to use Gemini. Production always needs the key. To start again from the seed, stop
the dev server and run `npm run demo:reset` ([DEMO.md, Start over](DEMO.md#start-over)).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev:demo` | Development server on port 3100 (demo mode with the `.env.local` above). |
| `npm run dev` | Development server on port 3000, against whatever `.env.local` points at. |
| `npm run check` | **The quality gate**, the same as CI: typecheck, lint (0 warnings), unit and SQL tests, `db:types:check`, `next build`. Run it before every push. |
| `npm run test:e2e` | Playwright suite in the installed Microsoft Edge. It reuses the `npm run dev:demo` server (or starts it) and **writes to your `.demo/` data**: sales, a merma, a factura, a product, a transfer ([DEMO.md](DEMO.md#the-e2e-suite)). Needs `CRON_SECRET` in `.env.local`. `npm run demo:reset` brings the seed back. |
| `npm run check:all` | `check`, then `test:e2e`. |
| `npm run test:demo` | Playwright suite of the hosted public demo, on two servers that run its production build. Needs that build first ([ARCHITECTURE.md §10](../ARCHITECTURE.md#10-the-public-demo)). |
| `npm run test` / `npm run test:watch` | Vitest only (`tests/**`). SQL suites run Postgres in-process. |
| `npm run typecheck`, `npm run lint` | `tsc --noEmit`; ESLint with `--max-warnings 0`. |
| `npm run db:types` / `npm run db:types:check` | Regenerate `src/lib/supabase/database.types.ts` from the migrations / fail when it is out of date. |
| `npm run demo:reset` | Delete the demo database and uploads (`.demo/`). Stop the dev server first. |
| `npm run build`, `npm run start` | Production build and server. |

## Put it on GitHub

Two workflows run on every push to `main` and on every pull request:

- [`.github/workflows/ci.yml`](../.github/workflows/ci.yml): job **npm run check** runs that command
  and then fails if the build of a shop contains anything of the public demo. Job **locking on PostgreSQL 15** tests the
  stock ledger with several connections at once, which no test on your machine does. Job **check** is green only when both
  are: it is the one to require. Job **public demo** builds that demo and tests it as it is hosted. Job **migrations are append-only** (pull requests only) fails if an existing file in
  `supabase/migrations/` was edited, renamed or deleted, or if a new migration does not sort after
  the last one.
- [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml): the Playwright suite in Chromium,
  against a throwaway demo database.

A third, [`calendar.yml`](../.github/workflows/calendar.yml), runs every Monday. It fails when fewer than three
months of holidays are known and says what to add. It blocks nothing.

To create a repository from a copy that has no git history yet:

```bash
git init -b main
git add -A
git status            # .env.local, .demo/ and .next/ must NOT be listed
git commit -m "Initial import"
gh repo create <owner>/huerta --private --source . --push
```

Then, on GitHub: **Settings → Branches → Add rule** for `main`: require a pull request and the
status checks **check**, **public demo** and **migrations are append-only** (from
`.github/workflows/ci.yml`).
Connect the repository to Vercel ([DEPLOYMENT.md](DEPLOYMENT.md)) so production deploys only come
from `main`.

Huerta is licensed under the PolyForm Noncommercial License 1.0.0 ([LICENSE.md](../LICENSE.md)):
a copy for business use needs a commercial license first (see the README, [License](../README.md#license)).
