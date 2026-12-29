import { afterEach, describe, expect, it, vi } from "vitest";
import {
  alreadyResolvedReply,
  approvalReply,
  callbackToast,
  conflictReply,
  errorReply,
  noAnswerReply,
  notFoundReply,
  rejectionReply,
  transferButtons,
  transferRequestHeadline,
  transferRequestSummary,
  transferRequestText,
  transferShortCode,
  unauthorizedText,
  whatsappReplyHint,
  type TransferRequestView,
} from "@/lib/bot/messages";
import { closureNotices, forecastLine } from "@/lib/forecast/messages";

const view: TransferRequestView = {
  transferId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  toShopName: "Shop 1",
  fromShopName: "Shop 3",
  productName: "Tomate Daniela",
  crates: 2,
  grams: 20000,
  sourceStock: { kind: "current", quantity: { amount: 50000, unit: "g" } },
  crateGrams: 10000,
  requestedBy: null,
};

describe("transfer request texts", () => {
  it("reproduces the spec's English request sentence exactly", () => {
    expect(transferRequestHeadline("en", view)).toBe("Shop 1 requests 2 crates of Tomate Daniela from Shop 3");
  });

  it("has the natural Spanish equivalent", () => {
    expect(transferRequestHeadline("es", view)).toBe("Shop 1 pide 2 cajas de Tomate Daniela a Shop 3");
  });

  it("uses the singular for one crate", () => {
    expect(transferRequestHeadline("en", { ...view, crates: 1 })).toBe("Shop 1 requests 1 crate of Tomate Daniela from Shop 3");
    expect(transferRequestHeadline("es", { ...view, crates: 1 })).toBe("Shop 1 pide 1 caja de Tomate Daniela a Shop 3");
  });

  it("keeps the spec button wording in both locales", () => {
    for (const locale of ["es", "en"] as const) {
      expect(transferButtons(locale)).toEqual({ approve: "✅ Aprobar", reject: "❌ Rechazar" });
    }
  });

  it("adds kg and source-shop stock context (Telegram HTML)", () => {
    const es = transferRequestText("es", "telegram-html", view);
    expect(es).toContain("<b>Shop 1 pide 2 cajas de Tomate Daniela a Shop 3</b>");
    expect(es).toContain("≈ 20,000 kg · Stock en Shop 3: 5,0 cajas (50,000 kg)");
    expect(es).toContain("Ref. 1a2b3c4d");

    const en = transferRequestText("en", "telegram-html", view);
    expect(en).toContain("<b>Shop 1 requests 2 crates of Tomate Daniela from Shop 3</b>");
    expect(en).toContain("≈ 20.000 kg · Shop 3 stock: 5.0 crates (50.000 kg)");
  });

  it("escapes HTML in names and warns when the source shop is short", () => {
    const text = transferRequestText("es", "telegram-html", { ...view, productName: "Fresa <Premium> & Co", sourceStock: { kind: "current", quantity: { amount: 5000, unit: "g" } } });
    expect(text).toContain("Fresa &lt;Premium&gt; &amp; Co");
    expect(text).not.toContain("<Premium>");
    expect(text).toContain("Atención: Shop 3 solo tiene 5,000 kg registrados.");
  });

  it("uses WhatsApp bold markup and reports unknown stock", () => {
    const text = transferRequestText("es", "whatsapp", { ...view, sourceStock: { kind: "unknown" }, requestedBy: "Caja 1" });
    expect(text.split("\n")[0]).toBe("*Shop 1 pide 2 cajas de Tomate Daniela a Shop 3*");
    expect(text).toContain("Stock en Shop 3: sin datos");
    expect(text).toContain("Pedido por: Caja 1");
  });

  it("builds a single-line summary for the WhatsApp template variable", () => {
    const summary = transferRequestSummary("es", view);
    expect(summary).not.toMatch(/\n/);
    expect(summary.startsWith("Shop 1 pide 2 cajas de Tomate Daniela a Shop 3 (")).toBe(true);
  });

  it("derives the 8-char reply code and the WhatsApp hint", () => {
    expect(transferShortCode(view.transferId)).toBe("1a2b3c4d");
    expect(whatsappReplyHint("es", "1a2b3c4d")).toBe("Responde APROBAR 1a2b3c4d o RECHAZAR 1a2b3c4d");
    expect(whatsappReplyHint("en", "1a2b3c4d")).toBe("Reply APPROVE 1a2b3c4d or REJECT 1a2b3c4d");
  });
});

describe("resolution texts", () => {
  const shops = { toShopName: "Shop 1", fromShopName: "Shop 3" };

  it("reproduces the spec approval reply exactly (en) and in Spanish (es)", () => {
    expect(approvalReply("en", shops)).toBe("Transfer approved. Shop 1 and Shop 3 inventories updated.");
    expect(approvalReply("es", shops)).toBe("Traspaso aprobado. Stock de Shop 1 y Shop 3 actualizado.");
  });

  it("uses the real shop names", () => {
    expect(approvalReply("en", { toShopName: "Shop 2", fromShopName: "Shop 1" })).toBe("Transfer approved. Shop 2 and Shop 1 inventories updated.");
  });

  it("covers rejection, already-resolved, conflicts, not-found, error and auth in both locales", () => {
    expect(rejectionReply("es", shops)).toBe("Traspaso rechazado. No se ha movido stock entre Shop 1 y Shop 3.");
    expect(rejectionReply("en", shops)).toBe("Transfer rejected. No stock moved between Shop 1 and Shop 3.");
    expect(alreadyResolvedReply("es", "approved")).toContain("ya estaba aprobado");
    expect(alreadyResolvedReply("en", "rejected")).toBe("This transfer was already rejected.");
    expect(conflictReply("es", "rejected")).toBe("No se puede aprobar: el traspaso ya fue rechazado.");
    expect(conflictReply("en", "approved")).toContain("Cannot reject");
    expect(notFoundReply("es")).toContain("No encuentro");
    expect(errorReply("en")).toContain("try again");
    for (const locale of ["es", "en"] as const) expect(noAnswerReply(locale).length).toBeLessThanOrEqual(200); // Telegram cuts an alert there
    expect(unauthorizedText("es")).toBe("No autorizado");
    expect(callbackToast("es", "approved")).toBe("Traspaso aprobado");
    expect(callbackToast("en", "already_approved")).toBe("Already approved");
  });
});

describe("forecast lines", () => {
  it("reproduces the spec's English examples exactly", () => {
    expect(
      forecastLine("en", {
        productName: "X",
        recommendedCrates: 50,
        baselineCrates: 70,
        reasons: [
          { kind: "stock", crates: 14 },
          { kind: "weekday", weekday: 2, trend: "slow" },
        ],
      }),
    ).toBe("Buy 50 crates of X instead of 70 — 14 crates still in stock + slow Tuesday");
    expect(
      forecastLine("en", {
        productName: "Uva Blanca",
        recommendedCrates: 95,
        baselineCrates: null,
        reasons: [{ kind: "fiesta", eventName: "Nochevieja", daysUntil: 3, shopsClosed: false, trend: "busy" }],
      }),
    ).toBe("Buy 95 crates of Uva Blanca — Nochevieja spike in 3 days");
  });

  it("has natural Spanish equivalents", () => {
    expect(
      forecastLine("es", {
        productName: "X",
        recommendedCrates: 50,
        baselineCrates: 70,
        reasons: [
          { kind: "stock", crates: 14 },
          { kind: "weekday", weekday: 2, trend: "slow" },
        ],
      }),
    ).toBe("Compra 50 cajas de X en vez de 70 — quedan 14 cajas en stock + martes flojo");
    expect(
      forecastLine("es", {
        productName: "Uva Blanca",
        recommendedCrates: 95,
        baselineCrates: null,
        reasons: [{ kind: "fiesta", eventName: "Nochevieja", daysUntil: 3, shopsClosed: false, trend: "busy" }],
      }),
    ).toBe("Compra 95 cajas de Uva Blanca — pico de Nochevieja en 3 días");
  });

  it("phrases busy days, tomorrow, closures, singulars and no-sales", () => {
    expect(
      forecastLine("es", {
        productName: "Naranja",
        recommendedCrates: 1,
        baselineCrates: 1,
        reasons: [
          { kind: "stock", crates: 1 },
          { kind: "weekday", weekday: 6, trend: "busy" },
          { kind: "fiesta", eventName: "Reyes", daysUntil: 1, shopsClosed: true, trend: "busy" },
        ],
      }),
    ).toBe("Compra 1 caja de Naranja — queda 1 caja en stock + sábado fuerte + cierre por Reyes mañana");
    expect(
      forecastLine("en", {
        productName: "Naranja",
        recommendedCrates: 0,
        baselineCrates: 5,
        reasons: [{ kind: "no_sales" }, { kind: "weekday", weekday: 5, trend: "busy" }, { kind: "fiesta", eventName: "Pilar", daysUntil: 0, shopsClosed: false, trend: "busy" }],
      }),
    ).toBe("Buy 0 crates of Naranja instead of 5 — no sales in 7 days + busy Friday + Pilar spike today");
  });

  it("phrases demand-reducing events as a slowdown, never as a spike", () => {
    const reasons = [{ kind: "fiesta", eventName: "Puente de agosto", daysUntil: 2, shopsClosed: false, trend: "slow" }] as const;
    expect(forecastLine("es", { productName: "Melón", recommendedCrates: 3, baselineCrates: 5, reasons })).toBe(
      "Compra 3 cajas de Melón en vez de 5 — menos ventas por Puente de agosto en 2 días",
    );
    expect(forecastLine("en", { productName: "Melón", recommendedCrates: 3, baselineCrates: 5, reasons })).toBe(
      "Buy 3 crates of Melón instead of 5 — Puente de agosto slowdown in 2 days",
    );
    // A closure keeps its closure wording whatever the multiplier.
    const closure = [{ kind: "fiesta", eventName: "Asunción", daysUntil: 1, shopsClosed: true, trend: "slow" }] as const;
    expect(forecastLine("es", { productName: "Melón", recommendedCrates: 3, baselineCrates: null, reasons: closure })).toBe(
      "Compra 3 cajas de Melón — cierre por Asunción mañana",
    );
  });
});

describe("closure notices of the buying advice", () => {
  it("groups consecutive closed days; only a run starting tomorrow asks to buy ahead", () => {
    const days = [
      { daysUntil: 1, weekday: 4, eventNames: ["Jueves Santo"] },
      { daysUntil: 2, weekday: 5, eventNames: ["Viernes Santo"] },
      { daysUntil: 4, weekday: 0, eventNames: ["Cierre"] },
    ];
    expect(closureNotices("es", days)).toEqual([
      "Cerrado el jueves y viernes (Jueves Santo, Viernes Santo): compra para 2 días más",
      "Cerrado el domingo (Cierre) en 4 días",
    ]);
    expect(closureNotices("en", days)).toEqual(["Closed Thursday and Friday (Jueves Santo, Viernes Santo): buy for 2 more days", "Closed Sunday (Cierre) in 4 days"]);
  });

  it("uses the singular, lists three days and names each event once", () => {
    expect(closureNotices("es", [{ daysUntil: 1, weekday: 5, eventNames: ["Navidad"] }])).toEqual(["Cerrado el viernes (Navidad): compra para 1 día más"]);
    expect(
      closureNotices("en", [
        { daysUntil: 3, weekday: 6, eventNames: ["Puente"] },
        { daysUntil: 1, weekday: 4, eventNames: ["Puente"] },
        { daysUntil: 2, weekday: 5, eventNames: ["Puente", "Fiesta local"] },
      ]),
    ).toEqual(["Closed Thursday, Friday and Saturday (Puente, Fiesta local): buy for 3 more days"]);
    expect(closureNotices("es", [])).toEqual([]);
  });
});

describe("bot locale (BOT_LOCALE)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("answers Spanish for invalid bot settings and logs it once per server", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("BOT_LOCALE", "fr");
    const { getBotLocale } = await import("@/lib/bot");
    expect(getBotLocale()).toBe("es");
    expect(getBotLocale()).toBe("es");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ level: "warn", event: "bot.settings_invalid", fallback_locale: "es", err: { name: "ConfigError" } });

    vi.stubEnv("BOT_LOCALE", "en");
    expect(getBotLocale()).toBe("en");
  });
});
