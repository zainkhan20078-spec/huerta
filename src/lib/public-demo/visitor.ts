import { createHmac } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { z } from "zod";
import { safeEqual } from "../auth/bearer";
import { log } from "../log";

/**
 * What one visitor of the public demo changed, kept in the visitor's own browser.
 *
 * The server keeps nothing: every request brings the list (a signed, compressed cookie) and
 * whichever server instance answers applies it to its copy of the shop (./engine.ts). So a
 * visitor sees the same shop on every instance, and never another visitor's changes.
 *
 * Two tabs that change something at the same moment each start from the same list, and the
 * browser keeps the one that answers last: the other change is lost, whole, and every screen shows
 * the shop without it at its next load or poll.
 *
 * About fifty sales or fifteen scanned invoices fit: in the cookie, and in the time a server may
 * take to apply them while others wait. After that the oldest sales, waste entries and counts are
 * forgotten first; when there are none left, the visitor is asked to start again.
 */

/** The database functions that change something a visitor should see again. */
export const VISITOR_RPCS = [
  "record_sale",
  "record_spoilage",
  "request_stock_transfer",
  "approve_stock_transfer",
  "reject_stock_transfer",
  "record_unloading_event",
  "delete_unloading_event",
  "publish_invoice_lines",
  "create_manual_item",
  "ingest_parsed_invoice",
  "set_feature_settings",
  "set_shop_closed_weekdays",
  // New ones go last: a visitor's cookie names a function by its place here.
  "mark_shop_not_opened",
  "restart_shop_stock",
  "create_manual_item_once",
  "submit_till_event",
  "void_spoilage",
  "set_product_price",
  "close_leftover_line",
  "close_leftover_lines",
  "void_stock_counts",
  "void_scale_booking",
  "void_cash_count",
  "answer_silent_tablet",
  "save_purchase_order",
  "set_usual_order",
  "set_min_units",
  "set_draft_sold_by",
] as const;
export type VisitorRpc = (typeof VISITOR_RPCS)[number];

/** Nothing later depends on them. */
const FORGOTTEN_FIRST: ReadonlySet<VisitorRpc> = new Set(["record_sale", "record_spoilage"]);

/** Of a tablet's entries. The others are the steps of an evening, or money. */
const TillEntrySchema = z.object({ kind: z.string(), shop_id: z.number(), day: z.string() });

/**
 * The oldest change that may be forgotten; -1 when there is none. Sales and waste, and counts of an
 * evening that is not finished: the counts of a finished one are its step. Its waste goes last, when
 * nothing else is left.
 */
function oldestForgettable(all: readonly Change[]): number {
  // The newest one stays.
  const changes = all.slice(0, -1);
  const entries = changes.map((c) => (c.rpc === "submit_till_event" ? TillEntrySchema.safeParse(c.args.p_event).data : undefined));
  const evening = (e: z.infer<typeof TillEntrySchema>) => `${e.shop_id} ${e.day}`;
  const finished = new Set(all.flatMap((c) => (c.rpc === "submit_till_event" ? [TillEntrySchema.safeParse(c.args.p_event).data] : [])).flatMap((e) => (e?.kind === "day_finish" ? [evening(e)] : [])));
  const first = changes.findIndex((c, i) => {
    const entry = entries[i];
    if (entry === undefined) return FORGOTTEN_FIRST.has(c.rpc);
    return (entry.kind === "waste" || entry.kind === "counts") && !finished.has(evening(entry));
  });
  return first >= 0 ? first : entries.findIndex((e) => e?.kind === "waste");
}

export interface Change {
  rpc: VisitorRpc;
  /** When it was made (epoch ms), later than the one before. The ids of what it creates come from it. */
  at: number;
  args: Record<string, unknown>;
}

/** Browsers keep about 4 KB per cookie; two of them leave room under the 16 KB Node allows for all headers. */
const COOKIE_CHARS = 3_800;
export const VISITOR_COOKIES = ["demo_changes_1", "demo_changes_2"] as const;
export const VISITOR_COOKIE_SECONDS = 12 * 60 * 60;
/** Checked in both directions, always in bytes: what is signed can be read again. MAX_COST keeps lists far below it. */
const MAX_JSON_BYTES = 256 * 1024;
const MAC_CHARS = 22;

/**
 * What a list costs a server to apply, about 3 ms for each unit: one for a sale, less than half for
 * any other change, and one for every 2 500 bytes in it (some thirty lines of a ticket).
 */
export const costOf = (changes: readonly Change[]): number =>
  changes.reduce((sum, { rpc, args }) => sum + (rpc === "record_sale" ? 1 : 0.4) + Buffer.byteLength(JSON.stringify(args)) / 2_500, 0);
const MAX_COST = 60;

const ChangesSchema = z.array(z.tuple([z.number().int().min(0).max(VISITOR_RPCS.length - 1), z.number().int(), z.record(z.string(), z.unknown())]));

/** What most lists contain, so that it costs almost nothing: more than half of a sale is ids and field names. */
const COMMON_TEXT =
  '{"p_event_id":"","p_grams":{"transfer_id":""{"p_invoice_line_id":"","p_confirmed_crates":{"p_changes":[{"key":"","shop_id":1,"enabled":false}],"p_expected_revision":1000,"p_changed_by":"owner"' +
  '{"p_items":[{"invoice_line_id":"","markup_percent":,"final_retail_price_per_kg":,"is_promo":false},' +
  '[0,1800000000000,{"p_sale_id":"","p_shop_id":1,"p_payment_method":"card","p_items":[{"product_id":"","grams_sold":1,"price_per_kg":1.5}],"p_sold_at":"2027-01-01T10:00:00.000Z","p_device_id":""}],';

export class VisitorCodec {
  private readonly dictionary: Buffer;

  /** `productIds`: the same on every instance of a deployment. */
  constructor(
    private readonly secret: string,
    productIds: readonly string[],
  ) {
    this.dictionary = Buffer.from(productIds.join("") + COMMON_TEXT);
  }

  private mac(payload: string): string {
    return createHmac("sha256", this.secret).update(payload).digest("base64url").slice(0, MAC_CHARS);
  }

  /** The cookie text ("" for no changes), or null when they do not fit. */
  private encode(changes: readonly Change[]): string | null {
    if (changes.length === 0) return "";
    const json = JSON.stringify(changes.map((c) => [VISITOR_RPCS.indexOf(c.rpc), c.at, c.args]));
    if (Buffer.byteLength(json) > MAX_JSON_BYTES) return null;
    const payload = deflateRawSync(json, { level: 9, dictionary: this.dictionary }).toString("base64url");
    const text = this.mac(payload) + payload;
    return text.length <= COOKIE_CHARS * VISITOR_COOKIES.length ? text : null;
  }

  /**
   * `changes` with the newest one kept, and as many of the oldest sales and waste entries
   * forgotten as it takes to fit (oldestForgettable). null when even that is not enough.
   */
  fit(changes: readonly Change[]): { changes: Change[]; text: string } | null {
    const kept = [...changes];
    for (;;) {
      const text = costOf(kept) <= MAX_COST ? this.encode(kept) : null;
      if (text !== null) return { changes: kept, text };
      const oldest = oldestForgettable(kept);
      if (oldest < 0) return null;
      kept.splice(oldest, 1);
    }
  }

  /** The changes in a cookie text; none for anything this build did not sign or cannot read. Never throws. */
  decode(text: string): Change[] {
    const payload = text.slice(MAC_CHARS);
    if (payload === "" || !safeEqual(text.slice(0, MAC_CHARS), this.mac(payload))) return [];
    try {
      const json = inflateRawSync(Buffer.from(payload, "base64url"), { dictionary: this.dictionary, maxOutputLength: MAX_JSON_BYTES }).toString("utf8");
      return ChangesSchema.parse(JSON.parse(json)).map(([rpc, at, args]) => ({ rpc: VISITOR_RPCS[rpc], at, args }));
    } catch (err) {
      log.warn("public_demo.unreadable_list", {}, err);
      return [];
    }
  }
}

/** `text` cut into the values of VISITOR_COOKIES ("" = that cookie is not needed). */
export function cookieValues(text: string): string[] {
  return VISITOR_COOKIES.map((_, i) => text.slice(i * COOKIE_CHARS, (i + 1) * COOKIE_CHARS));
}
