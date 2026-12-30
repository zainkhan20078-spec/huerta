# Automation — owner bot, nightly report, morning buying advisor

Spec §S5. This module sends the owner's interactive transfer approvals (Telegram or
WhatsApp), the 21:30 closing report and the 04:30 buying advice.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/notifications/transfer-request` | PIN session (owner, or staff of the requesting shop) or `Authorization: Bearer $INTERNAL_API_SECRET` | (Re-)send the approve/reject message for a pending transfer. Body `{ "transfer_id": "<uuid>" }` |
| `POST /api/webhooks/bot` | Telegram `X-Telegram-Bot-Api-Secret-Token` / Twilio `X-Twilio-Signature` | Owner taps **✅ Aprobar** / **❌ Rechazar** → `approve_stock_transfer` / `reject_stock_transfer` |
| `GET /api/cron/nightly-report` | `Bearer $CRON_SECRET` or `Bearer $INTERNAL_API_SECRET` | Closing report (21:30 Madrid) |
| `GET /api/cron/morning-forecast` | `Bearer $CRON_SECRET` or `Bearer $INTERNAL_API_SECRET` | Buying advice (04:30 Madrid) |

The POS calls `notifyTransferRequest(transferId)` (`src/lib/notifications/transfer.ts`) directly
right after inserting the pending transfer; the HTTP endpoint is for re-sends and n8n.

---

## 1. Environment variables

| Variable | Required for | Notes |
|---|---|---|
| `BOT_PROVIDER` | all bot messages | `telegram` (default) or `whatsapp` |
| `BOT_LOCALE` | all bot messages | `es` (default) or `en`. `en` reproduces the spec's English wording exactly ("Transfer approved. Shop 1 and Shop 3 inventories updated.") |
| `TELEGRAM_BOT_TOKEN` | Telegram | From @BotFather |
| `TELEGRAM_OWNER_CHAT_ID` | Telegram | Numeric chat id of the owner (only this chat may approve) |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram | 16–256 chars of `A-Z a-z 0-9 _ -`; sent back by Telegram in every webhook call |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | WhatsApp | Twilio console → Account info |
| `TWILIO_WHATSAPP_FROM` | WhatsApp | `whatsapp:+14155238886` (sandbox) or your approved sender |
| `OWNER_WHATSAPP_TO` | WhatsApp | `whatsapp:+34…` — only this number may approve |
| `TWILIO_TRANSFER_CONTENT_SID` | WhatsApp (optional) | `HX…` Content template with quick-reply buttons (§3.3). Without it the owner types `APROBAR <código>` |
| `PUBLIC_BASE_URL` | WhatsApp | Exact public origin Twilio calls, e.g. `https://huerta.example.es` (used to verify signatures) |
| `CRON_SECRET` | crons (required) | ≥ 16 chars. Vercel sends it automatically as `Authorization: Bearer …`. Without it the crons answer 503 `NOT_CONFIGURED` |
| `INTERNAL_API_SECRET` | n8n (optional) | ≥ 16 chars. Lets machine callers use the cron and notification endpoints |

Generate secrets with `openssl rand -base64 32 | tr -d '/+=' | cut -c1-40`.
A production server does not start without the variables of the selected `BOT_PROVIDER`
(`assertProductionEnv`, docs/DEPLOYMENT.md). Elsewhere (development, demo), when they are missing,
transfers are still created and their `notification` reads
`{ delivered: false, channel: "none", error: "NOT_CONFIGURED" }`, and the crons answer **503**
`NOT_CONFIGURED`, so a run without a channel shows as failed instead of a silent success.

---

## 2. Telegram

1. **Create the bot.** In Telegram open **@BotFather** → `/newbot` → choose a name and a
   username ending in `bot`. Copy the token into `TELEGRAM_BOT_TOKEN`.
2. **Get the owner's chat id.** From the owner's phone open the bot and send `hola`. Then (before a
   webhook is set, `getUpdates` does not work while one is active):
   ```bash
   curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getUpdates" | jq '.result[].message.chat.id'
   ```
   Put that number in `TELEGRAM_OWNER_CHAT_ID`. (If a webhook already exists, run
   `deleteWebhook` first, or ask @userinfobot.)
3. **Deploy** with all Telegram variables set, then **register the webhook** with the secret token
   and only the update types we handle:
   ```bash
   curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
     -H 'content-type: application/json' \
     -d "{\"url\":\"https://YOUR-APP.vercel.app/api/webhooks/bot\",
          \"secret_token\":\"$TELEGRAM_WEBHOOK_SECRET\",
          \"allowed_updates\":[\"callback_query\",\"message\"],
          \"drop_pending_updates\":true}"
   curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo"
   ```
4. Test: `POST /api/notifications/transfer-request` for a pending transfer (see §6). The owner
   receives the request with the two buttons; tapping **✅ Aprobar** shows a toast, edits the
   request (buttons removed, "✅ Aprobado" appended) and posts
   "Traspaso aprobado. Stock de Shop 1 y Shop 3 actualizado.".

Behaviour details:
- Anyone other than `TELEGRAM_OWNER_CHAT_ID` (matched against `from.id` or `chat.id`) gets a
  "No autorizado" toast and nothing happens.
- Every update is de-duplicated with `claim_webhook_event('telegram', update_id)`; the approve RPC
  is itself idempotent (`already_resolved`), so a second tap never moves stock twice and never
  re-posts the approval message.
- The handler always answers **200** after the secret check (Telegram retries non-2xx forever).
- Free-text messages from the owner get a short help text; strangers are ignored.

---

## 3. Twilio WhatsApp

### 3.1 Sandbox (testing)
1. Twilio console → **Messaging → Try it out → Send a WhatsApp message**. From the owner's phone
   send the `join <code>` message shown there to `+1 415 523 8886`.
2. Set `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`, `OWNER_WHATSAPP_TO=whatsapp:+34XXXXXXXXX`,
   `BOT_PROVIDER=whatsapp`.

### 3.2 Inbound webhook
Sandbox settings (or your sender's configuration) → **When a message comes in**:
`https://YOUR-APP.vercel.app/api/webhooks/bot`, method **POST**.
`PUBLIC_BASE_URL` must be exactly the origin of that URL (scheme + host, no trailing path): the
`X-Twilio-Signature` HMAC is computed over the full URL Twilio called, so a mismatch (http vs https,
preview domain vs production domain) makes every message fail with 403.

The webhook replies with TwiML (`<Response><Message>…</Message></Response>`). Accepted actions:
- quick-reply button payloads `approve:<uuid>` / `reject:<uuid>` (Content template, §3.3);
- typed text `APROBAR 1a2b3c4d` / `RECHAZAR 1a2b3c4d` (also `APPROVE`/`REJECT`), where the code is
  the first 8 hex characters of the transfer id shown as "Ref." in every request. If two pending
  transfers share the code the bot asks for more characters (e.g. `APROBAR 1a2b3c4d-5e`).
Only `OWNER_WHATSAPP_TO` may act; messages are de-duplicated by `MessageSid`.

### 3.3 Content template with quick replies (recommended)
Twilio console → **Messaging → Content Template Builder → Create new**:
- Name `huerta_transfer_request`, language Spanish, type **Quick reply**.
- Body: `{{1}}` (sample: `Shop 1 pide 2 cajas de Tomate Daniela a Shop 3 (≈ 20,000 kg · Stock en Shop 3: 5,0 cajas (50,000 kg))`).
- Buttons:
  | Title | ID |
  |---|---|
  | `✅ Aprobar` | `approve:{{2}}` |
  | `❌ Rechazar` | `reject:{{2}}` |
- Sample for `{{2}}`: any UUID.

Copy the `HX…` SID into `TWILIO_TRANSFER_CONTENT_SID`. The app sends
`ContentVariables={"1": <one-line summary>, "2": <transfer uuid>}`.
Without the template the request is sent as plain text ending with
"Responde APROBAR 1a2b3c4d o RECHAZAR 1a2b3c4d".

**24-hour window:** WhatsApp only allows free-form and non-approved templates within 24 h of the
owner's last message. For production, submit the template for WhatsApp approval (category
*Utility*) or have the owner message the number daily (e.g. replying to the morning advice).

---

## 4. Vercel Cron

`vercel.json` schedules each job **twice in UTC** because Vercel Cron has no time zones:

| Job | UTC schedules | Madrid (winter CET / summer CEST) |
|---|---|---|
| nightly-report | `30 19 * * *`, `30 20 * * *`, `30 21 * * *` | 20:30 / **21:30** / **22:30** — **21:30** / **22:30** / 23:30 |
| morning-forecast | `30 2 * * *`, `30 3 * * *` | 03:30 / **04:30** — **04:30** / 05:30 |

The morning handler proceeds only when the **Madrid local hour** is 4; the other invocation answers
`200 {"skipped":"OUTSIDE_WINDOW"}`.

The night's message goes **when the last shop has closed**, not before 21:30 and at the latest at 22:30;
where no shop closes with the tablet, at 21:30. The 21:30 call answers `{"skipped":"WAITING"}` while a
shop that is expected to close has not, and every closing that reaches the server after 21:30 sends it if
it was the last. The 22:30 call sends what is still waiting. A shop that closes after the message gets one
short message; after midnight the 04:30 message tells the rest.

`try_start_cron_run(job, date)` claims the Madrid day: duplicate deliveries answer
`{"skipped":"ALREADY_RAN"}`. Every claimed run ends with
`finish_cron_run(job, date, 'ok' | 'error', details)` — check the `cron_runs` table.

- Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is set.
- **Hobby plan caveat:** each cron runs once a day and only with *hourly* precision (a `30 19` job
  may fire anywhere between 19:00 and 19:59 UTC). A night call that fires before 21:30 in Madrid does
  nothing, and one that fires before 22:30 waits for shops that are still open: with Hobby a message can
  then be left until a shop closes, or until the 04:30 message tells it. Use Pro (per-minute precision)
  or n8n (§5) if the message must go out by 22:30.
- A failed send (provider error) answers **502** `DELIVERY_FAILED` with
  `details: { job, date, channel, delivery_error }` and records `status='error'`. `try_start_cron_run`
  lets an `error` run be claimed again, so a manual call during the same Madrid hour retries it;
  at any other hour re-send with `?force=1`. A run stuck in `running` for 30 min is also re-claimable.
- Endpoints run on Node.js with `maxDuration = 60`, through `route()` (errors use the JSON envelope).

---

## 5. n8n alternative

1. **Schedule Trigger** node: set the workflow time zone to `Europe/Madrid`; rules 21:30, **22:30** and
   04:30 daily. The 22:30 rule is new with "Cerrar tienda": an existing workflow needs it added by hand.
2. **HTTP Request** node: method `GET`, URL
   `https://YOUR-APP.vercel.app/api/cron/nightly-report` (or `/morning-forecast`);
   Authentication → *Generic credential* → **Header Auth**: name `Authorization`, value
   `Bearer <INTERNAL_API_SECRET>`.
3. Scheduled in Madrid time, the time window is met and `cron_runs` de-duplicates n8n retries.
   Add `?force=1` only for manual re-sends or schedules outside 21:30 to 23:59 and the 04:xx hour:
   `force` skips the hour guard **and** the de-dup claim (and does not write `cron_runs`).
4. Re-sending a transfer request from n8n: `POST /api/notifications/transfer-request` with the same
   Bearer header and JSON `{ "transfer_id": "<uuid>" }`. Responses: `200 {delivered, channel, error?}`
   (`error: "NOT_CONFIGURED"` when no bot is set up), `502` with the same body when Telegram/Twilio
   failed, `404 TRANSFER_NOT_FOUND`, `409 TRANSFER_NOT_PENDING` (already resolved), `500 NOTIFY_FAILED`.

If you use n8n instead of Vercel Cron, delete the `crons` block from `vercel.json`.

---

## 6. Testing

Dry runs compute everything and return the message text without sending or claiming, at any hour:

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://YOUR-APP.vercel.app/api/cron/nightly-report?dry_run=1&date=2026-12-16" | jq -r .text
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://YOUR-APP.vercel.app/api/cron/morning-forecast?dry_run=1&date=2025-12-28" | jq '.forecast.alerts[] | {product_name, recommended_crates, baseline_crates, reasons}'
```

Force a real send now (manual re-send): add `&force=1` instead of `&dry_run=1`.

Re-send a transfer request:
```bash
curl -s -X POST -H "Authorization: Bearer $INTERNAL_API_SECRET" -H 'content-type: application/json' \
  -d '{"transfer_id":"<uuid>"}' https://YOUR-APP.vercel.app/api/notifications/transfer-request
```

Simulate a Telegram button tap (local dev):
```bash
curl -s -X POST http://localhost:3000/api/webhooks/bot \
  -H "X-Telegram-Bot-Api-Secret-Token: $TELEGRAM_WEBHOOK_SECRET" -H 'content-type: application/json' \
  -d '{"update_id":1,"callback_query":{"id":"x","from":{"id":'"$TELEGRAM_OWNER_CHAT_ID"'},
       "message":{"message_id":1,"chat":{"id":'"$TELEGRAM_OWNER_CHAT_ID"'},"text":"test"},
       "data":"approve:<uuid>"}}'
```
(The toast/edit calls fail for a fake callback id; that is logged and the approval still happens.)
For real end-to-end tests against a local server expose it with a tunnel and point `setWebhook` /
the Twilio webhook at the tunnel URL (and `PUBLIC_BASE_URL` at the tunnel origin).

Unit tests: `npx vitest run tests/automation` (`forecast-calendar.test.ts` runs the production
calendar migration in PGlite and checks the advisor against the real `v_calendar_events` rows).

---

## 7. What the messages contain

**Transfer request** (Telegram, `es`):
```
Shop 1 pide 2 cajas de Tomate Daniela a Shop 3          (bold)
≈ 20,000 kg · Stock en Shop 3: 5,0 cajas (50,000 kg)
Ref. 1a2b3c4d
[ ✅ Aprobar ] [ ❌ Rechazar ]
```
A warning line is added when the source shop has less stock on record than requested.

Since "Cerrar tienda" the night's message also tells, for each shop, whether it has closed
("sin cerrar" if not), what its drawer says where it is counted, and which steps are missing; a shop
without sales by product is named as such. No message of this app has yet been really sent.

**Nightly report** (`shop_day_sales`, `product_day_sales`, `daily_spoilage`, `closing_overview` for what was thrown
away by unit, `daily_price_mismatches`, and `v_shop_live_inventory` for the products sold that day only):
title `Cierre dd/mm/yyyy`; one monospaced block per product sold with kg (3 decimals = exact grams)
and € for Shop 1 / Shop 2 / Shop 3, `Total 3 tiendas`, and the unsold stock (kg + crates); then per
shop revenue, gross margin € and %, tickets and average basket; then combined totals; then, only when
something was written off that day, a **Merma** section (`Spoilage` in `en`): one block per shop with
each product and the kg or units written off, whatever is switched off since. The
Merma section is also sent on a day without sales. Last, only when a line was charged at another price
than the list price, **Precios distintos a la lista**: one block per shop with product, sold price, list
price and number of lines. A sale that reaches the server after the report was sent is not reported.
- **A shop's money, tickets and margin** are its row of `shop_day_sales`, the one Resumen, Cierre and the first lines
  of the message have: tickets and scale together. A scale whose products were typed in is in every block; it does not
  say how many tickets it had, so they are `s/d` and the total names the shops whose tickets it adds. Of a day with only
  a scale's total the money is given with "Sin datos de ventas por producto", and it is in no product.
  `tests/sql/figures-agree.test.ts` compares all of it with Resumen, Cierre, its CSV files and Compra.
- **What is not known** is never a 0. A shop whose till is off (or was for part of the day) with no ticket reads
  "Sin caja: no se sabe lo que vendió" (with its till on: "Sin datos de ventas") and the total names the shops it adds up; with tickets on a day the till
  was switched halfway, a note says sales are missing. Unsold stock adds up only the shops whose stock is known
  (`stock_currency`, rule R2) and says which ("Sin vender (Tienda 1 y Tienda 3)", or `s/d`).
- **Cost and margin** are on the supplier cost plus IVA + recargo de equivalencia (×1.045,
  [DATABASE.md §1](DATABASE.md#1-entities)).
- **Gross margin €** per shop is the figure of `shop_day_sales` (weighed and packaged goods, each at its own
  cost, rounded once per day and shop), not a sum of per-product rounded margins; the combined margin is the sum of the per-shop
  margins shown above it.
- **Margin %** = margin / revenue of the lines **with** a known cost, both unrounded from
  `shop_day_sales` and rounded once (`src/lib/margin.ts`, shared with Resumen and Cierre). Lines
  without a cost snapshot are counted and shown ("2 líneas sin coste (fuera del margen)"), and a shop
  with no costed line shows `s/d` instead of a misleading percentage.
- **Unsold stock** is read from `v_shop_live_inventory` filtered to the sold product ids, in chunks of
  100 ids, ordered by `(product_id, shop_id)` and paginated with an exact count (`range` pages of
  1000 rows), so PostgREST's silent `max_rows` truncation can never drop rows.

**Morning advice** (`adviceFor` in `src/lib/forecast/advice.ts`, over `v_calendar_events` in `[D, D+4]`):
```
avg      = grams_sold_7d / max(1, open_days_7d)
expected = avg × weekday factor (Fri/Sat 1.30, Mon/Tue 0.85, else 1.00) × fiesta multiplier
recommended_grams  = max(0, ceil(expected × 1.10 − current_stock_grams)) + usual_part_grams
recommended_crates = ceil(recommended_grams / default_crate_weight_grams)
baseline = configured (purchase_baselines) ?? round(historical) ?? none
```
Events are read from the **`v_calendar_events` view, never the `calendar_events` table**: the view
resolves `affected_product_patterns` (e.g. `'Nochevieja – uvas'` → `{uva%blanca%}`) into
`affected_product_ids` and omits a product-targeted row that matches no product, so "no ids and no
categories" always means "applies to everything". (Read from the table, the pattern-only
`Nochevieja – uvas` row would multiply **every** product by 3.5 on 31/12.)
The fiesta multiplier is the highest `demand_multiplier` of the events in the next 4 days that apply
to the product (product listed, category listed, or both lists empty), including closures (pre-closure
rush). A winner of exactly 1.00 is neutral (no reason shown); a lone demand-reducing event (< 1.00)
is applied and explained as `menos ventas por X en N días` / `X slowdown in N days`.
A line is sent when `|recommended − baseline| ≥ max(2, ceil(15 % × baseline))`, when a fiesta
applies, or (info) when there is no baseline and something should be bought. Lines are sorted by the
size of the change, capped at 25 (`+N más`). Examples (`en`):
`Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday`,
`Buy 95 crates of Uva Blanca — Nochevieja spike in 3 days`.
If a `shops_closed` event falls on D itself the advice is just "Hoy cerrado (…)".
Every `shops_closed` day in (D, D+4] is announced under the title, whatever its multiplier (a plain
closure at 1.00 too, which changes no quantity), one line per run of consecutive days so the owner buys
ahead: `Cerrado el jueves y viernes (Jueves Santo, Viernes Santo): compra para 2 días más` when the run
starts tomorrow, `Cerrado el sábado (San Jorge) en 3 días` otherwise (`upcomingClosures`, `closureNotices`).

**What the sums are made of.** The message and the buying screen (`/admin/compra`) ask the same function
with the same reads (`readAdvice`), so for the same moment they give the same number
(`tests/sql/purchase.test.ts` compares them over dates, hours and switched tills). It works shop by shop,
from each shop's own tickets and stock, because a sum over the three cannot tell a shop that sold nothing
from one whose sales nobody wrote down:

- **The week** is the last 7 days that are over. Today enters it at closing (21:30); until then the same
  weekday of last week stands in its place. Half a day counted as a whole one made the list for tomorrow too
  low until closing.
- **A shop's average** is over its days with tickets, without those on which its till was switched halfway
  (off for over an hour between 06:00 and 21:30, `src/lib/till-days.ts`). It needs 4 such days, or all the
  days it opened.
- **A shop with fewer** (its till is off, or has just been switched on) gets its part of the usual order
  instead (`usual_part_grams`): by what each shop received in 14 days, or in equal parts when some shop's
  deliveries are not written down. No factor and no stock apply to it. The message says so: `Faltan ventas
  por producto de la Tienda 3: va con su parte de tu pedido habitual, y su stock no se resta.` When no shop
  has enough, the advice is the usual order itself, listed product by product, and it names the fiestas ahead
  that a usual order does not count.
- **Stock** is taken off only where it is known (`src/lib/stock-currency.ts`). Otherwise the message says
  `No se sabe el stock de la Tienda 3: no se resta, así que puede sobrar.` The owner puts that right in
  *Cierre*: "No abrió ese día" or "Empezar el stock de cero".

Asked before closing for a later day, the stock is the one expected at closing (`closing-stock.ts`):
```
in each shop:  still_to_sell = max(0, its expected demand of today − grams it has sold so far today)
               will_be_gone  = min(max(0, its stock), still_to_sell)
current_stock_grams = stock now − the will_be_gone of the shops counted on that day
```
A shop's expected demand is the formula above over its own week. A shop that rests on the day bought for
counts for nothing: neither its stock nor what it still sells today. A shop with sales today is open today,
whatever its days off, a mark of the owner or the calendar say. Without this step the morning's delivery
would count as if nothing more were sold that day, and the list would come out almost empty. From 21:30
nothing is still to sell, and the list is the next morning's message to the gram.

All factors are evaluated with exact integer arithmetic, so the result never rounds up a floating-point
artefact. The JSON response contains every computed field per product.
