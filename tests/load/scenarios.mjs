// The HTTP side of the simulation: shop staff, owner, browsers, burst, wrong PINs.
import { check, Client, healthy, latencyTable, lineCents, newIp, note, pick, pool, rand, samples, sleep, table, toCents, uuid } from "./lib.mjs";

const SHOPS = [1, 2, 3];

/** What this run sent and expects the database to hold. */
export function newBook() {
  return { sales: new Map(), spoilage: new Map(), transfers: new Map(), publishedLines: new Set(), duplicateSends: 0, saleIdsRejected: new Set() };
}

export async function baseline() {
  return { sales: await table("sales"), ledger: await table("inventory_ledger"), transfers: await table("stock_transfers") };
}

/** Compiles the pages (so action ids exist) and signs everybody in. */
export async function signIn(env, tillsPerShop = 3) {
  const owner = new Client();
  await owner.request("page /login", "/login");
  const granted = await owner.login(env.OWNER_PIN, "/admin");
  check("owner signs in", granted.ok, granted.error?.code);
  for (const page of ["/admin", "/admin/unloading"]) await owner.request(`page ${page}`, page);
  const tills = [];
  for (const shop of SHOPS) {
    for (let i = 0; i < tillsPerShop; i++) {
      const till = new Client();
      till.shop = shop;
      const r = await till.login(env.STAFF_PIN, `/pos/${shop}`);
      if (!r.ok) throw new Error(`till login failed: ${r.error.code}`);
      tills.push(till);
    }
  }
  return { owner, tills };
}

async function catalogue(client) {
  const res = await client.request("GET /api/pos/inventory", "/api/pos/inventory");
  if (res.status !== 200) return null;
  return res.json;
}

function makeSale(shop, products, soldAt = new Date()) {
  const items = Array.from({ length: rand(1, 4) }, () => {
    const p = pick(products);
    return { product_id: p.id, grams_sold: rand(50, 2500), price_per_kg: p.current_retail_price_per_kg };
  });
  return { sale_id: uuid(), shop_id: shop, payment_method: Math.random() < 0.6 ? "cash" : "card", items, sold_at: soldAt.toISOString(), device_id: `sim-${shop}` };
}

const saleCents = (sale) => sale.items.reduce((sum, i) => sum + lineCents(i.grams_sold, toCents(i.price_per_kg)), 0);

async function sendSale(book, till, sale, label = "POST /api/pos/sales") {
  const res = await till.post(label, "/api/pos/sales", sale);
  const entry = book.sales.get(sale.sale_id) ?? { sale, acks: [], sends: 0 };
  entry.sends += 1;
  book.sales.set(sale.sale_id, entry);
  if (res.status === 200) entry.acks.push(res.json);
  return res;
}

async function cashier(book, till, count) {
  let view = await catalogue(till);
  for (let i = 0; i < count; i++) {
    if (i % 8 === 0) view = (await catalogue(till)) ?? view;
    const sale = makeSale(till.shop, view.products);
    const roll = Math.random();
    if (roll < 0.15) {
      // Double send at the same instant (double tap, two tabs).
      book.duplicateSends += 1;
      await Promise.all([sendSale(book, till, sale), sendSale(book, till, sale)]);
    } else {
      await sendSale(book, till, sale);
      if (roll < 0.25) {
        // Acknowledgement "lost": the queue resends later.
        book.duplicateSends += 1;
        await sleep(rand(20, 200));
        await sendSale(book, till, sale);
      }
    }
    await sleep(rand(10, 120));
  }
}

/** A till with no network: sales pile up with their own sold_at, then drain oldest first. */
async function offlineTill(book, till, count, offlineMs) {
  const view = await catalogue(till);
  const queue = Array.from({ length: count }, (_, i) => makeSale(till.shop, view.products, new Date(Date.now() - (count - i) * 60_000)));
  await sleep(offlineMs); // prices change meanwhile; the queued sales keep theirs
  for (const sale of queue) await sendSale(book, till, sale);
  // A second tab flushing the same queue.
  book.duplicateSends += queue.length;
  await pool(5, queue.map((sale) => () => sendSale(book, till, sale)));
}

async function spoilageStaff(book, till, count) {
  const view = await catalogue(till);
  for (let i = 0; i < count; i++) {
    const body = { event_id: uuid(), shop_id: till.shop, product_id: pick(view.products).id, grams: rand(50, 900), note: "sim" };
    const send = () => till.post("POST /api/pos/spoilage", "/api/pos/spoilage", body);
    const answers = i % 2 === 0 ? await Promise.all([send(), send(), send()]) : [await send(), await send()];
    book.spoilage.set(body.event_id, { body, statuses: answers.map((a) => a.status) });
    await sleep(rand(30, 200));
  }
}

async function transferStaff(book, till, count) {
  const view = await catalogue(till);
  for (let i = 0; i < count; i++) {
    const body = { from_shop_id: pick(SHOPS.filter((s) => s !== till.shop)), to_shop_id: till.shop, product_id: view.products[i].id, crates_requested: rand(2, 3) };
    const send = () => till.post("POST /api/pos/transfers", "/api/pos/transfers", body);
    const answers = await Promise.all([send(), send(), send()]); // triple tap
    const ids = new Set(answers.map((a) => a.json?.transfer?.id));
    book.transfers.set([...ids][0], { body, ids: ids.size, created: answers.filter((a) => a.status === 201).length, statuses: answers.map((a) => a.status) });
    await sleep(rand(50, 300));
  }
}

/** The owner resolves whatever is pending: double approvals and approve/reject races. */
async function approver(book, owner, stop) {
  const decisions = new Map();
  let n = 0;
  for (;;) {
    const done = stop.done;
    const pending = [...book.transfers.keys()].filter((id) => id && !decisions.has(id));
    for (const id of pending) {
      const kind = n++ % 3;
      const call = (name) => owner.action(`action ${name}`, name, "/admin", { transfer_id: id });
      const results =
        kind === 0
          ? await Promise.all([call("approveTransfer"), call("approveTransfer"), call("approveTransfer")])
          : kind === 1
            ? await Promise.all([call("approveTransfer"), call("rejectTransfer")])
            : await Promise.all([call("rejectTransfer"), call("rejectTransfer")]);
      decisions.set(id, { kind, results });
    }
    if (done && pending.length === 0) return decisions;
    await sleep(150);
  }
}

const manualItem = (name, price, crates) => ({
  product_name: name,
  category_bracket: "Fruta",
  cost_per_kg: 1,
  total_weight_kg: 5 * (crates[1] + crates[2] + crates[3]),
  crate_weight_kg: 5,
  crates_by_shop: { 1: crates[1], 2: crates[2], 3: crates[3] },
  markup_percent: Math.round((price - 1) * 10000) / 100,
  final_retail_price_per_kg: price,
  is_promo: false,
  supplier_name: null,
});

/** Publishes new prices (and stock) while the tills sell, each publish sent twice at once. */
async function publisher(book, owner, rounds) {
  const results = [];
  for (let i = 0; i < rounds; i++) {
    const price = 1.5 + i / 10;
    const added = await owner.action("action createManualItem", "createManualItem", "/admin/unloading", manualItem("Producto Sim", price, { 1: 1, 2: 1, 3: 1 }));
    if (!added.ok) {
      results.push({ added });
      continue;
    }
    const payload = { items: [{ invoice_line_id: added.data.invoice_line_id, markup_percent: 50, final_retail_price_per_kg: price, is_promo: i % 2 === 0 }] };
    const call = () => owner.action("action publishDrafts", "publishDrafts", "/admin/unloading", payload);
    const [a, b] = await Promise.all([call(), call()]);
    book.publishedLines.add(added.data.invoice_line_id);
    results.push({ added, a, b, price });
    await sleep(500);
  }
  return results;
}

/** People looking at screens. */
async function browser(client, pages, inventoryReads, stop) {
  while (!stop.done) {
    for (const page of pages) await client.request(`page ${page}`, page);
    for (let i = 0; i < inventoryReads; i++) {
      await catalogue(client);
      await sleep(rand(200, 800));
    }
  }
}

export async function mixedDay(book, { owner, tills }) {
  const stop = { done: false };
  const byShop = (shop) => tills.filter((t) => t.shop === shop);
  const watchers = [
    browser(tills[0], ["/pos/1"], 3, stop),
    browser(tills[3], ["/pos/2"], 3, stop),
    browser(tills[6], ["/pos/3"], 3, stop),
    browser(owner, ["/admin", "/admin/unloading"], 1, stop),
  ];
  const approvals = approver(book, owner, stop);
  const published = publisher(book, owner, 8);
  const work = [];
  for (const shop of SHOPS) {
    const [a, b, c] = byShop(shop);
    work.push(cashier(book, a, 60), cashier(book, b, 60), offlineTill(book, c, 30, 4000), spoilageStaff(book, a, 8), transferStaff(book, b, 6));
  }
  await Promise.all(work);
  const publishResults = await published;
  stop.done = true;
  const decisions = await approvals;
  await Promise.all(watchers);
  return { decisions, publishResults };
}

/** Hostile or unlucky requests: wrong shop, reused ids, forged sessions, over-allocation. */
export async function edgeCases(book, { owner, tills }) {
  const [t1, , , t2] = tills;
  const view = await catalogue(t1);

  const sale = makeSale(1, view.products);
  await sendSale(book, t1, sale);
  const otherShop = await t2.post("POST /api/pos/sales", "/api/pos/sales", { ...sale, shop_id: 2 });
  check("same sale id from another shop is refused", otherShop.status === 409, `HTTP ${otherShop.status}`);
  const changed = await t1.post("POST /api/pos/sales", "/api/pos/sales", { ...sale, items: [{ ...sale.items[0], grams_sold: 99_000 }] });
  check("same sale id with different lines does not record twice", changed.json?.duplicate === true && toCents(changed.json.total_amount) === saleCents(sale), `HTTP ${changed.status}`);

  const crossShop = await t2.post("POST /api/pos/sales", "/api/pos/sales", makeSale(1, view.products));
  check("staff cannot sell for another shop", crossShop.status === 403, `HTTP ${crossShop.status}`);
  const anonymous = await new Client().post("POST /api/pos/sales", "/api/pos/sales", makeSale(1, view.products));
  check("no session, no sale", anonymous.status === 401, `HTTP ${anonymous.status}`);
  const held = await t1.post("POST /api/pos/transfers", "/api/pos/transfers", { from_shop_id: 2, to_shop_id: 1, product_id: view.products[0].id, crates_requested: 3 });
  const heldId = held.json.transfer.id;
  book.transfers.set(heldId, { body: {}, ids: 1, created: 1, statuses: [held.status] });
  for (const page of ["/admin", "/pos/1"]) await t1.action("action approveTransfer (staff)", "approveTransfer", page, { transfer_id: heldId });
  const stillPending = (await table("stock_transfers")).find((t) => t.id === heldId)?.status;
  check("staff cannot approve a transfer", stillPending === "pending", `transfer is ${stillPending} after the attempts`);

  const cheap = makeSale(1, view.products);
  cheap.items = [{ ...cheap.items[0], price_per_kg: 0 }];
  const free = await sendSale(book, t1, cheap);
  if (free.status === 200) note("a signed-in till can post a sale at 0,00 EUR/kg: the server takes the client's price (needed for offline sales; no bound check against the catalogue)");

  const spoil = { event_id: uuid(), shop_id: 1, product_id: view.products[0].id, grams: 100 };
  const first = await t1.post("POST /api/pos/spoilage", "/api/pos/spoilage", spoil);
  const conflicting = await t1.post("POST /api/pos/spoilage", "/api/pos/spoilage", { ...spoil, grams: 200 });
  book.spoilage.set(spoil.event_id, { body: spoil, statuses: [first.status] });
  check("reused merma id with another weight is refused", conflicting.status === 409, `HTTP ${conflicting.status}`);

  // Seed draft factura: many simultaneous "assign to shop" taps must never over-allocate.
  const lines = await table("invoice_lines");
  const draft = lines.find((l) => l.status === "draft" && l.crates_bought - l.crates_unloaded >= 2);
  if (!draft) note("no seed draft line with crates left: over-allocation not exercised");
  else {
    const left = draft.crates_bought - draft.crates_unloaded;
    const taps = await Promise.all(
      Array.from({ length: left + 6 }, (_, i) =>
        owner.action("action confirmUnloading", "confirmUnloading", "/admin/unloading", {
          invoice_line_id: draft.id,
          shop_id: (i % 3) + 1,
          confirmed_crates: 1,
          ai_detected_crates: null,
          photo_url: null,
          product_image_url: null,
        }),
      ),
    );
    const after = (await table("invoice_lines")).find((l) => l.id === draft.id);
    check("simultaneous crate assignments never exceed the crates bought", after.crates_unloaded === after.crates_bought && taps.filter((t) => t.ok).length === left, `${taps.length} taps, ${left} crates free, ${taps.filter((t) => t.ok).length} accepted`);
  }

  // Does the server itself deduplicate a repeated "Añadir" (lost response, double submit)?
  const item = manualItem("Producto Doble", 2, { 1: 1, 2: 0, 3: 0 });
  const twice = await Promise.all([0, 1].map(() => owner.action("action createManualItem", "createManualItem", "/admin/unloading", item)));
  const distinct = new Set(twice.filter((r) => r.ok).map((r) => r.data.invoice_line_id)).size;
  if (distinct > 1) note(`createManualItem sent twice at once created ${distinct} draft lines (no server-side idempotency key; only the screen's disabled button prevents it)`);

  // Over-ask a transfer beyond the source shop's stock, then approve it.
  const before = (await catalogue(t1)).inventory;
  const candidate = view.products.find((p) => {
    const have = before.find((r) => r.shop_id === 3 && r.product_id === p.id)?.remaining_grams ?? 0;
    return have > 0 && have < 30 * p.default_crate_weight_grams;
  });
  if (candidate) {
    const asked = await t1.post("POST /api/pos/transfers", "/api/pos/transfers", { from_shop_id: 3, to_shop_id: 1, product_id: candidate.id, crates_requested: 50 });
    const id = asked.json?.transfer?.id;
    const approved = await owner.action("action approveTransfer", "approveTransfer", "/admin", { transfer_id: id });
    const left = (await catalogue(t1)).inventory.find((r) => r.shop_id === 3 && r.product_id === candidate.id)?.remaining_grams;
    book.transfers.set(id, { body: {}, ids: 1, created: 1, statuses: [asked.status] });
    if (approved.ok && left < 0) note(`a transfer of 50 crates of ${candidate.name} was approved although Shop 3 did not have them: Shop 3 stock is now ${left} g (the till warns "El encargado decidirá"; neither approval path re-checks stock)`);
  }
}

/** Compares the database with everything this run sent. */
export async function verify(tag, book, before, { tills }, extra = {}) {
  const [sales, items, ledger, transfers, products] = [await table("sales"), await table("sale_items"), await table("inventory_ledger"), await table("stock_transfers"), await table("products")];
  const oldSales = new Set(before.sales.map((s) => s.id));
  const fresh = new Map(sales.filter((s) => !oldSales.has(s.id)).map((s) => [s.id, s]));
  const extras = new Set(extra.externalSaleIds ?? []);

  const lost = [...book.sales].filter(([id, e]) => e.acks.length > 0 && !fresh.has(id));
  const unknown = [...fresh.keys()].filter((id) => !book.sales.has(id) && !extras.has(id));
  check(`[${tag}] no acknowledged sale is missing`, lost.length === 0, `${lost.length} lost of ${book.sales.size}`);
  check(`[${tag}] no sale the clients did not send`, unknown.length === 0, `${unknown.length}`);
  check(`[${tag}] sale ids are unique in the table`, new Set(sales.map((s) => s.id)).size === sales.length);
  const unacked = [...book.sales.values()].filter((e) => e.acks.length === 0).length;
  check(`[${tag}] every sale got an acknowledgement`, unacked === 0, `${unacked} never acknowledged`);
  const twiceNew = [...book.sales.values()].filter((e) => e.acks.filter((a) => !a.duplicate).length > 1).length;
  check(`[${tag}] resent sales answer duplicate:true after the first`, twiceNew === 0, `${book.duplicateSends} duplicate sends, ${twiceNew} counted twice`);

  const itemsBySale = new Map();
  for (const item of items) {
    if (!fresh.has(item.sale_id)) continue;
    if (!itemsBySale.has(item.sale_id)) itemsBySale.set(item.sale_id, []);
    itemsBySale.get(item.sale_id).push(item);
  }
  let wrongTotal = 0;
  let wrongItems = 0;
  let sentCents = 0;
  let storedCents = 0;
  for (const [id, entry] of book.sales) {
    const row = fresh.get(id);
    if (!row) continue;
    const expected = saleCents(entry.sale);
    sentCents += expected;
    storedCents += toCents(row.total_amount);
    const lines = itemsBySale.get(id) ?? [];
    if (toCents(row.total_amount) !== expected || entry.acks.some((a) => toCents(a.total_amount) !== expected)) wrongTotal += 1;
    if (lines.length !== entry.sale.items.length || lines.reduce((s, l) => s + toCents(l.line_total), 0) !== expected) wrongItems += 1;
  }
  check(`[${tag}] money totals match the tickets sent`, wrongTotal === 0 && sentCents === storedCents, `${(sentCents / 100).toFixed(2)} sent, ${(storedCents / 100).toFixed(2)} stored, ${wrongTotal} tickets differ`);
  check(`[${tag}] each ticket has exactly its lines`, wrongItems === 0, `${wrongItems} differ`);

  const byRef = new Map();
  for (const row of ledger) {
    const key = `${row.movement_type}:${row.reference_id}`;
    if (!byRef.has(key)) byRef.set(key, []);
    byRef.get(key).push(row);
  }
  let badSaleRows = 0;
  for (const lines of itemsBySale.values()) {
    for (const line of lines) {
      const rows = byRef.get(`sale:${line.id}`) ?? [];
      if (rows.length !== 1 || rows[0].grams_delta !== -line.grams_sold) badSaleRows += 1;
    }
  }
  check(`[${tag}] each sold line moved stock exactly once`, badSaleRows === 0, `${badSaleRows} wrong`);

  const badSpoilage = [...book.spoilage].filter(([id, s]) => {
    const rows = byRef.get(`spoilage:${id}`) ?? [];
    return rows.length !== 1 || rows[0].grams_delta !== -s.body.grams || s.statuses.filter((c) => c === 201).length !== 1;
  });
  check(`[${tag}] each write-off applied exactly once`, badSpoilage.length === 0, `${book.spoilage.size} write-offs, ${badSpoilage.length} wrong`);

  let badTransfers = 0;
  for (const t of transfers) {
    const out = byRef.get(`transfer_out:${t.id}`) ?? [];
    const into = byRef.get(`transfer_in:${t.id}`) ?? [];
    const ok =
      t.status === "approved"
        ? out.length === 1 && into.length === 1 && out[0].grams_delta === -t.grams_amount && into[0].grams_delta === t.grams_amount && out[0].shop_id === t.from_shop_id && into[0].shop_id === t.to_shop_id
        : out.length === 0 && into.length === 0;
    if (!ok) badTransfers += 1;
  }
  check(`[${tag}] transfers: approved moved once each way, others not at all`, badTransfers === 0, `${transfers.length} transfers, ${badTransfers} wrong`);

  // Stock: what the till is told == sum of the ledger == starting ledger + every movement we can account for.
  const view = await catalogue(tills[0]);
  const sum = (rows) => {
    const m = new Map();
    for (const r of rows) m.set(`${r.shop_id}|${r.product_id}`, (m.get(`${r.shop_id}|${r.product_id}`) ?? 0) + r.grams_delta);
    return m;
  };
  const total = sum(ledger);
  const active = new Set(products.filter((p) => p.is_active).map((p) => p.id));
  const reported = new Map(view.inventory.map((r) => [`${r.shop_id}|${r.product_id}`, r.remaining_grams]));
  const mismatched = [...total].filter(([key, grams]) => active.has(key.split("|")[1]) && (reported.get(key) ?? 0) !== grams);
  check(`[${tag}] stock shown to tills equals the ledger`, mismatched.length === 0, `${total.size} shop/product pairs, ${mismatched.length} differ`);
  const known = new Set(before.ledger.map((r) => r.id));
  const newRows = ledger.filter((r) => !known.has(r.id));
  const unexplained = newRows.filter(
    (r) =>
      (r.movement_type === "spoilage" && !book.spoilage.has(r.reference_id) && !extra.browser) ||
      (r.movement_type === "unloading" && false),
  );
  check(`[${tag}] no unexplained write-off rows`, unexplained.length === 0, `${unexplained.length}`);
  const unloadingRefs = newRows.filter((r) => r.movement_type === "unloading").map((r) => r.reference_id);
  check(`[${tag}] no delivery posted to stock twice`, new Set(unloadingRefs).size === unloadingRefs.length, `${unloadingRefs.length} unloading rows`);
  return { sales: fresh.size, ledgerRows: newRows.length, centsStored: storedCents };
}

export function checkDay(book, { decisions, publishResults }) {
  const multiId = [...book.transfers.values()].filter((t) => t.ids !== 1 || t.created !== 1);
  check("triple-tapped transfer request creates one request", multiId.length === 0, `${book.transfers.size} requests, ${multiId.length} wrong ${JSON.stringify(multiId.map((t) => ({ created: t.created, ids: t.ids, statuses: t.statuses })))}`);
  let bad = 0;
  let timedOut = 0;
  for (const { kind, results } of decisions.values()) {
    const fresh = results.filter((r) => r.ok && !r.data.already_resolved).length;
    const statuses = new Set(results.filter((r) => r.ok).map((r) => r.data.status));
    // A call that hit the server's 8 s database timeout reports failure although it may have been applied.
    const unavailable = results.filter((r) => r.error?.code === "DB_UNAVAILABLE").length;
    timedOut += unavailable;
    if (fresh > 1 || (fresh === 0 && unavailable === 0) || statuses.size > 1 || (kind !== 1 && results.some((r) => !r.ok && r.error.code !== "DB_UNAVAILABLE"))) bad += 1;
  }
  if (timedOut > 0) note(`${timedOut} owner approve/reject call(s) answered DB_UNAVAILABLE after the 8 s database timeout; the ledger checks show whether they were applied once`);
  check("concurrent approve/reject resolves each transfer exactly once", bad === 0, `${decisions.size} decided, ${bad} wrong`);
  const badPublish = publishResults.filter((p) => !p.a?.ok || !p.b?.ok || p.a.data.published.length + p.b.data.published.length !== 1);
  check("double publish during sales publishes once", badPublish.length === 0, `${publishResults.length} publishes, ${badPublish.length} wrong`);
}

/** Far more users than three shops have: every one signs nothing new, all hit the API at once. */
export async function burst(book, { owner, tills }, users) {
  const from = samples.length;
  const view = await catalogue(tills[0]);
  const stop = { done: false };
  const health = [];
  const monitor = (async () => {
    const c = new Client();
    while (!stop.done) {
      health.push((await c.request("GET /api/health", "/api/health")).status);
      await sleep(1000);
    }
  })();
  const started = performance.now();
  await Promise.all(
    Array.from({ length: users }, async (_, i) => {
      const till = tills[i % tills.length];
      for (let n = 0; n < 3; n++) {
        const sale = makeSale(till.shop, view.products);
        await sendSale(book, till, sale, "POST /api/pos/sales");
        if (i % 5 === 0) await sendSale(book, till, sale, "POST /api/pos/sales");
        await catalogue(till);
        if (i % 20 === 0) await owner.request("page /admin", "/admin");
        if (i % 20 === 1) await till.request(`page /pos/${till.shop}`, `/pos/${till.shop}`);
      }
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  stop.done = true;
  await monitor;
  const run = samples.slice(from);
  // What the till's queue does next: resend every unanswered sale until it is acknowledged.
  const unanswered = [...book.sales.values()].filter((e) => e.acks.length === 0);
  const recovered = await healthy();
  await pool(
    tills.length,
    unanswered.map((entry) => async () => {
      const till = tills.find((t) => t.shop === entry.sale.shop_id);
      for (let attempt = 0; attempt < 6 && entry.acks.length === 0; attempt++) {
        if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1)); // the till queue's backoff
        await sendSale(book, till, entry.sale, "POST /api/pos/sales (resend)");
      }
    }),
  );
  const errors = run.filter((s) => s.status === 0 || s.status >= 500).length;
  const over = (label, limit) => run.filter((s) => s.label === label && s.ms > limit).length;
  const result = {
    users,
    recovered,
    requests: run.length,
    seconds: Math.round(seconds * 10) / 10,
    perSecond: Math.round(run.length / seconds),
    errors,
    connectionErrors: run.filter((s) => s.status === 0).reduce((m, s) => ((m[s.error] = (m[s.error] ?? 0) + 1), m), {}),
    salesUnanswered: unanswered.length,
    recordedDespiteError: unanswered.filter((e) => e.acks[0]?.duplicate).length,
    stillUnanswered: unanswered.filter((e) => e.acks.length === 0).length,
    salesOverTill15s: over("POST /api/pos/sales", 15_000),
    inventoryOver10s: over("GET /api/pos/inventory", 10_000),
    healthNot200: `${health.filter((s) => s !== 200).length}/${health.length}`,
    latency: latencyTable(from),
  };
  check(`burst ${users}: no 5xx or dropped requests (health probe aside)`, run.filter((s) => s.label !== "GET /api/health" && (s.status === 0 || s.status >= 500)).length === 0, `${errors} errors of ${run.length}`);
  return result;
}

export async function wrongPins(env, book, { owner, tills }, ownerDeviceIp) {
  const wrong = "0000";
  const shopIp = newIp();
  const pairedTill = new Client(shopIp);
  await pairedTill.login(env.STAFF_PIN, "/pos/1");

  // One client hammering, 20 attempts at once.
  const attacker = new Client();
  const burstTries = await Promise.all(Array.from({ length: 20 }, () => attacker.login(wrong, "/pos/1")));
  const count = (list, code) => list.filter((r) => r.error?.code === code).length;
  check("20 parallel wrong PINs from one client: 5 tried, 15 locked", count(burstTries, "WRONG_PIN") === 5 && count(burstTries, "LOCKED") === 15, `${count(burstTries, "WRONG_PIN")} WRONG_PIN, ${count(burstTries, "LOCKED")} LOCKED`);
  const other = await new Client().login(env.STAFF_PIN, "/pos/2");
  check("another client can still sign in meanwhile", other.ok, other.error?.code);

  // Someone on the shop's own Wi-Fi (same public IP) locks that IP.
  const neighbour = new Client(shopIp);
  for (let i = 0; i < 6; i++) await neighbour.login(wrong, "/pos/1");
  const paired = await pairedTill.login(env.STAFF_PIN, "/pos/1");
  check("a paired till on the same IP is not locked by a neighbour", paired.ok, paired.error?.code);
  const newTablet = await new Client(shopIp).login(env.STAFF_PIN, "/pos/1");
  if (!newTablet.ok) note(`an unpaired tablet behind the same IP as a wrong-PIN client is refused for 15 min (${newTablet.error.code}); shared-IP limit is by design`);

  // Many addresses: reach the global cap of 50 failures an hour.
  let locked = false;
  let tries = 0;
  while (!locked && tries < 80) {
    const r = await new Client().login(wrong, null);
    tries += 1;
    locked = r.error?.code === "LOCKED";
  }
  check("rotating addresses hit the global cap", locked, `locked after ${tries - 1} more failures`);
  const pairedDuring = await pairedTill.login(env.STAFF_PIN, "/pos/1");
  check("paired till still signs in during the global lock", pairedDuring.ok, pairedDuring.error?.code);
  const ownerDevice = await owner.login(env.OWNER_PIN, "/admin");
  check("owner's own device still signs in during the global lock", ownerDevice.ok, ownerDevice.error?.code);
  const freshOwner = await new Client(ownerDeviceIp ?? newIp()).login(env.OWNER_PIN, "/admin");
  if (!freshOwner.ok) note(`while the global cap is hit, the owner on a NEW device is refused (${freshOwner.error.code}); 50 wrong PINs from anyone with rotating addresses can keep that up (documented behaviour)`);
  const view = await catalogue(tills[0]);
  const stillSells = await sendSale(book, tills[0], makeSale(1, view.products));
  check("signed-in tills keep selling during the global lock", stillSells.status === 200, `HTTP ${stillSells.status}`);
}
