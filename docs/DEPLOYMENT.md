# Deployment

One checklist from an empty Supabase project and an empty Vercel project to the first sale. Do
the steps in order. Details live in [DATABASE.md](DATABASE.md) (schema, migrations) and
[AUTOMATION.md](AUTOMATION.md) (owner bot, crons); this page links to them instead of repeating
them. Day-to-day operation is in [OPERATIONS.md](OPERATIONS.md).

You need: the GitHub repository (see [SETUP.md, Put it on GitHub](SETUP.md#put-it-on-github)), the
[Supabase CLI](https://supabase.com/docs/guides/cli), `openssl`, `curl`, and the owner's phone with
Telegram (or WhatsApp).

## 1. Supabase

1. **Create the project.** Region **Frankfurt (eu-central-1)**: the functions run in Vercel's
   `fra1` (`vercel.json`), and every request makes 1 to 4 database calls one after another, so the
   two must sit together. The data also stays in the EU. Supabase has no Madrid region today; if it
   gets one, move Vercel's region with it, never one without the other.
   Plan: **Pro or higher**, for daily backups (see [Backups and retention](#backups-and-retention)).
   Keep the database password in the owner's password manager.
2. **Apply the migrations** (schema, storage buckets, realtime publication and the holiday
   calendar). Never run `supabase/seed.sql` here: it is demo data.

   ```bash
   supabase link --project-ref <project-ref>
   supabase db push
   ```

   From this first push on, the applied migrations are frozen: every later change is a new migration
   file ([DATABASE.md, Changing the schema](DATABASE.md#changing-the-schema)).
3. **Check what the migration created.**
   - Storage: buckets `product-images` (public), `invoice-scans` and `unloading-photos` (private).
   - Database → Publications → `supabase_realtime` lists `products`, `inventory_ledger` and
     `stock_transfers`.
4. **Disable sign-ups.** Authentication → Sign In / Providers → turn off "Allow new users to sign
   up". The app signs in with PINs, never with Supabase Auth.
5. **Copy the keys** for §3: Project URL, the `anon` (publishable) key, the `service_role` (secret)
   key, and Project Settings → JWT Keys → **Legacy JWT secret**. The legacy secret lets the tills
   receive stock and price changes live. If the project has no legacy secret, leave
   `SUPABASE_JWT_SECRET` empty: the tills then refresh every few seconds instead.

## 2. Secrets and the owner's channel

6. **Generate the secrets** (each one different):

   ```bash
   openssl rand -base64 48    # AUTH_SECRET (signs the PIN cookies)
   openssl rand -base64 32 | tr -d '/+=' | cut -c1-40    # CRON_SECRET, and INTERNAL_API_SECRET if n8n is used
   ```

7. **Choose the PINs** with the owner: `OWNER_PIN` and `STAFF_PIN`, 4 digits each, different.
   The app refuses `1234` and `5678`, the public demo's PINs: it is not built and does not start.
   Choose new ones for production: never reuse the demo and CI test PINs (the README's Quick start,
   `.github/workflows/e2e.yml`) or the ones in your local demo `.env.local`.
8. **Set up the owner's channel**: Telegram ([AUTOMATION.md §2](AUTOMATION.md#2-telegram), steps 1
   and 2: bot token and chat id; invent a `TELEGRAM_WEBHOOK_SECRET` of 16 to 256 characters
   `A-Z a-z 0-9 _ -`) or WhatsApp through Twilio ([AUTOMATION.md §3](AUTOMATION.md#3-twilio-whatsapp)).
9. **Gemini**: create an API key in Google AI Studio on a project with billing, so the invoice scans
   are not rate-limited at the first delivery.

## 3. Vercel

10. **Import the repository** (Framework: Next.js). The Node.js version comes from
    `package.json` `engines.node` (24.x). Settings → Git: production branch `main`.
11. **Environment variables** for the **Production** environment, from the table below. For
    **Preview**, use a separate staging Supabase project or set nothing: a preview with production
    keys writes to the real tills' database. A deployment with a missing or invalid variable does
    not start; its Runtime Logs say `Production environment is not valid:` and list every problem by
    variable name (e.g. `SUPABASE_SERVICE_ROLE_KEY: missing`), never with its value.
12. **Deploy** (push to `main`, or Deployments → Redeploy). Check Settings → Functions shows
    Frankfurt (`fra1`). Add the shop's domain under Settings → Domains if there is one.

### Environment variables

Source: `src/lib/env.ts`; `assertProductionEnv()` checks all of them when a production server
starts (`src/instrumentation.ts`). Every change needs a redeploy: the `NEXT_PUBLIC_*` values are
built into the pages.

| Variable | Required | Rule | Where it comes from |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | yes | URL | Supabase Project URL (step 5). Also sets the CSP and image allow-list at build time. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | not empty | Supabase `anon` key (used only for Realtime in the browser). |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | not empty | Supabase `service_role` key. Server only, never `NEXT_PUBLIC_`. |
| `SUPABASE_JWT_SECRET` | no | ≥ 32 characters when set | Legacy JWT secret (step 5). Empty: the tills poll. |
| `AUTH_SECRET` | yes | ≥ 32 characters | Step 6. Changing it logs every device out. |
| `OWNER_PIN` | yes | exactly 4 digits | Step 7. Owner screens and every till. |
| `STAFF_PIN` | yes | exactly 4 digits, ≠ `OWNER_PIN` | Step 7. One till per tablet. |
| `CRON_SECRET` | yes | ≥ 16 characters | Step 6. Vercel sends it to the crons by itself. |
| `INTERNAL_API_SECRET` | no | ≥ 16 characters when set | Step 6, only for n8n ([AUTOMATION.md §5](AUTOMATION.md#5-n8n-alternative)). |
| `GEMINI_API_KEY` | yes | not empty | Step 9. |
| `GEMINI_MODEL` | no | not empty | Default `gemini-2.5-flash`. |
| `BOT_PROVIDER` | no | `telegram` \| `whatsapp` | Default `telegram`. Selects which block below is required. |
| `BOT_LOCALE` | no | `es` \| `en` | Default `es`. |
| `TELEGRAM_BOT_TOKEN` | Telegram | not empty | @BotFather. |
| `TELEGRAM_OWNER_CHAT_ID` | Telegram | numeric | AUTOMATION.md §2 step 2. |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram | 16–256 of `A-Z a-z 0-9 _ -` | You choose it; used again in step 13. |
| `TWILIO_ACCOUNT_SID` | WhatsApp | `AC` + 32 hex | Twilio console. |
| `TWILIO_AUTH_TOKEN` | WhatsApp | not empty | Twilio console. |
| `TWILIO_WHATSAPP_FROM` | WhatsApp | `whatsapp:+<number>` | Sandbox or approved sender. |
| `OWNER_WHATSAPP_TO` | WhatsApp | `whatsapp:+<number>` | The owner's phone. |
| `TWILIO_TRANSFER_CONTENT_SID` | no | `HX` + 32 hex when set | Quick-reply template (AUTOMATION.md §3.3). |
| `PUBLIC_BASE_URL` | WhatsApp | URL | Exact public origin Twilio calls, e.g. `https://huerta.example.es`. |

Never set `DEMO_MODE` or `DEMO_DATA_DIR` on Vercel (they are for the local demo and are ignored in
production anyway). Never set `PUBLIC_DEMO` on the shop's project: it belongs to the separate
showcase deployment, in another Vercel team ([PUBLIC_DEMO.md](PUBLIC_DEMO.md)). With it the build
stops, and the version that is live stays live. Vercel sets `VERCEL_GIT_COMMIT_SHA` itself;
`/api/health` reports it.

### Platform limits the code is sized for

- **Region** `fra1` for every function (`vercel.json` `regions`).
- **Duration** (`maxDuration` in the route files): AI scans and crons 60 s, the bot webhook and the
  notification re-send 30 s; the rest use Vercel's default. Gemini work stops at 50 s so the
  answer still fits.
- **Request size**: Vercel refuses bodies over 4.5 MB. Invoice uploads are at most 4 MB per request
  (the owner's browser splits bigger selections), a crate photo at most 4 MB, a server action 1 MB.
- **Crons**: `vercel.json` schedules each job twice in UTC because of summer time; the job itself
  runs at 21:30 and 04:30 Madrid time ([AUTOMATION.md §4](AUTOMATION.md#4-vercel-cron)). Crons run
  only on the production deployment.

## 4. Wire up and verify

13. **Register the owner bot's webhook** with the secret token (Telegram; for Twilio set the
    inbound URL as in AUTOMATION.md §3.2):

    ```bash
    curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
      -H 'content-type: application/json' \
      -d "{\"url\":\"https://<domain>/api/webhooks/bot\",
           \"secret_token\":\"$TELEGRAM_WEBHOOK_SECRET\",
           \"allowed_updates\":[\"callback_query\",\"message\"],
           \"drop_pending_updates\":true}"
    curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo"
    ```

14. **Health check**: `curl -s https://<domain>/api/health` answers
    `{"status":"ok","db":"up","commit":"<sha>"}`. Point an uptime monitor at it
    ([OPERATIONS.md §1](OPERATIONS.md#1-health-check)).
15. **Dry-run both crons** (they compute and return the message without sending it):

    ```bash
    curl -s -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/nightly-report?dry_run=1" | jq -r .text
    curl -s -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/morning-forecast?dry_run=1" | jq -r .text
    ```

16. **Load the catalogue.** Production starts with no products. The owner signs in at
    `https://<domain>/admin` with `OWNER_PIN`, scans the first facturas ("Escanear facturas"),
    assigns the crates to the shops and presses "Publicar en las 3 tiendas".
17. **Pair each tablet.** On Shop 1's tablet open `https://<domain>/pos/1` and enter `STAFF_PIN`
    (the tablet stays signed in for 30 days). Repeat with `/pos/2` and `/pos/3`.
    A new installation starts with **every till off**: the tablets do waste, stock and transfers but
    do not sell. To sell on a tablet, first confirm it with metrology (goods sold by weight) and the
    gestor (tickets), then switch that shop's till on in `https://<domain>/admin/ajustes`
    ("Funciones") and connect the scale from the till's settings. An installation that already had
    sales when `20261228200000_feature_switches.sql` was applied keeps its tills on.
18. **First sale and a test transfer.** Sell one item on each till that is switched on: its status must
    read "En línea y al día" and the owner dashboard must show the sale. Request one crate from
    another shop ("Otras tiendas" → "Pedir traspaso"): the owner gets the message with
    Aprobar / Rechazar; approve it and check both shops' stock.

## Updating a live shop

In this order. The new version needs the new tables; the one that is live goes on working while they
are added.

1. **Back up the database** when the update brings migrations (below).
2. **Apply the migrations before the new version goes live:** `supabase db push`. Vercel publishes every
   push to `main` by itself, so do this before merging there.
3. **Let the new version go live.** Check `/api/health` and one sale on each till.
4. **For the next update,** add the migrations you have just published to `PUBLISHED` in
   `tests/sql/upgrade.test.ts`. It proves that a shop with sales keeps every row and figure.

The release "Precios" adds seven migrations, `20261229000000` to `20261229000600`. No published one is
changed. They must be in the database before the new version goes live: the new screens call functions that
only they create. What happens to the data is tested on PostgreSQL in memory
(`tests/sql/upgrade.test.ts`), never yet on a Supabase project.

The release "Cerrar tienda" adds seven more, `20261230000000` to `20261230900000`, again without
changing a published one, and **`supabase db push` comes first** here too. It also adds a fifth call to
`vercel.json`: the night's message at 22:30 ([AUTOMATION.md](AUTOMATION.md#4-vercel-cron)). If n8n makes
the calls instead of Vercel, add the 22:30 call there by hand. The same limit holds: the migrations have
never run on a Supabase project.

Counting the drawer is off in a new installation and after this update. Before switching it on in
**Funciones** where staff count, ask the labour adviser.

## Rollback

- **App**: Vercel → Deployments → the last good deployment → **Promote to Production** (instant).
  Environment variables are not rolled back with it. **Never to a release from before "Abrir sin red"**
  (one without `src/app/sw.js/`): tablets could open an old copy of the till and money be noted twice.
  Switch it off instead ([OPERATIONS.md](OPERATIONS.md), section 3).
- **Database**: there is no automatic down-migration. Undo a schema change with a new migration.
  Keep migrations backward compatible (add first, deploy the code that uses it, remove later), so
  the previous deployment still works after a promote. For lost or corrupted data, restore a backup
  (below).

## Backups and retention

- **Plan and point-in-time recovery.** The Pro plan takes a daily backup and keeps it for 7 days.
  The PITR add-on restores to any second, which is the difference between losing at most a few
  minutes of sales and losing up to a day of them. The tills keep their unsent sales, not the ones
  already delivered, so a lost day cannot be rebuilt from the tablets. Decide with the owner;
  for a till ledger, PITR is recommended.
- **Weekly off-site copy**, kept outside Supabase (for example the owner's encrypted cloud drive),
  with the connection string from Project Settings → Database:

  ```bash
  supabase db dump --db-url "$DB_URL" -f roles.sql --role-only
  supabase db dump --db-url "$DB_URL" -f schema.sql
  supabase db dump --db-url "$DB_URL" -f data.sql --use-copy --data-only
  ```

  Storage files (scans, photos) are not in these dumps. Copy the `invoice-scans` bucket separately
  from the Supabase dashboard or with the Supabase CLI's storage commands.
- **Restore drill, every three months.** Create a scratch Supabase project, load the three files
  with `psql` (see Supabase's "Backup and restore using the CLI" guide), point a local
  `npm run dev` at it and open `/admin`. Write down how long it took. Delete the scratch project.
- **Retention per bucket.** Nothing is deleted automatically yet.

  | Bucket | Holds | Proposed rule (confirm with the accountant) |
  | --- | --- | --- |
  | `invoice-scans` | the supplier facturas as scanned | Keep as long as accounting documents must be kept (in Spain usually 6 years for the books and 4 years for tax). |
  | `unloading-photos` | crate photos taken at unloading | Operational only: e.g. 90 days. |
  | `product-images` | the 4:3 photo on each till button | Keep while the product exists. |

  The sales, ledger and invoice tables are accounting records: never delete them. Fix a mistake
  with a compensating movement ([DATABASE.md §2](DATABASE.md#2-inventory-ledger)).
