# Huerta

**The till, stock and buying app for three fruit shops in Zaragoza.**

It sells by weight at the counter, keeps selling when the Wi-Fi drops, closes each day to the gram,
and says how many crates to buy for tomorrow, and why.

**[Try the demo: huerta-demo.vercel.app](https://huerta-demo.vercel.app)**, with no account. It is the real app with invented
data, and a key on the PIN screen enters the PIN for you.

[![CI](https://github.com/zainkhan20078-spec/huerta/actions/workflows/ci.yml/badge.svg)](https://github.com/zainkhan20078-spec/huerta/actions/workflows/ci.yml)
[![e2e](https://github.com/zainkhan20078-spec/huerta/actions/workflows/e2e.yml/badge.svg)](https://github.com/zainkhan20078-spec/huerta/actions/workflows/e2e.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE.md)

<p align="center">
  <img src="docs/demo/huerta-demo.gif" width="900" alt="Walkthrough of the demo with English captions. At the Tienda 1 till oranges and apples are weighed and charged; the network drops in the middle of the next sale, the till charges it anyway and sends it when the network returns. Then Tienda 3 closes: a count of what is left, the scale's total, the drawer, which lacks 7,40 euros, and Tienda cerrada. Then the owner's day with the sums and each shop, the new prices to key into the scale of Tienda 3, and the crates to buy for tomorrow, with the sum behind the figure for white grapes.">
</p>
<p align="center"><sub>This is the demo: invented sales and a simulated scale. Huerta is not in use in the shops yet.<br>Also as a <a href="docs/demo/huerta-demo.mp4">video (52 s)</a>.</sub></p>

Huerta is built to run the counter, the stock and the buying for three fruit and vegetable shops
(fruterías). A till on a tablet takes the weight from a scale and records each sale. Every delivery,
sale, transfer between shops and write-off goes into one stock record, so that the owner can check
each day and decide what to buy. Google Gemini reads the supplier invoices, and nothing it reads
reaches a till until the owner has published it.

**How to use it:** the [user guide](docs/GUIDE.md) goes through every screen step by step, and says
what each key and switch does.

**Status:** the demo is online. Huerta itself is not in use in the shops yet, and it has not been tried
with a real scale. It is being prepared to run in the owner's three shops; so far it has only run with
invented data and a scale simulator. [What is verified and what is not](#status).

**Who built it:** Zain Khan, who owns the three shops, set the brief ([docs/SPEC.md](docs/SPEC.md)),
directed the work and checked the running demo. Claude Code, Anthropic's AI coding agent, wrote the
code, tests and docs; the commits credit it as co-author. [How it was built](#how-it-was-built).

## What it does

The screens are in Spanish, the shops' language. Every picture is the demo: invented products,
suppliers and sales.

<p align="center">
  <img src="docs/screenshots/01-start.jpg" width="700" alt="The demo's first screen: the name Huerta, the question ¿Dónde trabajas hoy?, three shops drawn as fruit crates (an orange for Tienda 1, a pomegranate for Tienda 2, borage for Tienda 3) and, below them, the owner's screens: Cierre del día, Compra para mañana, Resumen, and Descarga y precios. A strip at the top says the data are invented.">
</p>

### At the counter

One tablet in each shop.

<p align="center">
  <img src="docs/screenshots/02-till.jpg" width="600" alt="The till of Tienda 1: the weight, 0,500 kg and Estable, at the top, with the keys Venta, Otras tiendas, Merma, Dinero and Cerrar tienda; product cards with their price per kilo; and at the right a ticket of three lines, a total of 2,89 euros, the choice of Efectivo, Tarjeta or Bizum, and the green key Cobrar">
</p>
<p align="center">
  <img src="docs/demo/sell.gif" width="260" alt="Steps in the demo at the Tienda 1 till: 1 kg is put on the scale and Banana is tapped, which adds 1,55 euros; a second tap is refused, saying that Banana is already on the ticket with this weight and offering Añadir otra vez; three taps on a cola add three units, with their offer of two for 2,80 euros; Cobrar then charges 5,85 euros">
  <img src="docs/demo/offline.gif" width="260" alt="Steps on the ticket side of the tablet till: an avocado line of 2,43 euros; the network drops and the till says Sin conexión, nada pendiente; Cobrar still charges it and the till says Sin conexión, 1 venta por enviar; back online it says En línea y al día and Venta guardada">
  <img src="docs/screenshots/08-other-shops.jpg" width="260" alt="Otras tiendas on a phone: for each product the crates and kilos in Tienda 1 and 2, with the word Bajo where less than a crate is left, and s/d for Tienda 3, whose stock is not known; arrows on the other shops ask them for crates">
</p>
<p align="center"><sub><b>Sell by weight</b>, <b>keep selling without Wi-Fi</b> and <b>see the other shops</b>.<br>The moving pictures are steps taken from the demo, at phone width; the Wi-Fi one is the ticket side of a tablet till.</sub></p>

- **Sell by weight.** The weight is shown large, the price of each product per kilo. The first tab,
  *Más vendidos*, holds the best sellers; then Fruta, Verdura, Hortaliza, Secos y otros, Ofertas and
  Todo. *Cobrar* records how the customer paid; Huerta is not connected to a card terminal or to
  Bizum.
- **Keeps selling without Wi-Fi.** A sale is saved on the tablet first and sent in the background.
  The till says *En línea y al día* or *Sin conexión: 1 venta por enviar*; a sale the server rejects
  goes to a list where staff can send it again or drop it.
- **Stock of the other shops and transfers.** *Pedir traspaso* asks another shop for crates, and the
  owner approves or rejects it on the *Resumen* screen or from a Telegram or WhatsApp message.
- **Waste.** *Merma* takes what is thrown away off the stock. Sales never wait for the stock figures,
  so a shop's stock can go below zero until the missing delivery is entered; the day close says so.
- **Packaged goods by the unit.** Drinks, tins, jars and eggs are sold one tap at a time beside what is
  weighed, with offers such as *2 por 2,80 €*, binned and counted by the unit, bought by the case when a shop
  is at its minimum, and added up in units, apart from the kilos.
- **A scale over serial or USB.** The till reads it through the browser's Web Serial API, which not
  every tablet has (an iPad does not). Only the simulator has been used so far.

<p align="center">
  <img src="docs/screenshots/20-packaged.jpg" width="600" alt="The till of Tienda 1 on the tab Envasados: eight packaged goods with their price per unit, the cola marked 2 por 2,80, and on the ticket three colas for 4,30 euros">
</p>

### Closing the day

<p align="center">
  <img src="docs/screenshots/05-day-close.jpg" width="520" align="top" alt="Cierre of Monday 28 December: the kilos of Tienda 1 and 2 add up to the gram; kilos at opening, delivered, sold and thrown away, and what is left; takings of 2.332,86 euros in cash, card, Bizum and the scale of Tienda 3; a row per shop with when it closed and its drawer, Tienda 2 lacking 10,60 euros; and four things to look at">
  <img src="docs/demo/day-close.gif" width="260" align="top" alt="Steps on a phone through the day close of Monday 28 December: the money in cash, card, Bizum and the scale of Tienda 3; the list of things to look at; the row of each shop with when it closed and its drawer; a tap on Tienda 2, where 10,60 euros are missing, opens its evening with the sum of the drawer">
</p>

*Cierre* answers one question: does the day add up? For each shop and product, what there was at
opening, plus deliveries, plus or minus transfers, minus sales and waste, is what should be left,
to the gram. The takings are split into cash, card and Bizum. Under the sums is a list of what needs
a look: takings that do not match the sales, stock below zero (often a delivery nobody entered),
crates unloaded but not yet priced, unusual waste, prices charged that differ from the list, and
products that ran out. When a shop's stock cannot be known, the owner can say that it did not open
that day, or start its stock again from zero. The day can be saved as a CSV file. It speaks for what
was recorded; nobody counts the shelves.

What a drawer once came to stays: if money was missing and a later count or answer made it disappear, the
owner is told once, with the time and what changed it. For a shop that sells on its own scale the owner can add
the lines of its print-out, so that the day counts product by product, and a line charged at the price of
before is named.

### Closing the shop

*Cerrar tienda* is the evening on the shop's own tablet, in one list: what is thrown away, a count of a few
products, the total of a scale that sells on its own, and the money in the drawer, counted by notes and coins against what there
should be. Money taken out during the day, to pay a supplier for example, is noted under *Dinero*. The owner
reads one row per shop in *Cierre*, with the month of each drawer behind it, and the night's message goes
when the last shop has closed, at 22:30 at the latest. A figure nobody knows gives no verdict, never a zero.
The [user guide](docs/GUIDE.md#cerrar-tienda-close-the-shop) goes through an evening.

<p align="center">
  <img src="docs/screenshots/11-closing-list.jpg" width="420" alt="Cerrar tienda on the tablet of Tienda 3: the waste of the day, then the count, the packaged goods, the scale's total and the drawer, still to do, and the green key that leads to the next step">
  <img src="docs/screenshots/16-count.jpg" width="420" alt="Qué queda in Tienda 3: eight products, each with keys from Nada to two crates and Más, one tap each">
  <img src="docs/screenshots/12-scale-total.jpg" width="420" alt="After typing the scale's total the app asks whether it still holds yesterday's sales, and shows what today comes to with each answer">
  <img src="docs/demo/cerrar-tienda.gif" width="260" align="top" alt="Cerrar tienda on a phone in Tienda 3: the list of the evening; a few products are counted with one tap each; the scale's total is typed and the app asks whether it still holds yesterday's sales; the drawer is counted and lacks 7,40 euros; the change is left for tomorrow and the screen says Tienda cerrada">
  <img src="docs/screenshots/14-drawer.jpg" width="560" align="top" alt="Contar el dinero in Tienda 3: opening money, taken, card, Bizum and paid out give what there should be; against what was counted, 7,40 euros are missing">
</p>

**Not tried:** no paper of a real scale has been seen, so which number on it to type is not checked; no
message was really sent; counting the drawer is off until it is switched on, and no price has been keyed into a real scale from the list. Ask the labour adviser
before counting it with staff.

- **Count what is left.** *Qué queda* asks for a few products, one tap each in quarter crates. The count
  becomes the stock, and *Cierre* shows the manager what differs from the record, to the gram, with a key
  to take a wrong count back.

### New prices for a scale that sells on its own

<p align="center">
  <img src="docs/screenshots/17-prices.jpg" width="420" alt="Precios nuevos para la balanza on the tablet of Tienda 3: five products with their scale code, the old price and the new one in large figures, and the key Ya están puestos">
  <img src="docs/screenshots/18-price-lists.jpg" width="420" alt="The manager's list on Descarga y precios: Tienda 3 has not confirmed five prices, with a key to copy the list">
</p>

A price published in Huerta does not reach a scale that sells on its own. That shop's tablet lists what to
key in, with a tick for each and *Ya están puestos* when all are in (packaged goods too, with their offer), and
the manager sees which shop has not confirmed. Huerta changes no scale: *confirmed* means that somebody said so.

### Buying for tomorrow

<p align="center">
  <img src="docs/screenshots/06-buying.jpg" width="520" align="top" alt="Compra for Wednesday 30 December: the crates to buy and their cost against a budget, a count of Tienda 2 that cannot be right with the key Anular, Nochevieja on Thursday and a closed New Year's Day, the list by product and, beside it, the figure for white grapes">
  <img src="docs/demo/buying.gif" width="260" align="top" alt="Steps on a phone through tomorrow's buying list: the money against the budget; a tap on white grapes shows the sum behind their crates, down to the rounding up to whole crates; then, at the market, products are ticked off and the count of crates bought goes up">
</p>

*Compra para mañana* says how many crates of each product to order, and shows the sum behind each
figure: what sold in the last seven days (days the shop was closed do not count against it), the
day of the week (Fridays and Saturdays sell more, Mondays and Tuesdays less), the holidays and
fiestas of Zaragoza and Aragón (white grapes count 3.5 times for New Year's Eve), ten per cent extra,
less what is already in the shops, rounded up to whole crates.

- **Your order.** Change a number and it stays yours, on screen, on paper and in the 04:30 message; the app
  says when newer sales would give another. The order is added up in euros against your budget, at the
  prices of the last purchases.
- **At the market** the list on a phone is ticked off, also without signal.
- **A shop without tickets** is worked out from two closing counts a week or more apart, else from its part
  of the usual order, and the figure then says *Estimado*.
- **It says what it cannot see:** a count that cannot be right, a product too new for its average, a fiesta
  that the usual order does not count.

With a bot set up the same advice reaches the owner by message at 04:30, before the wholesale market. It
never places an order.

### Switches

<p align="center">
  <img src="docs/screenshots/07-switches.jpg" width="700" alt="Funciones: a switch for each shop for the till, cash, card, Bizum, the scale and the simulator; the till is off in Tienda 3, which sells on its own scale">
</p>

*Funciones* switches features on and off, several of them shop by shop: the till itself, each way of
paying, the scale, offers, packaged goods, closing the shop, the count, the scale's total, the price list for a scale, counting the drawer, waste, the other shops' stock, transfers, the buying screen and advice, your written order and its budget,
the day close, the nightly report, the messages, the invoice and crate scans, the last cost and
left-over crates, changing one price, and keeping the price on sale. Switching off what
a till uses asks first and says what will stop. Nothing is deleted, and switching it back on brings
everything back. The server refuses what is off, not only the screen, though a sale already made on
a tablet is always accepted. The PIN, saving sales and the stock record cannot be switched off.

### The owner's other screens

<table>
  <tr>
    <td width="70%" valign="top"><img src="docs/screenshots/10-dashboard.jpg" width="600" alt="Resumen: two requests for crates with the keys Rechazar and Aprobar; last night's closing of the three shops, one line each, Tienda 2 lacking 10,60 euros in its drawer; and today's sales by shop"><br><sub><b>Summary.</b> Transfers to approve and today's sales and margin, shop by shop.</sub></td>
    <td width="30%" valign="top"><img src="docs/screenshots/13-dashboard-phone.jpg" width="220" alt="Resumen on a phone: the menu at the top, two requests for crates with the keys Rechazar and Aprobar, and last night's closing of the three shops"><br><sub>The same on a phone.</sub></td>
  </tr>
  <tr>
    <td colspan="2" valign="top"><img src="docs/screenshots/09-unloading.jpg" width="600" alt="Descarga y precios: lines from a demo supplier invoice waiting to be published, with cost, crates, margin and price per kilo; the cost of kiwi is marked sube 18 % and its price stays 3,65 euros"><br><sub><b>Deliveries and prices.</b> Scanned lines are checked, priced and then published to the three shops.</sub></td>
  </tr>
</table>

- **Deliveries and pricing.** *Escanear facturas*: Gemini reads photos or PDFs of supplier invoices
  into draft lines. *Escanear cajas*: it counts the crates in a photo, matches them to an invoice
  line and asks which shop they were unloaded at. Each draft shows the supplier's cost, the crates
  per shop, a *Revisar* flag when the AI's figures look wrong, a markup % (20 / 35 / 50 presets)
  linked both ways to the price per kilo, and an *OFERTA* switch. *Publicar precios* (or *Publicar
  en las 3 tiendas* where every till is on) sends prices and stock to every till; *Añadir a mano* covers produce without an invoice.
- **IVA per product.** 4, 10 or 21 % with its recargo de equivalencia, in the cost, the margin and
  every report. A new product that is not fruit or vegetables has no price until the owner says its
  rate.
- **Last cost.** A product on sale keeps its price, with the margin beside it. Where the cost has
  moved, the line says by how much (*sube 18 %*) and what it was; the sum behind a price is one tap
  away, and a price below cost says how much is lost a kilo.
- **One price without a delivery.** *Cambiar un precio* sends a new price to the tills and touches
  no stock. A delivery still waiting on another screen cannot overwrite it unseen: that line is not
  published, and both prices are named.
- **Crates left over.** Crates of earlier days that were never unloaded are listed until they are
  unloaded or taken off the list, one by one or all together, without touching the stock.
- **Messages.** With a Telegram or WhatsApp bot set up, transfer requests reach the owner there, to
  approve or reject, and so do the closing report at 21:30 and the buying advice at 04:30.
- **PIN sign-in.** A 4-digit owner PIN opens the owner's screens; the shop PIN pairs a tablet to one
  shop's till for 30 days. Wrong PINs are capped per client and overall.

### For whoever runs it

- **Two demos.** A local one for development and a public one to show the app to people, both
  running the real app on a built-in database with invented data. In the public one each visitor's
  changes stay in their own browser ([docs/PUBLIC_DEMO.md](docs/PUBLIC_DEMO.md)).
- **Health check and runbook.** `GET /api/health` reports whether the database answers and which
  commit is running; [docs/OPERATIONS.md](docs/OPERATIONS.md) covers logs, outages at the till, a
  lost tablet and yearly tasks.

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
  [money.ts](src/lib/money.ts)). Markup and margin are computed on the supplier cost plus each product's
  IVA and recargo de equivalencia (4 + 0,5, 10 + 1,4 or 21 + 5,2 %).
- Fridays and Saturdays count +30 %, Mondays and Tuesdays −15 %, and white grapes 3.5× for
  Nochevieja (§S5.3; [advisor.ts](src/lib/forecast/advisor.ts),
  [calendar migration](supabase/migrations/20261216000100_calendar.sql)).
- Checkout must not block when the Wi-Fi drops (§S6.3; [highlight 1](#engineering-highlights)).
- Counter-grade touch rules: buttons at least 64 px tall, nothing that depends on hover, and
  fixed-width digits so a live weight never jitters (§S6; [Button.tsx](src/components/ui/Button.tsx),
  [WeightDisplay.tsx](src/components/pos/WeightDisplay.tsx)).

Huerta was developed under the working name Fruterías, which the brief still uses; internal
identifiers (IndexedDB and storage keys, the JWT issuer and audiences) keep `fruterias`.

## Architecture

```mermaid
flowchart LR
  subgraph shop ["In each shop"]
    scale["Scale, serial or USB"]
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
  proxy -->|"dashboard, day close, buying, pricing, switches"| actions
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
| Hosting | Vercel, region `fra1`: the public demo. Planned for the shops, with Vercel Cron |
| Tests | Vitest 5.1, PGlite 0.6 (in-process Postgres for SQL tests and the demos), Playwright 1.66 |
| Tooling | Node.js 24, ESLint 10 with `eslint-config-next` |

## Engineering highlights

1. **A sale is saved on the tablet before the ticket clears.** It gets a UUID on the device and is
   written to IndexedDB with strict durability (then localStorage; if neither works, memory, and the
   till shows a warning); the till then sends it in the background. `record_sale` in Postgres is
   idempotent on that UUID, so a retry after a timeout cannot record the sale twice. It also never
   refuses a sale for lack of recorded stock, because an offline ticket must always be recorded.
   ([useCheckout.ts](src/hooks/useCheckout.ts), [sale-store.ts](src/lib/offline/sale-store.ts),
   [record_sale](supabase/migrations/20261229000200_units_tax_prices.sql#L375))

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
   [inventory_snapshot](supabase/migrations/20261229000300_shop_days.sql#L628-L667))

4. **Unloading never loses or invents a gram.** When a supplier line is unloaded across several
   shops, each unloading posts the difference of
   `floor(cumulative crates × total grams / crates bought)` before and after it. A fully unloaded
   line therefore posts exactly the invoiced weight.
   ([apportioning](supabase/migrations/20261229000200_units_tax_prices.sql#L301-L369),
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
- [the day close adds up and agrees with the nightly report, and the buying screen matches the 04:30 advice](e2e/day-close.spec.ts)

<details>
<summary><b>Six more:</b> the sync queue's rules per HTTP status, access rules in the database, whole grams and integer cents, the scale driver, the bot and crons acting once, the demos and the quality gate</summary>

7. **The sync queue acts on what the server actually answered.** No answer, 408, 425, 429 or
   5xx: retry with backoff (2 s, doubling up to 60 s). 401: pause until the PIN is entered again.
   Any other 4xx: move the sale to a *failed* list where staff retry or discard it, so one bad sale
   does not block the ones queued after it. A 2xx counts only if it acknowledges that exact
   `sale_id`, and `navigator.locks` keeps two tabs from sending at the same time.
   ([sale-queue.ts](src/lib/offline/sale-queue.ts), [sale-queue.test.ts](tests/pos/sale-queue.test.ts))

8. **Access rules live in the database, and tests keep them there.** All database functions are
   `SECURITY DEFINER` with an empty `search_path`; only `service_role` may execute the 32 public
   ones, and nobody the private helpers. Row-level security is on for all 20 tables, with 5
   read-only policies for the short-lived Realtime JWT; everything else is denied by default. A SQL
   test suite checks all of this, plus that every foreign key has an index.
   ([security.test.ts](tests/sql/security.test.ts), [DATABASE.md](docs/DATABASE.md))

9. **Whole grams and integer cents, end to end.** The scale parser turns the digit string into
   grams with integer arithmetic, never `parseFloat(x) * 1000` (1.005 × 1000 = 1004.999…). The
   till's money helpers round half-up on integer sub-units, the same way as PostgreSQL's `round()`,
   and `record_sale` recomputes every line total on the server as `round(grams × €/kg / 1000, 2)`.
   ([parse.ts](src/lib/scale/parse.ts), [money.ts](src/lib/money.ts),
   [record_sale](supabase/migrations/20261229000200_units_tax_prices.sql#L375))

10. **A scale driver with no React in it, tested without a device.** It reads the Web Serial byte
    stream, splits it into frames and parses two text formats that weighing scales send; neither has
    been tried with a real scale. It can poll the scale (`W` or ENQ), marks the reading stale after
    2 s of silence, runs port operations one at a time and reconnects to the last USB adapter. A
    product tap is accepted only for a stable, positive, fresh reading of at most 100 kg.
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

12. **Demos that run the real code, and one quality gate.** The local demo runs the app unchanged: a
    route inside the app imitates Supabase's REST and Storage APIs on an in-process Postgres
    (PGlite) built from the real migrations and seed, and answers 404 when `NODE_ENV=production`.
    The [public demo](docs/PUBLIC_DEMO.md) is built with `PUBLIC_DEMO=1`: its own Postgres in
    memory, no database, no keys, and a private copy of the shops for every visitor. CI fails if a
    shop's build contains any of the public demo. `npm run check` runs strict type checking, ESLint with zero
    warnings, the unit and SQL suites, a check that the generated database types are current, and
    `next build` with no environment variables. A pull-request job fails if an existing migration was
    edited, and a separate workflow runs Playwright against the local demo.
    ([postgrest.ts](src/lib/demo/postgrest.ts), [config.ts](src/lib/demo/config.ts),
    [engine.ts](src/lib/public-demo/engine.ts), [ci.yml](.github/workflows/ci.yml),
    [e2e.yml](.github/workflows/e2e.yml))

</details>

## By the numbers

Measured on 29 December 2026 on the development laptop (Windows).

| Measure | Value |
| --- | --- |
| Unit, route and SQL tests (Vitest) | **2,774 tests passed in 224 files; 24 lock tests in 1 more file skipped**, for want of a PostgreSQL server (CI has one) |
| SQL test suites among them, running the real migrations on in-process Postgres | 47 |
| End-to-end tests (Playwright, local demo) | **84 tests in 24 files, plus the sign-in setup steps**, in Microsoft Edge: 83 passed in one run of the whole suite; the one that failed was waiting too little, was fixed and passed with the rest of its file. 6 more, which only run on request, were skipped |
| Public demo tests (Playwright) | **14 tests in 3 files**: 13 passed in the last run; one gave up waiting for a sign-in while the laptop was busy with other work |
| Database | 37 tables; row-level security on all 37, with 6 read policies and everything else denied; 179 SQL functions (55 public, 124 private helpers) |
| `any`, `@ts-ignore`, `@ts-expect-error` in `src/` | 0 |

<details>
<summary>Code size, and how these were measured</summary>

| Measure | Value |
| --- | --- |
| Application code | 50,684 non-blank lines of TypeScript in 506 files (313 `.ts`, 193 `.tsx`) |
| Test code | 42,138 non-blank lines in 293 files, and 2,610 in 18 for the simulations in `tests/load/`, which are started by hand |
| SQL | 11,318 non-blank lines: migrations 10,567, local demo seed 377, public demo 296, local stubs 78 |
| App routes | 10 pages and 17 API route handlers (one of them serves only the local demo) |
| React component files | 166 |
| `eslint-disable` in `src/` | 4 lines, each on a `require()` that keeps the public demo out of a shop's build |

File and line counts are over git-tracked files, from the repository root. "Non-blank" means not
empty and not only whitespace; comment lines are included.

```bash
npm test                                               # Vitest tests and files
git ls-files 'tests/sql/*.test.ts' | wc -l             # SQL suites
npm run test:e2e                                       # local demo (needs .env.local)
PUBLIC_DEMO=1 npm run build && npm run test:demo       # public demo (no .env.local)
git ls-files 'src/*.ts' 'src/*.tsx' | xargs cat | grep -cv '^[[:space:]]*$'
git ls-files 'tests/*' 'e2e/*' ':!tests/load' | xargs cat | grep -cv '^[[:space:]]*$'   # and tests/load
git ls-files 'supabase/*.sql' | xargs cat | grep -cv '^[[:space:]]*$'
cat supabase/migrations/*.sql | grep -oiE '^[[:space:]]*create[[:space:]]+table' | wc -l
cat supabase/migrations/*.sql | grep -ciE 'enable[[:space:]]+row[[:space:]]+level[[:space:]]+security'
cat supabase/migrations/*.sql | grep -oiE '^[[:space:]]*create[[:space:]]+policy' | wc -l
cat supabase/migrations/*.sql | grep -oiE '^[[:space:]]*create[[:space:]]+(or[[:space:]]+replace[[:space:]]+)?function[[:space:]]+public\.[a-z0-9_]+' | awk '{print $NF}' | sort -u | wc -l   # and private\.
git ls-files 'src/app/*' | grep -cE '/page\.tsx$'      # and '/route\.ts$'
git ls-files 'src/components/*.tsx' | wc -l
git grep -nE '@ts-ignore|@ts-expect-error|: *any([^A-Za-z0-9_]|$)|as any([^A-Za-z0-9_]|$)|<any>' -- src | wc -l
git grep -n 'eslint-disable' -- src
```

</details>

## Status

The [public demo](https://huerta-demo.vercel.app) is online. Huerta itself is **not in use in the shops yet**: it is
being prepared to run in the owner's three shops in Zaragoza.

**Verified so far** (on 29 December 2026, on the development laptop where nothing else is said)

- The Vitest suite passes: 2,774 tests in 224 files, including the SQL suites that run the real
  migrations on in-process Postgres. The 24 lock tests in `tests/pg/` need a PostgreSQL server and
  were skipped here; CI runs them.
- The Playwright suite passes against the local demo backend: 84 end-to-end tests, in Microsoft
  Edge (83 in one run, the other fixed and run with its file); 6 more, which only run on request, were skipped. One of them changes a price in a second tab
  while a delivery waits in the first: publishing leaves that line, and the new price stands.
- 13 of the public demo's 14 Playwright tests passed on its production build in the last run; the other timed out
  signing in while the laptop was busy, and had passed on an earlier build of this release.
- `npm run check`, the CI quality gate, passes with no environment file.
- The pictures and walkthroughs on this page were made from the public demo built in production
  mode. Those of the till, the start page, the other shops, the scale's total, the drawer and the day
  close walkthrough are from the previous release.

**Verified on the previous version only** (28 December 2026), not run again since

- The simulations in `tests/load/`: a day of the three shops agreed with an independent record in
  all 35 comparisons, and every screen of the public demo could be drawn on 22 kinds of day.
- The public demo on Vercel: a sale, the day close and the buying list, with no error in the
  browser's console.

**On GitHub:** GitHub Actions runs both workflows ([ci.yml](.github/workflows/ci.yml),
[e2e.yml](.github/workflows/e2e.yml)) on every push to `main` and on every pull request; the CI and
e2e badges at the top show the latest result.

**Not verified yet**

- **A real Supabase project.** The app has never run against one. The Realtime path (1 h JWT,
  `postgres_changes`) is written and unit-tested, but in the demos Realtime is off and the tills
  poll every 8 s instead.
- **A real scale.** Only the simulator has been used. The frame parser and the scale driver are
  covered by unit tests, not yet by hardware. No paper of a scale's day total has been seen either.
- **Closing a shop in a shop.** The evening and the drawer have only run with invented figures.
- **The drawer can still give a wrong difference** until these reconnect: a tablet used without a network
  after somebody answered that it was not used, a tablet that has delivered nothing for seven days, and a card
  payment taken on a tablet that is offline, after the count. **Count after the last customer.**
- **Counts, price lists and written orders in a shop.** They have only run with invented figures: no price has
  been keyed into a real scale from the list, and nobody has bought from the order at a market.
- **Real keys for Gemini, Telegram and Twilio.** Never used. In the demos the invoice and crate
  scans return invented results, and no bot message has been sent.
- **The shops' own installation.** Only the demo is on a server. The shops' system, with its database,
  is not set up on one, so the night's message and the 04:30 one have never run on schedule.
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

The public demo, as strangers would see it, needs no `.env.local` at all (a folder that has one
refuses to build it):

```bash
PUBLIC_DEMO=1 npm run build
node scripts/serve-public-demo.mjs 3200
```

Open <http://localhost:3200>. Its PINs, 1234 for the owner and 5678 for a till, are published on
purpose; a real shop refuses to start with them.

Every npm script, the same `.env.local` written by hand, and the e2e suite:
[docs/SETUP.md](docs/SETUP.md). Where the local demo's data lives and how to reset it:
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
src/components/     ui/ (design-system primitives), product/, pos/ (till), admin/ (owner), demo/
src/hooks/          client hooks: sale queue, checkout, live catalog, scale, mutations
src/lib/            server and shared code: auth, money, scale driver, offline queue, day close,
                    buying, feature switches, AI, bot, reports, the two demo backends
src/proxy.ts        the PIN-session gate in front of pages and APIs
supabase/           migrations (the schema), seed.sql (local demo), demo/ (the public demo's invented
                    shop), local-stubs.sql, config.toml
scripts/            database type generator, demo reset, public-demo build and server, build and
                    calendar checks
design/             the source of the demo's product pictures
tests/              Vitest: unit, route and SQL suites (SQL on PGlite)
e2e/                Playwright: against the local demo, and e2e/public-demo/ for the public one
docs/               the documents below, the screenshots and the walkthroughs (docs/demo/)
.github/workflows/  CI (ci.yml), e2e (e2e.yml) and the weekly look at the holiday calendar (calendar.yml)
```

| Document | For |
| --- | --- |
| [docs/GUIDE.md](docs/GUIDE.md) | Whoever uses the app: every screen, step by step. |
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
