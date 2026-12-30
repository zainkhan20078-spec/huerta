# Huerta — Database

Supabase Postgres (PG 15+). This is the single document for the schema; `ARCHITECTURE.md` §3 points here.
Spec: `docs/SPEC.md` §S1, §S7.

| File | Purpose |
|---|---|
| `supabase/migrations/20261216000000_init.sql` | The whole schema. Re-runnable (every statement is guarded). |
| `supabase/migrations/20261227000000_cost_surcharge_price_check.sql` | Tax-inclusive cost and list price on every sale line, `daily_price_mismatches` (§1, §3). Re-runnable. |
| `supabase/migrations/20261216000100_calendar.sql` | **Production data**: holiday / fiesta calendar 2026-12 … 2027-12 (§6). Re-runnable. |
| `supabase/migrations/20261228100000_day_close.sql` | `day_close` for `/admin/cierre` and `daily_costed_sales`, the base of margin % (§3). Read-only, re-runnable. |
| `supabase/migrations/20261228100100_stock_history.sql` | `stock_history` for `/admin/compra` (§3). Read-only, re-runnable. |
| `supabase/migrations/20261228100190_count_movements.sql` | The `count` movement type. Alone: a new enum value cannot be used in the transaction that adds it. Re-runnable. |
| `supabase/migrations/20261228100200_closing_days_and_current_stock.sql` | Weekly closing days (`shops.closed_weekdays`, 0 = Sunday; NULL = not set; `closed_weekdays_since`), days marked as not opened, stock restarts and `stock_currency` (§3). Replaces no earlier function or view. Re-runnable. |
| `supabase/migrations/20261228200000_feature_switches.sql` | The owner's feature switches (§1, §3, §5). Re-runnable, and independent of every later file. |
| `supabase/migrations/20261228210000_calendar_2027_official.sql` | **Production data**: the one 2027 closure that the official lists added, Monday 16 August (§6). Re-runnable. |
| `supabase/migrations/20261228220000_till_fixes.sql` | Limits of a crate's weight, a transfer never takes a shop with a till below zero, `create_manual_item_once` (§3). Triggers and one function. Re-runnable. |
| `supabase/migrations/20261229000000_enum_values.sql` | The category `Envasados`, alone: a new enum value cannot be used in the transaction that adds it. |
| `supabase/migrations/20261229000100_ledger_counts.sql` | The ledger learns units, when something happened, and shelf counts that stand; kept stock; locking (§2). |
| `supabase/migrations/20261229000200_units_tax_prices.sql` | Goods sold by unit, IVA per product and line, offers, price history; `record_sale`, waste and transfers for all of it (§1, §3). |
| `supabase/migrations/20261229000300_shop_days.sql` | What is known about each shop's day, the one source of what was sold, and whether stock is current (§2.1); the tables for closings, tablet entries and scale totals. |
| `supabase/migrations/20261229000400_invoice_units.sql` | Invoices, the manual form and publishing with IVA and cases; leftover crates; a price changed without an invoice (§3). |
| `supabase/migrations/20261229000500_till_events.sql` | `submit_till_event`: the one door for what a tablet queues (§3). |
| `supabase/migrations/20261229000600_waste_entries.sql` | Waste as such an entry (`private.apply_waste`). |
| `supabase/migrations/20261230000000_stock_rule.sql` | The stock rule, second version (§2): days off with a history, restarts, closing counts, shops on a scale. |
| `supabase/migrations/20261230200000_shelf_counts.sql` | Shelf counts as entries of a tablet's queue; what the owner sees of them and takes back. |
| `supabase/migrations/20261230300000_scale_totals.sql` | The totals of a shop's scales as such an entry. |
| `supabase/migrations/20261230400000_cash.sql` | Counting the drawer, money in and out. |
| `supabase/migrations/20261230700000_closing.sql` | "Cerrar tienda": when a shop closed and what its evening holds, for the tablet and for the owner. |
| `supabase/migrations/20261230800000_weighed_reports.sql` | The reports for kilos leave goods by unit out; waste is of the day it happened. |
| `supabase/migrations/20261230900000_day_close_counts.sql` | `day_close` with counts, units and what each shop's scales took. |
| `supabase/migrations/20261231000000_scale_prices.sql` | The prices a shop still has to key into its own scales: `scale_prices_set`, `private.scale_prices`, `scale_price_status`; `closing.prices` in the poll. |
| `supabase/migrations/20261231100000_buying.sql` | The owner's written order with its budget, the usual order by hand, `buying_inputs`; `stock_history` by when it happened. |
| `supabase/migrations/20261231200000_silent_tablet_answers.sql` | What is said about a tablet that does not answer: a wrong "No" can be put right, and the owner's word goes before the shop's. |
| `supabase/migrations/20261231300000_count_corrections.sql` | A count put right the same evening is judged without that evening's first answer. |
| `supabase/migrations/20270102000000_packaged_goods.sql` | Goods by unit are "Envasados" and nothing else is; offer and minimum with an invoice, by hand and at publishing; the price and offer in force when something was sold; `set_min_units`, `set_draft_sold_by`; whether packaged goods are used (`private.packaged_goods_on`). |
| `supabase/migrations/20270102100000_scale_products.sql` | The products of a shop's own scale: checked against its takings, booked, put right; `old_prices` in the day close. |
| `supabase/migrations/20270102200000_units_per_day.sql` | `buying_inputs` with units sold per day and each product's minimum; `product_day_sales` with what the tickets have of each product. |
| `supabase/migrations/20270102300000_poll_time.sql` | The tills' poll in a third less time, with the same answers (`tests/sql/poll-time.test.ts`); `private.shop_days` without the planner's two million imagined rows, and `jit = off` for this database: a server with JIT compiled that query at every poll, count and ticket. |
| `supabase/migrations/20270104000000_drawer_history.sql` | What a drawer once came to stays, for the owner alone: `cash_verdicts`, `cash_days().history`, `note_cash_preview`. |
| `supabase/migrations/20270104100000_till_names.sql` | A tablet's name is the server's: `till_names`, `claim_till_name`. |
| `supabase/migrations/20270105000000_between_features.sql` | Where two features met: a day whose scale lines were all typed in is whole whatever its till was, crates counted before a restart are stock once priced, `typed_against_tickets`. |
| `supabase/seed.sql` | **Demo data only** (fictional suppliers, catalogue, facturas, a week of tickets in two shops and of scale totals in the third, a transfer, baselines). Never run in production. |
| `supabase/config.toml` | Supabase CLI config (`supabase start` / `supabase db reset`). |
| `src/lib/supabase/database.types.ts` | Generated TypeScript mirror — the contract the app compiles against. |
| `scripts/gen-db-types.mjs` | Offline type generator (PGlite + pg_catalog). |
| `tests/sql/*.test.ts` | Vitest + PGlite suites for every table, trigger, view and function. |
| `tests/pg/*.test.ts` | Several connections at once, on a real PostgreSQL 15 (§8), and `plans.test.ts`: no query behind a key costs 100 000 or more in a new database. |

## 1. Entities

```
suppliers ─┬─< invoices ─< invoice_lines >── products ──< purchase_baselines
           └──────────────────┘   │              │
                                  │              ├──< sale_items >── sales >── shops (1, 2, 3)
                     unloading_events >── shops  │
                                  │              ├──< stock_transfers (from_shop → to_shop)
                                  ▼              │
                          inventory_ledger >─────┘  (+ shop_id)
calendar_events · webhook_events · cron_runs · auth_pin_attempts   (stand-alone)
```

- **products** is readable by POS devices, so it holds **no cost**. Costs live in `invoice_lines.cost_per_kg`
  and are copied into `sale_items.cost_per_kg_snapshot` at sale time.
- **invoice_lines** are `draft` until the owner publishes prices. `crates_unloaded` is maintained by triggers.
- **stock_transfers**: `from_shop_id` *gives*, `to_shop_id` (the requesting shop) *receives*.
- **calendar_events** targets products by id (`affected_product_ids`) or by name pattern
  (`affected_product_patterns`, case-insensitive `LIKE`, e.g. `'uva%blanca%'`). **Read it through
  `v_calendar_events`** (§4), which resolves the patterns into `affected_product_ids`.
- Internal helpers and trigger functions live in schema **`private`** (not exposed by the API, no grants).

### Enums
```sql
create type public.product_category as enum ('Fruta','Verdura','Hortaliza','Frutos Secos','Otros','Envasados');
create type public.invoice_status   as enum ('draft','published');
create type public.movement_type    as enum ('unloading','sale','transfer_in','transfer_out','spoilage','count');
create type public.transfer_status  as enum ('pending','approved','rejected');
create type public.payment_method   as enum ('cash','card','bizum');
```

### Tables (all in `public`, all with RLS enabled)

**shops** — `id smallint PK check (id > 0)`, `name text not null`, `address text not null default ''`, `is_active boolean not null default true`, `closed_weekdays smallint[] null` (days off, 0 = Sunday; null: not set), `closed_weekdays_since date null` (first day they were known), `created_at timestamptz not null default now()`. Days a shop was marked as not opened are in **shop_closed_days**, stock restarts in **shop_stock_restarts** (both `(shop_id, day)`). The migration inserts `(1,'Shop 1',…),(2,'Shop 2',…),(3,'Shop 3',…)` `on conflict do nothing` (address placeholder `'Zaragoza'`).

Later: `closed_weekdays smallint[] null` (weekly days off, 0 = Sunday; null = the owner has not said, so every day may be an opening day) and `closed_weekdays_since date null` (from then on an empty opening day is a missing day; before it, nobody knows).

**shop_weekly_closings** — PK `(shop_id, from_day)`, `weekdays`: what `closed_weekdays` was before each change. A change holds from the day after it was made. For a day the newest row up to it holds; before the first, the first. Written by a trigger on `shops`; read by `private.weekly_closing_on()` and `closesWeekly()` (`src/lib/closing-days.ts`).

**suppliers** — `id uuid PK default gen_random_uuid()`, `name text not null` (unique index on `lower(btrim(name))`), `tax_id text null` (unique index on `upper(btrim(tax_id))` where not null — Spanish CIF/NIF), `created_at`.

**products** — `id uuid PK`, `name text not null` (unique index `lower(btrim(name))`), `category_bracket product_category not null default 'Otros'`, `image_url text null`, `default_crate_weight_grams int not null default 10000 check (> 0)`, `current_retail_price_per_kg numeric(10,2) not null default 0 check (>= 0)`, `is_promo boolean not null default false`, `is_active boolean not null default false` (AI-created products stay inactive until first publish), `created_at`, `updated_at` (trigger). **No cost column** (products is readable by POS devices; costs are confidential).
Later: `sold_by text not null default 'weight'` (`weight` | `unit`; fixed once the product was published, sold or stocked: `PRODUCT_UNIT_FIXED`; and while a draft of it waits for its price: `PRODUCT_UNIT_IN_DRAFT`), `iva_percent smallint not null default 4` (4, 10, 21), and for goods sold by unit `units_per_case`, `min_units` (at or below it a shop needs more; null = not set), `unit_price numeric(10,2)` (null = none yet), `offer_units` + `offer_price` (both or neither; never dearer than that many single units). Sold by unit = category `Envasados`, both ways (`products_unit_category_check`): a till page that knows no units leaves that category out. A unit product keeps `current_retail_price_per_kg = 0`; a weighed one has none of the unit fields.

**product_prices** — every price that was in force: `product_id → products on delete cascade`, `valid_from`, `price_per_kg` or `unit_price` (one), `offer_units`, `offer_price`, `source` (`publish`, `direct`, `offer`, `start`). Written by a trigger on `products`, whoever changes the price: the row before is the old price.

**invoices** (`facturas`) — `id uuid PK`, `supplier_id uuid null → suppliers` (null for manual entries), `invoice_number text null`, `invoice_date date not null default (now() at time zone 'Europe/Madrid')::date`, `source text not null default 'ai' check (source in ('ai','manual'))`, `source_image_paths text[] not null default '{}'`, `status invoice_status not null default 'draft'`, `created_at`, `updated_at`. Unique index `(supplier_id, lower(invoice_number))` where both not null (re-scanning the same factura is detected).

**invoice_lines** — `id uuid PK`, `invoice_id uuid not null → invoices on delete cascade`, `supplier_id uuid null → suppliers`, `product_id uuid not null → products`, `raw_product_name text not null default ''`, `brand_name text null` (printed on crates), `crates_bought int not null check (> 0)`, `crates_unloaded int not null default 0` with `check (crates_unloaded between 0 and crates_bought)`, `total_weight_grams bigint not null check (> 0)`, `weight_per_crate_grams bigint generated always as (total_weight_grams / crates_bought) stored`, `cost_per_kg numeric(10,4) not null check (>= 0)`, `markup_percent numeric(5,2) not null default 35.00 check (> -100)`, `final_retail_price_per_kg numeric(10,2) not null check (>= 0)`, `is_promo boolean not null default false`, `proposed_image_url text null` (cropped crate photo → becomes `products.image_url` on publish; written directly by `confirmUnloading`, a bookkeeping column), `needs_review boolean not null default false`, `status invoice_status not null default 'draft'`, `created_at`, `updated_at`, `published_at timestamptz null`, `check ((status = 'published') = (published_at is not null))`.

Later: `sold_by`, `iva_percent` (the line's own rate; null on a draft = nobody has said, and then it is not published), `iva_printed` (what the paper says, whatever it is), `crates_left` (generated: bought and left nowhere), and for goods by the case `units_per_case`, `line_amount`, `cost_per_unit numeric(10,4)`, `final_unit_price`, and `offer_said` with `offer_units` + `offer_price`: what the owner said of the offer with these goods, waiting for their price to be published (false: nothing, and the product keeps its own). A line is all weight or all units (the weight columns are nullable for that); a draft may lack the case size, a published line may not. `leftover_closed_at` + `leftover_closed_reason` (`not_arrived`, `entry_error`, `cleared`): crates the owner took off the list of those still to unload.

**unloading_events** (`descargas`) — `id uuid PK`, `invoice_line_id uuid not null → invoice_lines on delete restrict`, `shop_id smallint not null → shops`, `ai_detected_crates int null check (>= 0)`, `confirmed_crates int not null check (> 0)`, `photo_url text null`, `created_at timestamptz not null default now()`, `posted_to_ledger_at timestamptz null`.
Triggers: AFTER INSERT → `invoice_lines.crates_unloaded += confirmed_crates` (the line's CHECK rejects over-unloading). AFTER DELETE → decrement. BEFORE UPDATE → only `posted_to_ledger_at` (null → not null) and `photo_url` may change, else raise. BEFORE DELETE → raise if posted.

**inventory_ledger** — append-only (§2). `id bigint generated always as identity PK`, `shop_id smallint not null → shops`, `product_id uuid not null → products`, `grams_delta bigint` or `units_delta integer` (exactly one, `<> 0`), `movement_type movement_type not null`, `reference_id uuid null`, `note text null`, `created_at timestamptz not null default now()` (posted), `happened_at timestamptz` (when it happened; null = when it was posted or, for a sale, the time of its ticket: rows older than `20261229000100`, and those loaded with the triggers off), `corrects_id bigint null → inventory_ledger` (the row it takes back or, for a `count` row, the late row it balances).

**stock_counts** — what was on the shelf: `id uuid PK`, `seq` (order of arrival), `event_id`, `shop_id`, `product_id`, `counted_at`, `closing_day date null` (the closing it belongs to; null = at any other time), `grams` or `units` (one, ≥ 0: 0 is an answer), `quarters`, `doubtful`, `voided_at`. Never changed, only undone.

**stock_levels** — stock per shop × product, the sum of its ledger rows: `grams` or `units`, `first_at` and `first_in_at` (first row and first arrival, when posted), `last_in_at` (last arrival, when it happened). Written only by the ledger's trigger. `private.stock_levels_check()` returns the rows that differ from the ledger: always none. `private.rebuild_stock_levels(shops?)` works them out again, for whoever loads ledger rows with the triggers off (the public demo) and for a repair.

**sales** — `id uuid PK default gen_random_uuid()` (the POS sends a client UUID = idempotency key), `shop_id smallint not null → shops`, `total_amount numeric(10,2) not null check (>= 0)`, `payment_method payment_method not null`, `device_id text null`, `created_at timestamptz not null default now()` (= time of sale; may be the device time for offline-queued sales), `received_at timestamptz not null default now()` (server time).

**sale_items** — `id uuid PK`, `sale_id uuid not null → sales on delete restrict`, `product_id uuid not null → products`, `grams_sold bigint not null check (> 0)`, `price_per_kg_snapshot numeric(10,2) not null check (>= 0)`, `cost_per_kg_snapshot numeric(10,4) null` (latest published cost at sale time **with IVA + recargo**, see below; null if never costed), `list_price_per_kg numeric(10,2) null` (see below), `line_total numeric(10,2) not null check (>= 0)`, `created_at timestamptz not null default now()` (copy of the sale's created_at). A unit line has `units_sold`, `unit_price_snapshot`, `offer_units` + `offer_price` (as charged), `cost_per_unit_snapshot` and `list_line_total` (what it would have cost at the price and offer in force when it was sold, without the offer if "Ofertas" was off then; null = no price yet) instead of the per-kilo columns.

**stock_transfers** — `id uuid PK`, `from_shop_id smallint not null → shops` (**gives** stock), `to_shop_id smallint not null → shops` (**receives**, i.e. the requesting shop), `check (from_shop_id <> to_shop_id)`, `product_id uuid not null → products`, `crates_requested int not null check (> 0)`, `grams_amount bigint` or `units_amount integer` (one, > 0), `status transfer_status not null default 'pending'`, `requested_at timestamptz not null default now()`, `resolved_at timestamptz null`, `requested_by text null`, `resolution_note text null`, `notified_at timestamptz null`, `notification_channel text null`, `notification_message_ref text null` (e.g. `"<chat_id>:<message_id>"` to edit the Telegram message later), `check ((status = 'pending') = (resolved_at is null))`. The three `notif*` columns are bookkeeping written directly by `src/lib/notifications/transfer.ts`.

**calendar_events** — `id uuid PK`, `event_date date not null`, `event_name text not null`, `demand_multiplier numeric(4,2) not null default 1.00 check (> 0)`, `affected_categories text[] not null default '{}'` (check: subset of the product_category labels), `affected_product_ids uuid[] not null default '{}'`, `affected_product_patterns text[] not null default '{}'` (case-insensitive `LIKE` patterns on `products.name`; no null/empty elements), `shops_closed boolean not null default false`, `created_at`, unique `(event_date, event_name)`. Read it through `v_calendar_events` (§4).

**purchase_baselines** — the owner's usual order: `product_id uuid → products on delete cascade`, `weekday smallint check (between 0 and 6)` (0 = Sunday), `baseline_crates int not null check (>= 0)`, `updated_at`, PK `(product_id, weekday)`.

**purchase_orders** — the owner's order of a `market_day` (PK): `budget`, `budget_set` (he has said something of it; true with `budget` null = none, on purpose), `budget_at`, `updated_at`.

**purchase_order_lines** — PK `(market_day, product_id)`: `crates` (null: he took the line out, and the row stays with its time so that an older figure cannot bring it back), `calculated_crates` (what the app showed then), `written_at`. What was written last stands, whatever arrives last.

**scale_prices_set** — prices somebody said are in the scales of a shop, as the tablet showed them: PK `(event_id, product_id)`, `shop_id`, `set_at` (when it was said), `price_per_kg` or `unit_price`, `offer_units` + `offer_price`. The newest `set_at` of a product in a shop is its last confirmation.

**scale_list_start** — one row: when that list came to this installation. A price never confirmed in a shop is news there if it was published since the opening day before that moment, or before its till went off, whichever is later (`private.scale_list_times`); the start never moves with today. A till that was on and sold nothing ends nothing, and what was on the list when a till went on is there again once it is off.

**webhook_events** — `source text`, `event_id text`, `received_at timestamptz default now()`, PK `(source, event_id)` (bot webhook de-duplication).

**cron_runs** — `job_name text`, `run_date date`, `status text not null default 'running'`, `started_at timestamptz default now()`, `finished_at timestamptz null`, `details jsonb null`, PK `(job_name, run_date)`.

**auth_pin_attempts** — `id bigint identity PK`, `client_key text not null`, `succeeded boolean not null`, `created_at timestamptz default now()`, index `(client_key, created_at)`, index `(created_at)`.

**feature_settings** — the owner's overrides of the feature registry (`src/lib/features/registry.ts`): `key text not null` (check: snake_case), `shop_id smallint null → shops` (null = every shop), `enabled boolean not null`, `updated_at`, `updated_by text not null`. Unique `(key, shop_id)` **nulls not distinct**. No row = the default. A key the app does not know is stored and ignored.

**feature_setting_changes** — who switched what and when; nothing updates or deletes it. `id bigint identity PK` (the highest id is the settings revision), `key`, `shop_id`, `old_enabled` / `new_enabled` (null = the default), `changed_by text not null`, `changed_from text null` (short id of the device), `changed_at`.

**till_events** — everything a tablet's queue delivered, once each: `event_id uuid PK`, `kind`, `shop_id`, `day` (the business day it is about), `occurred_at` (when it was done), `received_at`, `actor` (`staff` | `owner`: the PIN used, never a person), `device_id`, `unsent_sales`, `clock_offset` (how far the tablet's clock was off, already added to `occurred_at`), `payload`, `result` (the first answer, repeated on a retry), `late` (generated: more than 7 days on its way), `doubtful` (stored although it looks odd: staff are never held back over waste or a count, the owner sees it).

**shop_closings** — PK `(shop_id, day)`: `count_list uuid[]` (fixed by the first count of the closing), `finished_at` (when the shop closed: the latest time of that evening), `finish_received_at` (when that arrived).

**cash_counts** — every version of a drawer's count: the money counted last stands, and of that count the version made last. `day` (the drawer's runs from 06:00 to 06:00; sales reports keep midnight), `counted_at` (when the money was counted: later sales are not in it), `made_at` (when this version was made), `opening_filled` and `bizum_by_tickets` (answers that are no number: what the evening before left, and what the tickets say, worked out at every look; the figure is then null), `card_at`, `bizum_at`, `counting_from` (when those were typed and the first pile was counted: a payment in between gives no verdict), `others_used` + `others_at` (the shop's word whether a tablet that did not answer had been used after its last word, and when that was said), `owner_used` + `owner_at` (the owner's word about the same, said of this very count), `received_at`, `opening_float`, `card_total`, `bizum_total`, `typed_takings`, `float_left` (null = "No lo sé", never 0), `counted`, `unsent_sales`, `shown` (the sum as the person saw it), `voided_at` (the owner took it back). **cash_movements** — money in or out: `direction`, `reason`, `amount`, `occurred_at`, `cancels` (the one it takes back; both stay). **till_devices** — the last word of each tablet of a shop: up to when it has sent everything (`seen_at`) and the days of which it still has a sale, a payment, a total or a count (`waiting`). A drawer has no verdict while one of them waits, or while another tablet that sold or noted something there in the seven days before has said nothing since the count and nobody has said that it was not used after that (`private.tablet_answers`). `answered_at`, `used_at`: when the shop said last that it was not, or was; after a "No" it is not asked about again unless something of it arrives. `owner_used` + `owner_at`: the owner's word, which goes before the shop's on every evening, whatever the shop says and whenever that arrives; only he changes it, or the tablet itself (its next word ends it, and a sale or an entry of it ends a "No"). `retired_at`: the owner said that it is not used any more. One session can name five new ones a day; those that never worked go after a week. The name comes from the tablet's signed cookie, never from the request.

**cash_verdicts** — what a drawer came to from its first "Faltan" or "Sobran" on, one row for every change: `status`, `difference`, `missing`, `at`, what changed it (`cause`, `detail`, `by_owner`), the `figures` it was worked out from (while the result is not known a changed figure is a row too, so that the cause is the right one), `preview` = shown to the shop before it saved. Never changed or deleted, no role can read it: only `cash_days()` tells it, to the owner. Constraint triggers on `sales`, `till_events`, `cash_counts`, `till_devices`, `scale_bookings` and `shop_closed_days` work the drawers out again at the end of the transaction, and only those that can have changed; a fault in them is a warning in the log and never stops the entry. A later migration that writes to one of those tables and alters it in the same file needs `set constraints all immediate` in between.

**till_names** — the name a browser had before names were the server's, by the id in its cookie. One each.

**scale_bookings** — the sales of a shop that charges on its own scales, one per closing: `day_from` … `day_to` (one total may cover up to 7 days), `has_products` (every scale that was used has its products, and at most a tenth of its money has none, rows on a code nobody knows included; only for a single day), `answers`, `made_at`, `replaced_at` + `replaced_by` (a correction is a new booking; the old one stays), `voided_at` (the owner took it back; `replaced_at` is then the same moment). One active booking per shop and last day. **scale_reports** — one per scale: `unused`, or `printed_total` with `was_reset`; `deducts_day` when the total still held that day (always the last one before it in which this scale was used: adding, correcting or taking back an evening moves it); the printed totals (`printed_amount` is there exactly if the report has products, and then it holds one day: no `deducts_day`). A blank fits neither. **scale_report_rows** — the products of a report, with the list price when the shop shut and the cost of that day (`list_line_total` for units: the right amount nearest to the one charged, since a day's row does not say how many tickets had the offer); `product_id` null = the scale sold it and Huerta does not know what it is (money of the day, no product and no stock). **scale_codes** — a scale's code → product, per shop: what the latest standing evening that has the code says; putting an older one right does not change it.

**True cost and list price.** `invoice_lines.cost_per_kg` (or `cost_per_unit`) is the supplier price **as printed (ex
tax)**. The shops are under recargo de equivalencia, so goods cost them IVA and recargo on top: 4 + 0,5 %, 10 + 1,4 %
or 21 + 5,2 %. `record_sale` stores `private.true_cost(cost, iva_percent)` (4 decimals) of the latest published line,
with that line's own rate, which makes every gross-margin report net of both taxes. The `BEFORE INSERT` trigger
`sale_items_snapshot` copies the price in force (0 → null) into `list_price_per_kg`, or works out `list_line_total`. In
force when the line reaches the server, except that a price the owner changed directly since the sale was made
(`set_product_price`) does not count against it. Goods by unit are held against the price and offer in force when they were
sold, whoever changed them since (`private.unit_price_then`).
`record_sale` accepts any till price (an offline till may sell at an older one); a difference is only reported. The
rates are `private.tax_per_mille()` in SQL and `TAX_PER_MILLE` in `src/lib/money.ts`; `tests/sql/money-parity.test.ts`
compares them. Changing a product's rate changes no sale already recorded.

- **Historic rows** (before `20261227000000`) are not rewritten: their cost snapshot is ex tax, so their margins
  are overstated, and their `list_price_per_kg` is null, so they are never flagged.
- `list_price_per_kg` is the price when the line reached the server. A sale made offline before a price change
  and synced after it is listed as a mismatch.
- An idempotent replay inserts nothing, so the first figures stay.

### Indexes

Every foreign key column and every timestamp used in range filters is indexed: `sales(shop_id, created_at)`, `sales(created_at)`, `sale_items(sale_id)`, `sale_items(product_id, created_at)`, `inventory_ledger(shop_id, product_id) include (grams_delta)`, `inventory_ledger(product_id)`, `inventory_ledger(created_at)`, `inventory_ledger(reference_id)`, `invoice_lines(invoice_id)`, `invoice_lines(product_id, published_at desc) where status = 'published'`, `invoice_lines(status, created_at)`, `invoice_lines(supplier_id)`, `invoices(supplier_id)`, `invoices(invoice_date)`, `unloading_events(invoice_line_id)`, `unloading_events(shop_id, created_at)`, `stock_transfers(status, requested_at)`, `stock_transfers(from_shop_id)`, `stock_transfers(to_shop_id)`, `stock_transfers(product_id)`, `calendar_events(event_date)`. `tests/sql/security.test.ts` fails when a foreign key has no index.

## 2. Inventory ledger

Stock of (shop, product) = `sum(inventory_ledger.grams_delta)`, or `units_delta` for goods sold by unit. Both are integers
and are never added up. The sum is kept in `stock_levels`.

| movement_type | sign | reference_id | written by |
|---|---|---|---|
| `unloading` | + | `unloading_events.id` | `publish_invoice_lines`, `record_unloading_event` (published line) |
| `sale` | − | `sale_items.id` | `record_sale` |
| `sale` | − | `scale_report_rows.id` | a product of a scale (note `Balanza`), dated 06:00 of its day |
| `transfer_out` / `transfer_in` | − / + | `stock_transfers.id` | `approve_stock_transfer` |
| `spoilage` | − | client-generated event id | `record_spoilage` (merma) |
| `count` | + or − | — | `restart_shop_stock` ("Empezar de cero", note `reinicio`) |
| `count` | + or − | `stock_counts.id` | the difference a shelf count found, and the rows that keep it true (below) |

A row with `corrects_id` takes another one back: same type, reference and time, opposite sign (`void_spoilage`, a replaced
scale booking).

Invariants (enforced in the database, covered by tests):
- **Append-only**: row triggers reject UPDATE/DELETE, a statement trigger rejects TRUNCATE
  (`LEDGER_APPEND_ONLY`); UPDATE/DELETE/TRUNCATE are also revoked from every API role. Fix mistakes with
  a compensating row.
- **Sign check** per movement type; exactly one of grams and units, never 0.
- **Taken back at most once, balanced at most once** (partial unique indexes on `corrects_id`).
- **Posted at most once**: partial unique indexes on `reference_id` for `unloading`, `sale` and `spoilage`,
  and on `(reference_id, movement_type)` for transfers.
- **Sales never block** on negative stock (an offline ticket must always be recorded).

### What was counted stands

For every count that was not undone, the rows of its shop and product up to `counted_at` add up to exactly what was
counted, whatever reaches the server later. The statement trigger `inventory_ledger_posted` sees to it for every
writer, present and future: a row that *happened* at or before a count and is posted after it gets a `count` row with the
opposite amount, at the time of the first count that followed. So an offline sale, a late waste entry, crates priced after
the count and a correction of something older all leave the counted stock alone and stay visible.

A stock restart ("Empezar de cero") counts everything as nothing: it takes back in the same way a sale or waste from before it
that arrives late, what a count from before it writes later, and corrections of entries from before it. A delivery whose price
is published after a restart is new stock.

A new writer therefore only has to insert its row with the right `happened_at`. Sales or waste known only by their day
are dated `private.start_of_business(day)` (06:00), so that every count of that day comes after them.

### Is this stock current

The sum is only the stock if every opening day since the last count (or the first delivery, or a restart) has sales per
product. `private.stock_basis(at)` answers it once for everybody: `current`, `count` (show the last count and its date) or
`none` (show nothing). The tills' rows carry it as `basis`, absent when current; `src/lib/stock.ts` turns it into words.
`stock_currency(day)` gives the same answer for the start and the end of a day (`unknown`), beside the facts from which
`src/lib/stock-currency.ts` works it out for the day close and the buying advice; `tests/sql/as-released.test.ts` checks
that the two never differ.

- Till off: from 06:00 of an opening day the scale is selling, so the day counts as missing until its products are typed. A
  closing count holds until the next morning only if the shop closed within two hours of it; else it is a count of its day.
- What was never recorded in a shop: none with the till on, not known (`none`) with it off.
- On the day of a restart the stock is lost while the till is off: goods go on leaving without a record.
- Till on: today never counts against the shop. An earlier empty day does, once the opening days are set.
- Till switched on or off during the day and off for more than an hour (`private.till_part_days`): the day counts as missing.

### Locking

Every writer of the ledger holds its shops' locks until it commits, so a count and a late sale cannot miss each other.

1. **The table, then the shops in id order:** `private.lock_shop_stock(array[…])` does both. The table first, because the
   tills' `inventory_snapshot()` queues for the whole table: the other way round, a count, a sale and a poll deadlock.
2. **A writer that touches several shops calls it before its first row** (`publish_invoice_lines`,
   `approve_stock_transfer`). The trigger locks too, but only the shops of the statement at hand.
   `publish_invoice_lines` first locks its lines and then their products, each in id order: nobody changes a price or how a
   product is sold between its check and its write. `set_draft_sold_by` does the same with a product's drafts, and
   `apply_scale_sales` with products locks them `FOR SHARE` before its shop: kilos being booked wait for whoever makes them
   units, or the other way round.
3. **READ COMMITTED only.** What follows the lock reads what others committed before giving it up; under another isolation
   level it would read an older picture. `lock_shop_stock` refuses to run then.

Four writers touch no stock and take none of these locks: `set_min_units` locks its product; `save_purchase_order` locks the day's row of `purchase_orders`, so two
devices write one after the other; `prices_set` only adds rows and never waits for a publication; an answer about a silent
tablet locks its count, then the shop's `till_devices` in the order of their names. Whatever changes a counted drawer takes one more lock, an advisory one
of the shop, at the very end of its transaction, and asks for no other after it: of two changes at once the second sees the first (`private.note_drawers`).

### Unloading → publish (exact apportioning)

Crates are unloaded shop by shop (`record_unloading_event`), before or after the owner publishes prices.
Events are posted to the ledger when their line is published, in `(created_at, id)` order. With `c` the
cumulative crates posted for the line:

```
grams(event) = floor(c_after × total_weight_grams / crates_bought) − floor(c_before × total_weight_grams / crates_bought)
```

so a fully unloaded line posts **exactly** `total_weight_grams` (e.g. 7 crates / 50 003 g split 3/2/2 →
21 429 + 14 287 + 14 287). Events recorded on an already published line post immediately. A 0 g result
(only possible with < 1 g per crate, which the RPCs reject) inserts no row but still marks the event posted.
Posted events can never be deleted or edited; published lines have frozen product, quantities, cost and status.

## 3. Functions (RPC)

All are `SECURITY DEFINER`, `set search_path = ''`, executable **only by `service_role`**. The Next.js server
authorises the caller first, validates with Zod, then calls them. Every jsonb result must be Zod-parsed.

| Function | Returns | Notes / error codes |
|---|---|---|
| `record_sale(p_shop_id, p_payment_method, p_items, p_sale_id?, p_sold_at?, p_device_id?)` | `{sale_id, total_amount, duplicate}` | `p_items`: `{product_id, grams_sold, price_per_kg}` as always, or `{product_id, units_sold, unit_price, offer_units?, offer_price?}`: groups of N at the offer saved with the ticket, the rest at the unit price. Idempotent on `p_sale_id` (checked before age/payload; concurrent replays resolved with `on conflict`). `created_at = least(p_sold_at, now())`. Server recomputes `line_total = round(g × €/kg / 1000, 2)`. Errors: `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`, `SALE_ID_CONFLICT`, `SALE_TOO_OLD` (> 30 days), `UNKNOWN_PRODUCT`. Inactive shops still accept sales. |
| `approve_stock_transfer(transfer_id)` | transfer result¹ | Row lock, then both shops' locks; paired ledger rows, whole cases for goods by unit. Already approved → `already_resolved:true`, no rows. `TRANSFER_NOT_FOUND`, `TRANSFER_ALREADY_REJECTED`. |
| `reject_stock_transfer(transfer_id, p_reason?)` | transfer result¹ | Already rejected → `already_resolved:true`. `TRANSFER_NOT_FOUND`, `TRANSFER_ALREADY_APPROVED`. |
| `request_stock_transfer(p_from_shop_id, p_to_shop_id, p_product_id, p_crates_requested, p_requested_by?)` | `{transfer, duplicate}` | grams = crates × crate weight. Identical pending request < 2 min → `duplicate:true` (advisory lock makes it exact under concurrency). `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`, `UNKNOWN_PRODUCT`. |
| `ingest_parsed_invoice(p_payload)` | `{invoice_id, duplicate, lines[]}` | Supplier by tax id (normalised `B12345678`) else name (a missing tax id is filled in, except on the shared placeholder `Proveedor sin identificar` (`UNKNOWN_SUPPLIER_NAME`, any case or padding), which never gets one); same (supplier, number) → `duplicate:true`, nothing written. Products by case/space-insensitive name; new ones are **inactive** with `default_crate_weight_grams = round(total/crates)`. Lines keep payload order. A line without `total_weight_grams` is sold by unit: `line_amount`, `units_per_case?`; a new product is then `Envasados` whatever the payload says, and a new weighed one that says so goes to `Otros`, flagged. `iva_percent?`: the printed rate if it is 4, 10 or 21; `null` = asked and not printed, and then a product never published that is not fruit, vegetables or greens has no rate until the owner says one; left out = the product keeps its own. `iva_printed?`: whatever the paper says. `needs_review` is also set when the case size is unknown or not the usual one, or when the line contradicts how the product is sold (the product wins). `INVALID_PAYLOAD`. |
| `record_unloading_event(p_invoice_line_id, p_shop_id, p_confirmed_crates, p_ai_detected_crates?, p_photo_url?)` | `{unloading_event_id, invoice_line_id, shop_id, crates_bought, crates_unloaded, remaining_unallocated_crates, posted_to_ledger}` | Line lock. `CRATES_EXCEED_REMAINING`, `INVOICE_LINE_NOT_FOUND`, `SHOP_NOT_FOUND`, `INVALID_PAYLOAD`. |
| `delete_unloading_event(p_event_id)` | `{deleted, invoice_line_id, crates_unloaded}` | `UNLOADING_EVENT_NOT_FOUND`, `UNLOADING_ALREADY_POSTED`. |
| `publish_invoice_lines(p_items)` | `{published[{invoice_line_id, product_id, ledger_rows, grams_posted}], skipped[{invoice_line_id, reason}]}` | Locks lines, products and every shop they will post to (§2, Locking). An item has `final_retail_price_per_kg` or `final_unit_price`, and optionally `iva_percent` and `units_per_case`, which the product keeps; for goods by unit `offer_units` + `offer_price` and `min_units` (left out = as they are, null = none; of several lines of a product the newest that says anything holds); and `price_was`: the product's price on the screen, null = none. Skips `ALREADY_PUBLISHED` / `NOT_FOUND`; and, leaving the line a draft, `CASE_SIZE_MISSING` / `IVA_MISSING` (never guessed), `PRICE_CHANGED` (`price_was` is there and the product has another price by now; one never published has none) and `UNIT_CHANGED` (the product is sold the other way by now). Ends an offer that saves nothing at the new price. `OFFER_DEARER` for one in the payload that is dearer than single units: then nothing is published. Updates product price, promo, image, `is_active`. Per product: price/promo from the latest-created published line; image = `proposed_image_url` of the latest-created published line **that has one** (else the product keeps its image). Invoice → `published` when all lines are. |
| `create_manual_item(p_payload)` | `{invoice_id, invoice_line_id, product_id}` | Manual invoice + draft line + one event per shop with crates. Updates crate weight/category of an existing product. `sold_by: "unit"` with `units_per_case`, `cost_per_case` (as on the invoice) or `cost_per_unit`, `final_unit_price`, no category (it is `Envasados`), and `offer_units` + `offer_price` (kept on the line until its price is published) and `min_units` (at once) as in publishing; `iva_percent?`. `PRODUCT_UNIT_FIXED`, `PRODUCT_UNIT_IN_DRAFT`. |
| `close_leftover_lines(p_invoice_line_ids, p_reason)` | `integer` | Takes crates off the list of those still to unload: `not_arrived`, `entry_error`, or `cleared` (they came and nobody scanned them); null puts them back. Lines with nothing left are passed over, and by `cleared` also those already closed, which keep their reason; returns how many changed. Never touches stock. `INVALID_PAYLOAD`. |
| `close_leftover_line(p_invoice_line_id, p_reason)` | void | The same for one line, which must have crates left: else `INVOICE_LINE_NOT_FOUND`. |
| `price_book()` | `[{product_id, name, sold_by, iva_percent, price_per_kg \| unit_price, price_since, before, last_purchase, …}]` | Every product with its price, since when, the price before it and its last published purchase (`src/lib/price-book.ts`). The owner's: it holds costs. |
| `set_product_price(p_product_id, p_price)` | the last `product_prices` row | A price without an invoice: `{price_per_kg}`, `{unit_price}` or `{offer: {units, price} \| null}`, and `is_promo` with any of them or alone. A new unit price ends an offer that would save nothing or be dearer, unless the offer is in the payload. Never touches stock. `UNKNOWN_PRODUCT` (also when not published), `OFFER_DEARER`, `INVALID_PAYLOAD`. |
| `set_min_units(p_product_id, p_min_units)` | void | The minimum of goods by unit; null takes it away. `UNKNOWN_PRODUCT`, `INVALID_PAYLOAD`. The owner's. |
| `set_draft_sold_by(p_invoice_line_id, p_sold_by, p_units_per_case?, p_total_weight_grams?, p_category_bracket?)` | `{invoice_line_id, product_id, sold_by, changed[]}` | A draft read the wrong way, from kilos to cases or back: the money of the line stays, cost and price are worked out again, and a rate nobody said is asked for. A product nobody has published goes with it (to `Envasados`; back to `p_category_bracket`, else `Otros`), and so do its other drafts, which then ask for their case or weight. `INVALID_PAYLOAD`, `INVOICE_LINE_NOT_FOUND`, `INVOICE_LINE_PUBLISHED`, `PRODUCT_UNIT_FIXED`, `CRATE_WEIGHT_INVALID`. The owner's. |
| `record_spoilage(p_event_id, p_shop_id, p_product_id, p_grams?, p_note?, p_units?, p_happened_at?)` | `{ledger_id, duplicate, remaining_grams}` (`remaining_units` for goods by unit) | Merma: one `spoilage` row of `-p_grams` or `-p_units` with `reference_id = p_event_id` (client UUID). Idempotent on `p_event_id` (checked first; replay → `duplicate:true` + original `ledger_id`; concurrent replays resolved by the partial unique index). `remaining_grams` = that shop/product balance after it. Never blocks on stock. `INVALID_PAYLOAD` (grams 1..100 000, note ≤ 200), `SHOP_NOT_FOUND` (missing/inactive), `UNKNOWN_PRODUCT`, `SPOILAGE_ID_CONFLICT` (same id, other shop/product/grams). |
| `day_counts(p_from, p_to)` | `[{count_id, shop_id, product_id, day, counted_at, received_at, grams \| units, quarters, difference, most, first, doubtful, asked, late, voided_at}]` | Shelf counts by the day they belong to, undone ones too (`DayCountsSchema`, ≤ 31 days). `difference` is worked out at every look and null where that day's opening or sales are not known by product. The owner's. |
| `void_stock_counts(p_count_ids)` | `{voided, already_voided}` | Takes counts back, several answers of an evening together. `COUNT_NOT_FOUND`. The owner's. |
| `cash_days(p_shop_id, p_from, p_to)` | `[{day, status, …, counts[], movements[]}]` | One drawer day by day (`CashDaysSchema`, ≤ 93 days): the result of `private.cash_result()`, every version of the count and every movement. |
| `typed_against_tickets(p_shop_id, p_from, p_to)` | `[{count_id, day, made_at, voided, by_owner, card, card_tickets, bizum, bizum_tickets, scale, opening, opening_left, opening_day}]` | Each version's typed card and Bizum totals beside the tickets up to the moment of each figure, what the scale sold, and the typed opening money beside what the evening before left (`TypedCountsSchema`, ≤ 93 days). The owner's alone: no tablet gets it. |
| `void_scale_booking(p_booking_id)` | `{booking_id, already_voided}` | Takes the total of a shop's scales back: that evening has none until somebody types one, and later evenings are worked out again. `SCALE_TOTAL_NOT_FOUND` (not there, or another stands in its place). The owner's. |
| `preview_cash_count(p_event)` | `CashResult` | What a `cash_count` entry would come to; nothing is written. "Ver resultado" shows it (`POST /api/pos/cash-preview`), only for the days for which the count would be taken. `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`, `ENTRY_TOO_OLD`, `ENTRY_DAY_NOT_ALLOWED`, `CASH_COUNT_TAKEN_BACK`. |
| `till_seen(p_shop_id, p_device_id, p_as_of, p_waiting, p_session?)` | boolean | A tablet's last word, with each poll and before each count (`till_devices`). false: not noted, too many new names. |
| `answer_silent_tablet(p_count_id, p_answer)` | `CashResult` | `unused`, `used` or `retired`: the tablets of which a count has heard nothing. `used` also takes an earlier `unused` back, here and at other counts. It is the owner's word: nothing the shop says goes against it. In CashResult, `asked` = the tablets the shop may be asked about, `owner_said` and `shop_said` = `{used, at}`, his answer and what the shop said after it. `INVALID_PAYLOAD`, `CASH_COUNT_NOT_FOUND`. The owner's. |
| `note_cash_preview(p_event)` | `CashResult` | `preview_cash_count`, and a shortage or surplus it shows the shop is kept for the owner. |
| `claim_till_name(p_did, p_name)` | text | The name of a browser paired before names were the server's: the one it had, once and for good, else `pos-` and its id. |
| `scale_price_status()` | `[{shop_id, confirmed_at, prices, unchecked, overdue}]` | Each shop whose till is off: what its scales may not have yet. A price stays until it is confirmed, also if it changed and came back. `unchecked`: older prices nobody ever compared. The owner's. |
| `save_purchase_order(p_market_day, p_changes)` | `PurchaseOrder` | `{budget?, budget_at?, lines?: [{product_id, crates \| null, calculated?, written_at}]}`, yesterday to 14 days ahead. `INVALID_PAYLOAD`, `UNKNOWN_PRODUCT`, `ENTRY_DAY_NOT_ALLOWED`. The owner's. |
| `set_usual_order(p_product_id, p_weekday, p_crates)` | – | By hand; null: back to the average. `INVALID_PAYLOAD`, `UNKNOWN_PRODUCT`. The owner's. |
| `buying_inputs(p_day)` | `BuyingInputs` (`src/lib/buying.ts`) | What an order rests on besides `stock_history`: the written order, days with detail and the units sold on each (`units_days`), what left the shelf between two counts, the last count, last costs, usual orders, and crates `waiting` for a price that no count holds yet. A use per day comes only from two closing counts. Every window counts from `p_day`, so from 21:30 to the market it says the same. A count more than 7 days late, or from before a restart, is not used. The owner's: it has costs. |
| `void_cash_count(p_count_id)` | `{count_id, already_voided}` | Takes a drawer's count back, with every version of it and the counts before it, also one that arrives later. `CASH_COUNT_NOT_FOUND`. The owner's. |
| `closing_info(p_shop_id, p_day)` | `ClosingInfo` | A shop's closing as of a day, up to 30 days back. The owner's: it also says which waste looked odd, was confirmed or came late. |
| `closing_overview(p_day)` | `{day, shops[]}` | Every shop's evening at once (`ClosingOverviewSchema`). The owner's. |
| `void_spoilage(p_event_id)` | `{event_id, already_voided}` | Takes a waste entry back with a row of its own. The stock returns, unless a count came after it. `SPOILAGE_NOT_FOUND`. |
| `submit_till_event(p_event)` | `{event_id, duplicate, result}` | One entry of a tablet's queue: `{event_id, kind, shop_id, day, occurred_at, sent_at?, actor, device_id?, unsent_sales?, payload}` (`src/lib/closing/events.ts`). A `scale_sales` entry may carry the products of each scale: the owner's, for a paper of one day; the rows plus what was sold without a product, less returns and discounts, must be the scale's takings, and the printed sums the rows (at most 1 % away, asked about; else `SCALE_TOTALS_MISMATCH` with `{scale_no, what}`). Calls `private.apply_<kind>(till_events)`: a new kind is a new function. A retry gets the first answer. The day is judged by when the entry was **made**: staff that day and the opening day before it, the owner 30 days back. An entry never makes a day an opening day (`private.opened_on`); a ticket does. The same limits hold for what an entry changes inside: the time of a count, the day of a movement it takes back. It may be up to 30 days on its way (`ENTRY_TOO_OLD`); after 7 it is stored and marked (`till_events.late`). `ANSWER_NEEDED` (nothing written; detail = `{question, data}`), `UNKNOWN_EVENT` (503: a newer database would know it), `EVENT_ID_CONFLICT`, `ENTRY_TOO_OLD`, `ENTRY_DAY_NOT_ALLOWED`, `SHOP_NOT_FOUND`, `INVALID_PAYLOAD`, and those of the kind. |
| `shop_day_sales(p_from, p_to)` | `[{shop_id, day, state, opening, today, first_record, part_day, sells_on, revenue, tickets, …}]` | **The one source for a shop's day**, till and scale alike (`ShopDaySchema`, ≤ 93 days). `state`: `detail`, `total` (money, no products), `closed` (also a day off inside a total of several days), `not_yet` (a till without a ticket, until 21:30), `missing`. What nobody recorded is null, never 0; 0 is known, as when every scale was "Hoy no se usó". `part_day`: the till was off for hours, sales are missing. `first_record`: before it nothing is missing. |
| `product_day_sales(p_day)` | `[{product_id, shop_id, grams_sold, units_sold, revenue, till_grams, till_units, till_revenue, …}]` | What each shop sold of each product, till lines and scale rows; `till_…`: of it, what the tickets have (null: nothing) (`ProductDaySchema`). |
| `product_stock(p_shop_id, p_product_id)` | `{basis, grams \| units, counted_at?, …}` | One product by the stock rule of §2 (`ProductStockSchema`). |
| `inventory_snapshot()` | `{max_ledger_id, rows[{shop_id, product_id, remaining_grams, remaining_crates}]}`; goods by unit have `remaining_units`; a row whose stock is not current adds `basis` and the last count (§2) | Waits for in-flight ledger writers (`SHARE` lock, 5 s timeout) so no row ≤ `max_ledger_id` can appear later. **Call with POST** (supabase-js default), not `get: true`. |
| `daily_shop_sales(p_from, p_to)` | rows like `v_daily_shop_sales` | Inclusive Madrid days. `gross_margin_eur` is **null** when no line of a (day, shop) has a cost — parse with `.nullable()`. |
| `report_sales_by_product_shop(p_day)` | rows | Weighed products only (units: `product_day_sales`). Uncosted lines counted in `lines_without_cost`, excluded from `cost_eur`/`gross_margin_eur` (0 when none costed). `cost_known_revenue` = revenue of the costed lines only (0 when none): the margin-percent denominator. |
| `daily_spoilage(p_day)` | rows `{shop_id, product_id, product_name, grams}` | Merma of one Madrid day per shop × product, `grams` positive: of the day it happened, however late it arrived. An entry taken back is on no day. Weighed products only. Ordered by shop, product name. |
| `daily_costed_sales(p_from, p_to)` | rows `{day, shop_id, cost_known_revenue, margin, lines_without_cost}` | The takings and the **unrounded** margin of the lines with a known cost, per Madrid day and shop: the base of margin % (`src/lib/margin.ts`). `INVALID_PAYLOAD`. |
| `day_close(p_day, p_report_time?)` | jsonb | Everything `/admin/cierre` shows for one Madrid day in one snapshot: the report functions above and below (`daily_costed_sales` included), payments, late tickets, holidays, what off-list lines took against the list price (for a scale's rows with `old_prices`, what they would have come to at each price of the 14 days before), crate weights, the ledger per shop × product (opening, movements, `count_grams`, closing; `units` for goods by unit; other movement kinds apart, where counts stand too. Each counts when it happened, a delivery when its price was published, a closing count on its evening) and the records it is checked against. One value, so PostgREST's row cap does not apply. `INVALID_PAYLOAD`. |
| `stock_history(p_from, p_to)` | jsonb | For the buying advice (the 04:30 message and `/admin/compra`), weighed products only: stock per shop × product now and at the start of `p_from`, net, sold and counted grams (`count_grams`, part of the net: nothing that was received) of each day of the range (≤ 62 days; everything counts when it happened, a delivery when its price was published) and crates not yet published. `INVALID_PAYLOAD`. |
| `stock_currency(p_day)` | jsonb | Per shop the last opening day before `p_day` whose sales are missing (whether `p_day` is one, and its last restart), and per shop × product the day its stock is counted from: the first delivery or a later restart. `unknown`: the pairs whose stock is not known at the start (`opening`) or the end (`closing`) of the day, by the rule of §2; `counts`: that day's shelf counts. An empty day is missing only if the closing days were already set then (`closed_weekdays_since`) or the till was off; holidays, days off and days marked as not opened never are. `src/lib/stock-currency.ts` applies it, with the till switched halfway (`src/lib/till-days.ts`). `INVALID_PAYLOAD`. |
| `mark_shop_not_opened(p_shop_id, p_day, p_did_not_open)` | void | "Ese día no abrió" (false: undone). `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`, `DAY_NOT_ALLOWED` (a future day), `DAY_HAS_TICKETS`. |
| `restart_shop_stock(p_shop_id)` | `{products, grams}` | "Empezar de cero": one `count` ledger row (note `reinicio`) per product with a balance brings it to 0; the stock is counted from that day. Nothing is deleted. `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`. |
| `set_shop_closed_weekdays(p_shop_id, p_weekdays)` | void | The owner's weekly closing days for one shop (0 = Sunday .. 6; empty: opens every day). The first time also records `closed_weekdays_since`. The screens and the 04:30 advice apply them (`src/lib/closing-days.ts`). `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`. |
| `daily_price_mismatches(p_day)` | rows `{shop_id, product_id, product_name, sold_price_per_kg, list_price_per_kg, lines}` | Sale lines of one Madrid day whose price differs from the list price recorded with them, grouped by shop × product × both prices. Lines without a list price are left out. `INVALID_PAYLOAD` on a null day. |
| `forecast_inputs(p_day)` | rows | Active weighed products. Window = 7 Madrid days before `p_day`; `open_days_7d` excludes `shops_closed` dates (min 1); stock sums active shops, negative shop balances count as 0; historical baseline = avg crates per published invoice day on `p_day`'s weekday in the previous 28 days. The advice takes only the products and their baselines from here: its sums know nothing of tills that are off or of weekly days off ([AUTOMATION.md §7](AUTOMATION.md#7-what-the-messages-contain)). |
| `set_feature_settings(p_changes, p_expected_revision, p_changed_by, p_changed_from?)` | `{revision, overrides}` | The only write of the switches. `p_changes` = `[{key, shop_id\|null, enabled\|null}]` (null = default). Under `pg_advisory_xact_lock(hashtext('feature_settings'))` it applies them only if the revision is still `p_expected_revision` (`SETTINGS_CONFLICT`, nothing written) and records each real change. `INVALID_PAYLOAD`, `SHOP_NOT_FOUND`. The rules (locked features, last payment method) are checked by the server against that revision. |
| `feature_settings_snapshot(p_history? = 0)` | `{revision, overrides, changes}` | The menu: the newest `p_history` (0..200) changes. |
| `till_snapshot(p_shop_id?)` | `inventory_snapshot()` + `features: {revision, overrides} \| null`; with a shop also `closing: ClosingInfo \| null` and `server_time` | What the tills poll, so the switches and the closing cost no extra request. `features` or `closing` is null when it cannot be read: the stock is still returned. The route decides who may ask for which shop. **Call with POST**. |
| `try_start_cron_run(p_job_name, p_run_date)` | boolean | First caller wins. Re-claimable after `finish_cron_run(..., 'failed'|'error')` or after 30 min stuck in `running`. |
| `finish_cron_run(p_job_name, p_run_date, p_status, p_details?)` | void | Upsert; `p_status` must be terminal (not `running`); details ≤ 256 KB. |
| `claim_webhook_event(p_source, p_event_id)` | boolean | true the first time; prunes events > 30 days. |
| `begin_pin_attempt(p_client_key, p_trusted? = false)` | `{attempt_id: bigint \| null, locked: "client" \| "global" \| null}` | Call **before** comparing the PIN. Under `pg_advisory_xact_lock(hashtext('auth_pin_attempts'))`: client failures in 15 min ≥ 5 → `locked:"client"` (always); global failures in 60 min ≥ 50 → `locked:"global"` (skipped when `p_trusted`); else inserts a provisional **failed** attempt and returns its id. Provisional rows count as failures, so parallel bursts cannot pass the caps. Prunes > 7 days. `INVALID_PAYLOAD`. |
| `mark_pin_attempt_succeeded(p_attempt_id)` | void | Correct PIN: flips the provisional row to `succeeded = true` (idempotent). `INVALID_PAYLOAD`, `PIN_ATTEMPT_NOT_FOUND`. |

¹ `{transfer_id, status, from_shop_id, to_shop_id, product_id, product_name, crates_requested, grams_amount, already_resolved, from_remaining_grams, to_remaining_grams}`

**Errors** are `raise exception '<CODE>' using detail = '<texto>', errcode = 'P0001'` → supabase-js
`error.message === '<CODE>'`, `error.details` = Spanish detail. The server calls every function through
`callRpc()` (`src/lib/supabase/rpc-errors.ts`), which turns each code into an HTTP status and Spanish message
with `RPC_ERRORS` (ARCHITECTURE.md §3.6). **A new code needs an entry there**: `tests/lib/supabase/rpc-errors.test.ts`
fails when the migrations raise a code `RPC_ERRORS` does not know.
Trigger codes for direct table writes: `LEDGER_APPEND_ONLY`, `UNLOADING_ALREADY_POSTED`,
`UNLOADING_EVENT_IMMUTABLE`, `INVOICE_LINE_PUBLISHED`, `TRANSFER_ALREADY_RESOLVED`.

JSON numbers: numeric values come back as JSON numbers inside jsonb results; plain `numeric` columns read
through PostgREST also arrive as numbers, but PostgREST and Realtime may send `numeric`/`bigint` as strings.
Parse them with `DbNum` / `DbInt` / `DbId` (`src/lib/supabase/values.ts`), never `z.coerce`.

## 4. Views

- `v_shop_live_inventory` — active shops × (active products ∪ products with ledger rows), including
  zero-stock rows: `remaining_grams`, `remaining_kg` (3 dp), `remaining_crates` (1 dp), `last_movement_at`. Only
  `service_role` reads it: a tablet does not see what a count wrote, so its sum would be wrong.
- `v_daily_shop_sales` — the §S7 query verbatim, per Madrid day and shop.
- `v_calendar_events` — `calendar_events` (same columns, same order) with `affected_product_ids` = DISTINCT
  (stored ids ∪ ids of products whose `lower(name) LIKE` any `lower(pattern)`). Rows that target products (ids
  or patterns) but currently match none, have no category and are not closures are **omitted**, so "no ids and
  no categories" always means "applies to everything" (e.g. `Nochevieja – uvas` stays out until a factura
  creates `Uva Blanca`). The forecast must read this view, not the table.

All three are `security_invoker`: callers only see what their own grants and RLS allow.

## 5. Security model

- **RLS enabled on every table; no write policies.** All writes go through the RPCs with the service role.
- SELECT policies `to authenticated using ((auth.jwt() ->> 'app_role') in ('owner','staff'))` on `shops`,
  `products`, `inventory_ledger`, `stock_transfers`, `calendar_events` — what the POS realtime client needs
  with the 1 h JWT minted by `/api/auth/realtime-token`.
- Grants: everything revoked from `anon` and `authenticated` (Supabase's default privileges would otherwise
  allow e.g. `TRUNCATE`, which ignores RLS); `authenticated` gets SELECT on the 5 tables and the 3 views
  (`v_daily_shop_sales` still fails for it: it cannot read `sales`). `service_role`: all tables, except
  UPDATE/DELETE/TRUNCATE on the ledger.
- `EXECUTE` revoked from `public, anon, authenticated` on every function, granted to `service_role`.
  **Future migrations must do the same for each new function** (Supabase grants EXECUTE to the API roles on creation).
- `feature_settings` and `feature_setting_changes`: no role writes them directly, not even `service_role`
  (SELECT only); the one write is `set_feature_settings()`. No policies: the browser never reads them.
- Realtime publication `supabase_realtime`: `products`, `inventory_ledger`, `stock_transfers`.
- Storage buckets: `product-images` (public, 5 MB, webp/jpeg/png), `invoice-scans` (private, 10 MB,
  images + pdf), `unloading-photos` (private, 10 MB, images). Uploads are server-side only.

## 6. Applying

**Supabase CLI (recommended)**
```bash
supabase start                 # local stack; applies migrations + seed
supabase db reset              # re-create local DB from migrations + demo seed
supabase link --project-ref <ref>
supabase db push               # applies migrations to the hosted project (never the seed)
```

**SQL editor (hosted project)**: paste and run, in this order, `supabase/migrations/20261216000000_init.sql`,
`supabase/migrations/20261216000100_calendar.sql`, `supabase/migrations/20261227000000_cost_surcharge_price_check.sql`,
`supabase/migrations/20261228100000_day_close.sql`, `supabase/migrations/20261228100100_stock_history.sql`,
`supabase/migrations/20261228100190_count_movements.sql`, `supabase/migrations/20261228100200_closing_days_and_current_stock.sql`,
`supabase/migrations/20261228200000_feature_switches.sql`, `supabase/migrations/20261228210000_calendar_2027_official.sql`,
`supabase/migrations/20261228220000_till_fixes.sql`, then every later file in the order of its name. One at a time. Running them
all again, in this order, is harmless. **Never run an old one again without every one after it:** later files replace some of
its functions, and it would put the old ones back (`tests/sql/rerun-one.test.ts` lists them). Run `supabase/seed.sql`
only on a demo/staging project.

The first production setup (region, sign-ups off, legacy JWT secret, checks) is the checklist in
[DEPLOYMENT.md §1](DEPLOYMENT.md#1-supabase).

### Changing the schema

`20261216000000_init.sql` is the **baseline, frozen since the first production deploy**. Supabase records
which migration files it has applied and never runs one again, so an edited file would leave production and
the repository silently different. Every later change is a **new file** whose name sorts after every
existing one (`supabase/migrations/<YYYYMMDDhhmmss>_<what>.sql`). The CI job "migrations are append-only"
(`.github/workflows/ci.yml`, pull requests only) compares the branch with its base: it fails when an
existing migration was edited, renamed or deleted, or when an added one does not sort (byte order, as
Supabase applies them) after the base's last migration. Make it a required check on `main` (README.md).

In the same pull request:
- revoke `EXECUTE` on each new function from `public, anon, authenticated` and grant it to `service_role` (§5);
- add each new `raise exception` code to `RPC_ERROR_CODES` and `RPC_ERRORS` (`src/lib/supabase/rpc-errors.ts`);
  `tests/lib/supabase/rpc-errors.test.ts` fails until they hold exactly the codes the migrations raise;
- run `npm run db:types` (§7) and the SQL tests;
- keep it backward compatible with the deployed code (add first, remove in a later release), so a
  rollback of the app still works ([DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback)).

Then `supabase db push` after merging, **before** deploying app code that calls a new function (the dashboard and
the nightly report need `daily_price_mismatches`).

**Holiday calendar = production data.** `20261216000100_calendar.sql` runs in production with the schema
(`supabase db push` / SQL editor) and covers **2026-12 … 2027-12**: national, Aragón and Zaragoza closures
(`shops_closed = true`) and the §S5.3 d demand events (Nochebuena 1.40, Nochevieja 1.30 on Fruta,
`Nochevieja – uvas` 3.50 via pattern `uva%blanca%`, Víspera de Reyes 1.30, Fiestas del Pilar week 1.20). It
contains no product ids: product rules use `affected_product_patterns`, resolved by `v_calendar_events`.
`20261228210000_calendar_2027_official.sql` checked 2027 against the official lists (BOA núm. 180 and 230 of 2026) and
added Monday 16 August, which replaces Sunday 15. **The calendar ends on 31 December 2027**: the lists for 2028 are
expected in autumn 2027. From 1 October 2027 until they are in, Compra tells the owner, `npm run check`
warns, and a weekly job on GitHub fails and says what to add (`scripts/check-calendar.mjs`).
**It must be extended every year** (before December): verify the Aragón calendar (BOA, published in autumn;
Sunday holidays may move to Monday) and Zaragoza's two local holidays (city council), then add a **new**
migration (e.g. `supabase/migrations/20271201000000_calendar_2028.sql`) with the same
`insert … on conflict (event_date, event_name) do nothing` shape. Never edit an applied migration: it is not
re-run. Without next year's rows the forecast silently loses its fiesta multipliers and "Hoy cerrado".

## 7. Regenerating the TypeScript types

```bash
npm run db:types                          # = node scripts/gen-db-types.mjs  (writes database.types.ts)
node scripts/gen-db-types.mjs --check     # CI: exit 1 if the file is out of date
```

The generator runs PGlite, applies `schemaScripts()` (`scripts/lib/schema.mjs`: `supabase/local-stubs.sql`,
then every migration in name order) and introspects `pg_catalog`. Tables/views/functions are emitted in creation order. Nullability of `RETURNS TABLE` columns is
not in the catalog: list nullable ones in the function comment after `@nullable` (see `forecast_inputs`).
Against a hosted project, `supabase gen types typescript --linked` produces equivalent types.

## 8. Tests

```bash
npx vitest run tests/sql
```

Each suite builds a fresh in-process Postgres (PGlite) from `schemaScripts()` (`scripts/lib/schema.mjs`, the
same SQL as the type generator and the demo): the Supabase stand-ins of `supabase/local-stubs.sql` (roles
`anon` / `authenticated` / `service_role` with Supabase-like default privileges, `auth.jwt()`,
`storage.buckets`, publication `supabase_realtime`; never applied to a real project), then **every migration
in name order** (so the production calendar is present), and optionally the seed. RLS tests switch role with
`set local role` + `request.jwt.claims`, exactly like PostgREST. PGlite has a single connection, so
concurrent races (`record_sale` replays, duplicate factura uploads) are simulated with test-only triggers.

**Real concurrency** (`tests/pg`): the locks of §2 with several connections, on a real server. CI runs them on PostgreSQL 15
(job "locking"); `npm run check` skips them, and says so, where there is no server.
```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres npm run test:pg   # creates and drops its own database
```

| Suite | Covers |
|---|---|
| `migration.test.ts` | re-runnable migrations, shops, types in sync, seed idempotency and content |
| `calendar.test.ts` | production calendar rows, `v_calendar_events` pattern resolution / omission rule, open days |
| `true-cost.test.ts` | TS/SQL tax factor agreement, sale-line snapshots, `daily_price_mismatches` |
| `sales.test.ts` | `record_sale`: rounding, idempotency, race path, cost snapshot, validation |
| `invoices.test.ts` | ingest (incl. placeholder supplier), unloading triggers, undo, publish apportioning/idempotency/image rule, manual items |
| `transfers.test.ts` | request dedupe, approve/reject idempotency and errors, resolution guard |
| `inventory.test.ts` | append-only ledger, sign checks, `record_spoilage`, live view, `inventory_snapshot` |
| `reports.test.ts` | §S7 view vs function vs literal query, per-product report (`cost_known_revenue`), `daily_spoilage`, forecast inputs |
| `ops.test.ts` | cron claims, webhook de-dupe, PIN rate limiting (`begin_pin_attempt` caps, trusted bypass, lock) |
| `security.test.ts` | RLS, grants, SECURITY DEFINER/search_path, FK indexes, realtime, buckets |
| `ledger-counts-property.test.ts` | what was counted stands, for random histories in random order of arrival, against a model that knows no ledger; and that it notices nine ways to break the trigger |
| `ledger-actors.test.ts` | the calls of `tests/pg`, one after another |
| `as-released.test.ts` | simulated weeks in a database of the release and in this one: same answers, rows and figures for a shop that uses nothing new; the stock rule and the states of a day against the app's own |
| `shop-days.test.ts` | the states of a day, the one source of sales, is this stock current |
| `rerun-one.test.ts` | what an old migration run again on its own puts back |
| `contracts.test.ts` | one use of each contract the screens share with the database; the place to start a feature from |
| `till-events.test.ts` | retries, questions, which day an entry may touch, a tablet's wrong clock |
| `waste-entries.test.ts` | waste from a tablet's queue: what is odd is stored and marked, never refused |
| `stock-rule.test.ts` | three faults of the first published version, each shown on its own schema; closing counts, shops on a scale, transfers |
| `shelf-counts.test.ts` | counts from a tablet's queue, the difference the owner sees, undoing, the list of eight |
| `scale-sales.test.ts` | scale totals: the questions of tablet and server, several days, corrections |
| `../closing/drawer-property.test.ts` | the drawer over random days with two tablets, against books that know everything; each repaired fault planted again |
| `cash.test.ts` | the drawer: what is missing gives no verdict, sales after the count, the change of the next day |
| `closing.test.ts` | the till's poll with its closing, an evening's steps, when a shop closed, the owner's view |
| `scale-prices.test.ts` | the list of prices for the scale: what stays, since when, in what order; a shop that never confirmed |
| `buying.test.ts` | the written order, the usual order, what an order rests on; the worked example of LMO.md, to the crate |
| `release-3-property.test.ts` | weeks in a random order of arrival: counts stand, what left the shelf, one answer all night; the price list against a model |
| `release-3-timing.test.ts` | poll, day close and buying on a year of data (`TIMES=1` prints them beside release 2) |
| `packaged-goods.test.ts` | goods by unit received, priced, turned from kilos and back, held against the price of their moment, units per day |
| `scale-products.test.ts` | the products of a scale: checked against its money, put right, taken back; list, cost and old prices |
| `poll-time.test.ts` | the faster poll against the functions it replaces, over random weeks |
| `release-4-property.test.ts` | weeks of tickets, offers and scale evenings, and drafts turned to and fro, against books; twelve planted faults |
| `release-4-timing.test.ts` | a year with packaged goods in it (`TIMES=1` prints it beside release 3) |
| `upgrade-release-4.test.ts` | release 3 in the middle of its day gets the new files: every row and answer as before |
| `day-close-counts.test.ts` | counts in the day close, waste on its own day, one packaged product in every report made for kilos |
| `till-on.test.ts` | `private.till_on` = `isOn()` |
| `invoices-units.test.ts` | IVA per line, goods by the case, leftovers, direct prices |
| `unit-goods.test.ts` | sales with offers, waste and transfers in units |
| `money-parity.test.ts` | tax and offers: SQL = TypeScript |
| `feature-switches.test.ts` | who may touch the switches, `set_feature_settings` (atomic, conflict), `till_snapshot` |

## 9. Scaling notes

The tills' poll reads `stock_levels`, so it grows with the number of products and not with history: with a year of
data (445,000 ledger rows, 140 products) 43 ms in PGlite, where summing the ledger took 124 ms, under a table lock
that sales wait for. `v_shop_live_inventory` still aggregates the ledger on read; nothing that is asked often should use it.
