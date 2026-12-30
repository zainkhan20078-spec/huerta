# Local demo mode (no Supabase, no Docker)

Demo mode runs the whole app on your computer with a built-in database. You do not need a
Supabase project, Docker or any cloud account. The app's own code is unchanged: it still
talks to "Supabase" through `@supabase/supabase-js`, but the Supabase URL points at a route
inside the app (`/api/demo-supabase/...`). That route answers like Supabase's REST and Storage
APIs, using an in-process Postgres ([PGlite](https://pglite.dev)) that is built from the real
`supabase/migrations/*.sql` and `supabase/seed.sql`.

Demo mode is for trying the app and for development only. It is switched off automatically in
production builds (`NODE_ENV=production`), where the route answers 404 to everything.

## Run it

1. Put this in `.env.local` (plus the usual `AUTH_SECRET`, `OWNER_PIN`, `STAFF_PIN`, …):

   ```dotenv
   DEMO_MODE=1
   NEXT_PUBLIC_SUPABASE_URL=http://localhost:3100/api/demo-supabase
   NEXT_PUBLIC_SUPABASE_ANON_KEY=demo-anon-key
   SUPABASE_SERVICE_ROLE_KEY=demo-service-role-key
   ```

   The two keys must be exactly these values. They are not secrets: the demo backend only
   accepts them, and only on your own machine.

2. Start the dev server on port 3100 (the port in the URL above):

   ```bash
   npm run dev:demo
   ```

3. Open <http://localhost:3100> and sign in with the `OWNER_PIN` or `STAFF_PIN` from your
   `.env.local`.

Shops 1 and 2 sell on the tablet, with the scale simulator. Shop 3's till is off (it sells on its
own scales): its tablet does waste and stock. "Funciones" (`/admin/ajustes`) switches it on.

The first request builds the database; when it is ready the console shows the log line
`{"level":"info","event":"demo.db_created","sql_files":…}`. Later starts reuse it for as long as
the SQL files are unchanged.

Without `GEMINI_API_KEY` the AI answers with canned results (`src/lib/demo/ai-responder.ts`,
`ai-fixtures.ts`), picked by the file's size, not its content: a factura scan returns a sample
invoice from one of two demo suppliers with 4–6 lines (some files also bring a product the
catalogue does not have yet), and a crate photo reports 1 to all remaining crates of one candidate
line. Add a real key to `.env.local` to use Gemini instead. The canned answers exist only here and in
the [public demo](PUBLIC_DEMO.md), never in a real shop.

The products' pictures are the files in `public/demo/products/` (`supabase/seed.sql` sets their paths).

## Where the data lives

Everything is in `.demo/` in the project folder (ignored by git):

| Path | What it is |
| --- | --- |
| `.demo/pgdata/` | The database (sales, invoices, stock, …) |
| `.demo/open-by.pid` | The process that has the database open. A second server on the same folder is refused: each would go on with its own copy |
| `.demo/schema.sha256` | Fingerprint of the SQL the database was built from (stubs, migrations, seed) |
| `.demo/storage/<bucket>/<path>` | Uploaded files (product images, invoice scans, crate photos), each with a `#meta.json` file holding its content type |

Your data stays between restarts. If a file in `supabase/migrations/`, `supabase/seed.sql` or
`supabase/local-stubs.sql` changes, the database is rebuilt on the next request, even while the
server is running. The console then shows the `demo.db_rebuilt` log line. **A rebuild deletes all
demo data and uploaded files.** The demo starts again from the seed.

On a laptop the Playwright suite writes to this same data: see [The e2e suite](#the-e2e-suite).

## Start over

```bash
# stop the dev server first (Ctrl+C), then:
npm run demo:reset
npm run dev:demo
```

`demo:reset` deletes `.demo/`. It refuses to run if that folder holds files the demo did not
create. `DEMO_DATA_DIR=/some/folder` moves the data somewhere else, for both the server and
the reset script.

## The e2e suite

`npm run test:e2e` (Playwright, `playwright.config.ts`) drives the real screens against the demo
backend. It reads `OWNER_PIN`, `STAFF_PIN` and `CRON_SECRET` (16+ characters) from `.env.local`
(`e2e/env.ts`) and refuses any backend but `http://localhost:<port>/api/demo-supabase`.

- **On a laptop** it reuses the demo server already running on that port (`npm run dev:demo`), or
  starts `next dev` there itself: Next 16 allows one `next dev` per folder. Either way it works on
  **your `.demo/` data**, and every run leaves behind:
  - three Shop 1 sales: 1 kg of Naranja (cash); 500 g of Tomate Daniela (cash, charged offline);
    1230 g of Naranja + 500 g of Tomate Daniela (card);
  - from the test of what the till says under "Cobrado": two more Shop 1 sales of 500 g (cash), one of
    Naranja and one of Tomate Daniela;
  - from the test that the next customer's same bag is a new sale: one more Shop 1 sale of 500 g of
    Naranja (cash);
  - one sale of 500 g of Naranja (cash) in each of the three shops, for the day close;
  - a 250 g merma of Lechuga in Shop 1;
  - from the switch test: one more sale of 500 g of Naranja and a 350 g merma of Lechuga in Shop 1,
    and a transfer request to Shop 3 left waiting. It puts the switches back to their defaults;
  - one canned factura from the scan, with its draft lines;
  - the manual item `Producto E2E`: 10 kg in 2 crates, one for Shop 1 and one for Shop 3, at
    2,60 or 2,82 €/kg (it alternates, so every run publishes a price change);
  - a publish of **every** draft on the unloading screen: the two above and any of yours (a draft
    with an invalid price blocks the publish and fails the run);
  - two Shop 3 → Shop 1 transfers of 1 crate, approved by the owner: one of a product Shop 3 has, one of Naranja;
  - the run's PIN attempts, including one wrong PIN, on a device paired by that run (so they
    never lock `/login`).

  The cron checks are dry runs and store nothing. `npm run demo:reset` brings the seed back.
- **In CI** (`.github/workflows/e2e.yml`) it starts its own server on a throwaway data folder
  (`DEMO_DATA_DIR=.demo-e2e`, new with every checkout).
- **Browser.** On a laptop it drives the Microsoft Edge installed on the machine, drawing in software
  so that a graphics driver that stops answering cannot freeze it (`playwright.config.ts`, `channel:
  "msedge"`); without Edge, `npx playwright install msedge`. CI installs Playwright's Chromium
  (`npx playwright install --with-deps chromium`).
- A browser console message containing "Content Security Policy" (the policy is report-only, so
  violations appear only there) or an uncaught page error fails the test (`e2e/support/fixtures.ts`).

## What works

- **Database API (PostgREST v12 behaviour)** for everything the app uses:
  - reads with column lists, aliases and casts
  - related rows in both directions (`products(name)`, `invoice_lines(...)`), including
    `!inner`, `!fk_hint` and nested relations
  - filters: `eq neq gt gte lt lte like ilike is in cs cd ov fts`, `not.`, and
    `or=(...)` / `and(...)` (also on related rows)
  - `order` (with `nullsfirst`/`nullslast`), `limit`/`offset`/`Range`, and counts
    (`count: "exact"`, `head: true`)
  - `.single()` / `.maybeSingle()`
  - insert, upsert (`onConflict`, `ignoreDuplicates`, `defaultToNull`), update and delete,
    with `.select()`
  - `.rollback()` and `maxAffected`
  - every RPC: jsonb, boolean, void, scalar and table results
- **Errors behave as on Supabase.** `raise exception 'CRATES_EXCEED_REMAINING'` arrives as
  `error.message === "CRATES_EXCEED_REMAINING"`, with the same `code`, `details` and HTTP
  status (`23505` → 409, `P0001` → 400, …).
- **Number and date formats match Supabase.** Numbers and `numeric` come back as JS numbers.
  Timestamps are in UTC, like `2026-12-16T09:00:00+00:00`.
- **Storage**:
  - uploads (`upsert`, bucket size and file-type limits)
  - public URLs, and downloads with the service key
  - signed URLs (`createSignedUrl(s)`)
  - `remove`, `list` and `listBuckets`

## What does not work (by design)

- **Realtime.** Route handlers cannot hold WebSockets, so `/realtime/v1` answers 501. Live
  updates fall back to the app's polling. You may see websocket retry messages in the
  browser console; they are harmless.
- **Supabase Auth and Edge Functions.** These answer 404. The app uses its own PIN sign-in.
- **Row-level security is not enforced.** The service key bypasses it, as on Supabase. The
  anon key is simply read-only (no writes, no RPCs).
- **PostgREST features the app does not use:** spread (`...rel()`), aggregates (`count()`),
  many-to-many embeds through a join table, embeds on views, and GraphQL.
- **Signed URLs expire when the dev server restarts.** They are signed with a key that lives
  only in memory.
- **One process at a time.** The database is a single in-process instance, so do not point two
  dev servers at the same `.demo/` folder.
- **Speed.** It is fast enough for one person clicking through the app. It is not a load-test
  target.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Every Supabase call fails with 404 | `DEMO_MODE=1` is missing, or you ran a production build. Demo mode is dev only. |
| 401 "Invalid API key" | The keys in `.env.local` must be exactly `demo-anon-key` / `demo-service-role-key`. |
| 503 `DEMO_DB_UNAVAILABLE` | A migration or the seed failed to apply. The message names the file and the Postgres error. Fix the SQL; the next request retries. |
| Product images do not load | The image URL must use the same host and port as `NEXT_PUBLIC_SUPABASE_URL` (`localhost:3100`). |
| Strange data after editing SQL by hand | `npm run demo:reset` |

## For developers

- Code: `src/lib/demo/` (backend), `src/app/api/demo-supabase/[...path]/route.ts` (entry
  point), `tests/demo/` (Vitest: `npx vitest run tests/demo`). The database is built from
  `schemaScripts()` (`scripts/lib/schema.mjs`: `supabase/local-stubs.sql`, then every migration
  by name), the same SQL as the SQL tests and the type generator, then `supabase/seed.sql`.
- Logs go through `src/lib/log.ts` (one JSON line each): `demo.db_created` / `demo.db_rebuilt`
  (info, field `sql_files`), and at error level `demo.backend_unavailable` (the 503 below),
  `demo.postgrest_failed` (5xx only, field `code`) and `demo.storage_failed`.
- The REST layer builds SQL with `$n` parameters for every value. Table, column and function
  names are only accepted if they exist in the database catalogue. Storage keys are checked
  segment by segment, and the final path is resolved and verified to stay inside the bucket
  folder.
- Requests run as the database owner, each in its own transaction, so `security definer`
  RPCs and triggers behave as they do on Supabase. `auth.uid()` / `auth.jwt()` read
  `request.jwt.claims`, set per request to the caller's role.
