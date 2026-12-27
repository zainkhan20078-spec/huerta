# Original specification (the owner's brief)

This is the owner's original brief for the system, transcribed here verbatim. The owner, Zain
Khan, designed the layout with AI's help (his words). The brief calls the system "Fruterías": the
system is now named Huerta.

The brief consists of six build prompts plus one analytics query. Section numbers below
(§S1…§S7) are referenced from ARCHITECTURE.md and code comments.

---

## §S1 — Senior Database Architect

Write a complete, production-ready PostgreSQL schema (compatible with Supabase) for a multi-location fresh produce retail system ("Fruterías") managing 3 shops (Shop 1, Shop 2, Shop 3).

Requirements:
1. Core Tables:
 - `shops`: id (1, 2, 3), name, address.
 - `suppliers`: id, name, tax_id.
 - `products`: id, name, category_bracket (e.g., 'Fruta', 'Verdura', 'Hortaliza', 'Frutos Secos'), image_url, default_crate_weight_grams (INT), current_retail_price_per_kg (NUMERIC(10,2)), is_promo (BOOLEAN), is_active (BOOLEAN).
 - `invoices` & `invoice_lines`: tracks supplier wholesale invoices (`facturas`), `supplier_id`, `product_id`, `brand_name` (printed on crates), `crates_bought` (INT), `crates_unloaded` (INT), `total_weight_grams` (BIGINT), `cost_per_kg` (NUMERIC(10,4)), `markup_percent` (NUMERIC(5,2) DEFAULT 35.00), `final_retail_price_per_kg` (NUMERIC(10,2)), `status` ('draft', 'published').
 - `unloading_events` (`descargas`): tracks partial unloading stops at each shop (`invoice_line_id`, `shop_id`, `ai_detected_crates`, `confirmed_crates`, `photo_url`, `created_at`).
 - `inventory_ledger`: append-only ledger storing `id`, `shop_id`, `product_id`, `grams_delta` (BIGINT, positive for intake/transfer-in, negative for sales/spoilage/transfer-out), `movement_type` ('unloading', 'sale', 'transfer_in', 'transfer_out', 'spoilage'), `reference_id`, `created_at`.
 - `sales` & `sale_items`: tracks checkout tickets per `shop_id`, `total_amount`, `payment_method`, and line items with `product_id`, `grams_sold` (BIGINT), `price_per_kg_snapshot`, `cost_per_kg_snapshot`, `line_total`.
 - `stock_transfers`: tracks inter-shop transfer requests (`from_shop_id`, `to_shop_id`, `product_id`, `crates_requested`, `grams_amount`, `status` ['pending', 'approved', 'rejected'], `requested_at`, `resolved_at`).
 - `calendar_events`: stores holidays/fiestas (`event_date`, `event_name`, `demand_multiplier` NUMERIC, `affected_categories` TEXT[]).
2. Database Functions & Triggers:
 - Create a Postgres View `v_shop_live_inventory` that aggregates `SUM(grams_delta)` from `inventory_ledger` per `shop_id` and `product_id`, returning both `remaining_grams` and estimated `remaining_crates`.
 - Create an atomic RPC function `record_sale(...)` that inserts into `sales`, inserts all `sale_items`, and automatically inserts negative gram entries into `inventory_ledger` for that `shop_id`.
 - Create an atomic RPC function `approve_stock_transfer(transfer_id UUID)` that updates status to `'approved'` and inserts paired `-grams_amount` (`from_shop_id`) and `+grams_amount` (`to_shop_id`) rows into `inventory_ledger`.
 - Enable Supabase Realtime on `products`, `inventory_ledger`, and `stock_transfers`.

Output pure, runnable SQL with indexes on foreign keys and timestamps.

---

## §S2 — Senior Full-Stack AI Engineer

Using Next.js 14+ (App Router, TypeScript) and the Google Gemini API (`gemini-2.5-flash` with Structured JSON Outputs), build two backend API routes for unloading wholesale produce:

1. `POST /api/ai/parse-invoices`:
 - Accepts multiple uploaded images of supplier invoices/delivery notes (`facturas` / `albaranes`).
 - Uses Gemini Vision with a strict JSON schema to extract for each line item: `supplier_name`, `raw_product_name`, `normalized_product_name`, `category_bracket` ('Fruta', 'Verdura', 'Hortaliza', 'Otros'), `brand_on_invoice` (if mentioned), `crates_bought` (integer), `total_weight_kg` (float), `cost_per_kg` (float).
 - Auto-calculates `suggested_retail_price = round(cost_per_kg * 1.35, 2)` (default 35% markup).
   (Since 2026-12-27 the cost includes IVA + recargo de equivalencia: `cost_per_kg * 1.045` first, see DATABASE.md §1.)
 - Saves items as `'draft'` rows in `invoice_lines` in Supabase.

2. `POST /api/ai/analyze-crate-photo`:
 - Accepts a photo taken during unloading (`descarga`) plus the list of today's active `draft` `invoice_lines`.
 - Instructs Gemini Vision to:
   a) Count the exact number of physical crates/boxes visible in the photo (`detected_crate_count`).
   b) Read any brand logo/text printed on the cardboard/plastic crates (`detected_crate_brand`).
   c) Identify the fruit/vegetable inside (`detected_produce`).
   d) Match this crate photo to the best matching `invoice_line_id` from today's draft invoices using brand name + produce type, and calculate `remaining_unallocated_crates = crates_bought - crates_unloaded`.
 - Returns structured JSON: `{ matched_invoice_line_id, confidence_score, detected_crate_count, detected_crate_brand, remaining_unallocated_crates, needs_shop_selection: true }`.

Include full TypeScript interfaces, error handling for unreadable photos, and Supabase storage upload logic for saving the cropped product photo as the product's POS button image.

---

## §S3 — Senior React/Next.js Frontend Engineer

Build a mobile-first responsive web page (`/admin/unloading`) using TypeScript and Tailwind CSS for a fruit shop owner unloading stock across 3 shops.

Requirements:
1. Camera Capture & Multi-Shop Assignment Flow:
 - Button 1: "Scan Facturas" (allows multi-photo upload/camera capture -> calls `/api/ai/parse-invoices`).
 - Button 2: "Scan Crates (Descarga)" (opens mobile camera -> calls `/api/ai/analyze-crate-photo`).
 - When the AI returns `detected_crate_count` (e.g., 15 crates out of 50 on the factura), display a large modal asking:
   "Detected [editable number] crates of [Product Name] ([Remaining] left on factura). Which shop are you unloading at?"
   with 3 big tap targets: `[ Shop 1 ]`, `[ Shop 2 ]`, `[ Shop 3 ]`.
 - Confirming creates an `unloading_event` and updates `crates_unloaded` for that shop.

2. Pre-Publish Price Review & Manual Override Screen:
 - Lists all draft products grouped by `category_bracket` (`Fruta`, `Verdura`, etc.) with their produce photo, supplier cost/kg, and crate distribution across Shop 1, 2, and 3.
 - Each product card must have two bi-directionally synced inputs:
   - **Markup %** (pre-filled at `35%`, with quick-tap pills: `20% Promo`, `35% Standard`, `50% Premium`, plus numeric input). Changing `%` auto-recalculates `Retail Price (€/kg)`.
   - **Final Retail Price (€/kg)** (editable numeric input). Changing `€/kg` auto-recalculates and displays the real-time `Markup %` (turning red if margin drops below 15%).
 - Include an `OFERTA` toggle switch per product.
 - Include a top button `+ Add Manual Item` that opens a clean form to manually add a product, cost, weight, retail price, and shop crate split without needing AI or a factura.

3. "Approve & Push to All 3 Cajas" Action:
 - Calls a server action that updates `products` (`current_retail_price_per_kg`, `image_url`, `is_promo`), writes positive gram deltas into `inventory_ledger` per shop based on their unloaded crates, and marks draft `invoice_lines` as `'published'`.

---

## §S4 — Senior POS Systems & Frontend Engineer

Build a tablet/touchscreen Point-of-Sale interface (`/pos/[shopId]`) in Next.js (TypeScript + Tailwind CSS) for a fresh produce shop (`shopId` = 1, 2, or 3).

Requirements:
1. Live Scale Integration (Web Serial API):
 - Create a custom React hook `useSerialScale()` using `navigator.serial` (with a simulated weight slider fallback for testing without hardware).
 - Continuously parses incoming weight strings from an RS232/USB commercial scale (e.g., `ST,GS,+001.230kg`) into exact `grams` (`1230`) and `kg` (`1.230`), displaying a large live weight readout at the top of the screen.

2. Visual Product Grid & One-Tap Gram Checkout:
 - Subscribes to Supabase Realtime on `products` and `v_shop_live_inventory` so price updates and photos pushed by the owner appear instantly without refresh.
 - Renders large touch cards filtered by category tabs (`Todo`, `Fruta`, `Verdura`, `Hortaliza`, `Ofertas`).
 - Each card displays the **product photo**, product name, an `OFERTA` badge if active, and the **live `€/kg` price prominently overlaid/framed behind the photo**.
 - Tapping a product card captures the current scale weight (`1.230 kg`), calculates `line_total = round((grams / 1000) * price_per_kg, 2)`, and adds it to the active customer ticket.
 - Tapping "Cobrar" (Checkout) calls the Supabase `record_sale` RPC, deducting exact grams from `shopId`'s inventory and clearing the ticket.

3. Connected Multi-Shop Inventory Hub & Transfer Request Tab:
 - Add a tab `"Stock Otras Tiendas"` showing live remaining stock (`kg` and `crates`) for every product across **Shop 1, Shop 2, and Shop 3** side-by-side.
 - If the current shop is low/out of a product and another shop has stock, the worker can tap that shop -> tap `"Pedir Traspaso"` -> enter `crates_requested`.
 - Submitting inserts a `'pending'` row into `stock_transfers` and triggers `POST /api/notifications/transfer-request` to alert the owner.

---

## §S5 — Senior Backend Automation & Data Engineer

Build three Node.js/TypeScript API routes and cron handlers (compatible with Vercel Cron or n8n + Telegram Bot API / Twilio WhatsApp API) for a 3-shop frutería owner in Zaragoza, Spain:

1. Interactive Inter-Shop Transfer Approval (`POST /api/notifications/transfer-request` & Webhook Handler):
 - When a worker requests a transfer (e.g., "Shop 1 requests 2 crates of Tomate Daniela from Shop 3"), send an interactive message to the owner's Telegram/WhatsApp with inline buttons: `[ ✅ Aprobar ]` and `[ ❌ Rechazar ]`.
 - Build the webhook endpoint `/api/webhooks/bot` that listens for the owner's button tap (`approve:<transfer_id>`). When tapped, it executes the Supabase RPC `approve_stock_transfer(transfer_id)` and replies: "Transfer approved. Shop 1 and Shop 3 inventories updated."

2. Nightly Gram-by-Gram Closing Report (`GET /api/cron/nightly-report`):
 - Queries `sale_items` and `v_shop_live_inventory` for today's date.
 - Formats a clean, scannable message showing:
   - For each product sold: exact `kg` (to 3 decimal places / exact grams) and `€` sold in **Shop 1**, **Shop 2**, and **Shop 3** separately, followed by the **Combined 3-Shop Total** and remaining unsold stock.
   - Total revenue and gross profit margin per shop and combined.

3. Morning Smart Buying Advisor (`GET /api/cron/morning-forecast`):
 - Runs at 04:30 AM before wholesale market purchasing.
 - For each product, calculates:
   a) `avg_daily_grams_7d`: rolling 7-day average daily grams sold across all 3 shops.
   b) `current_stock_grams`: total unsold grams remaining across Shops 1, 2, and 3.
   c) `day_of_week_factor`: applies `+30%` for Fridays/Saturdays and `-15%` for Mondays/Tuesdays.
   d) `fiesta_multiplier`: checks the `calendar_events` table for holidays/festivals within the next 4 days (e.g., Dec 31 Nochevieja -> Uva Blanca `3.5x`; Jan 5 Reyes; Oct 12 Fiestas del Pilar; or upcoming bank holidays where shops close) and adjusts demand accordingly.
 - Compares `recommended_crates` against the owner's usual baseline order and sends actionable alerts via Telegram/WhatsApp (e.g., *"Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday"* or *"Buy 95 crates of Uva Blanca — Nochevieja spike in 3 days"*).

---

## §S6 — Principal Product Designer & Staff Frontend Engineer (POS hardware standard)

Refactor our existing UI and components to eliminate generic AI styling and meet production hardware standards:

1. Visual System & Typography:
 - Replace any gradients, glassmorphism, or decorative emojis with a crisp, high-contrast industrial POS palette: `#F4F4F5` canvas, `#FFFFFF` cards, `1px solid #E4E4E7` borders, `#15803D` primary actions, and `#DC2626` alerts.
 - Apply `tabular-nums` to every weight (`kg/g`), price (`€`), and stock counter so live scale numbers never jitter.
 - Use `lucide-react` icons uniformly across all buttons and navigation.

2. Touchscreen Ergonomics & Hardware Feel:
 - Enforce minimum `64px` button heights on all actions and large `4:3` product photo cards on the POS grid with a high-contrast dark scrim overlay showing the `€/kg` price in bold `20px` type.
 - Add immediate tactile press states (`active:scale-[0.98]`) and a clean Web Audio API confirmation chime when an item is added to a ticket.
 - Remove all hover-dependent interactions and tiny dropdowns; replace them with large segmented controls.

3. Production Resilience:
 - Add an offline-resilient queue for `record_sale` using localStorage/IndexedDB so checkout never blocks if Wi-Fi drops briefly, with a subtle top-bar status pill (`Online • Sincronizado` vs `Modo Offline • Pendiente`).
 - Add a 4-digit Owner PIN gate protecting `/admin/*` routes.
 - Ensure zero TypeScript `any` types and wrap all database mutations in Zod validation.

---

## §S7 — Analytics query (daily sales per shop)

```sql
SELECT
  DATE(s.created_at AT TIME ZONE 'Europe/Madrid') AS day,
  s.shop_id,
  COUNT(DISTINCT s.id) AS tickets,
  COUNT(si.id) AS line_items,
  ROUND(SUM(si.line_total), 2) AS revenue,
  ROUND(SUM(si.line_total) / NULLIF(COUNT(DISTINCT s.id), 0), 2) AS avg_basket,
  ROUND(SUM((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * (si.grams_sold / 1000.0)), 2) AS gross_margin_eur
FROM sales s
JOIN sale_items si ON si.sale_id = s.id
GROUP BY 1, 2;
```
