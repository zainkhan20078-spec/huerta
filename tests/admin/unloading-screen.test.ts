import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AssignShopModal } from "@/components/admin/unloading/AssignShopModal";
import { CorrectUnloadingModal } from "@/components/admin/unloading/CorrectUnloadingModal";
import { InvoiceScanSummary } from "@/components/admin/unloading/InvoiceScanSummary";
import { PublishConfirmModal } from "@/components/admin/unloading/PublishConfirmModal";
import { PublishBar } from "@/components/admin/unloading/PublishBar";
import { CrateScanNotice, InvoiceScanNotice } from "@/components/admin/unloading/ScanNotices";
import { UnloadingWorkspace } from "@/components/admin/unloading/UnloadingWorkspace";
import { resolveDraft } from "@/lib/admin/drafts";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import type { DraftLineDto, DraftWorkspaceDto } from "@/lib/admin/types";
import { FeaturesProvider } from "@/lib/features/client";
import type { FeatureOverride } from "@/lib/features/resolve";
import { normalizeShops } from "@/lib/shops";
import { makeAnalysis, makeDraft, makeEvent } from "./fixtures";

/** /admin/unloading: one row per product, what is common said once, and no word of the machine behind the scans. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/unloading/actions", () => ({ confirmUnloading: vi.fn(), undoUnloading: vi.fn(), createManualItem: vi.fn(), publishDrafts: vi.fn(), closeLeftovers: vi.fn(), changePrice: vi.fn() }));

const shops = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const off = (key: string): FeatureOverride => ({ key, shop_id: null, enabled: false });
// eslint-disable-next-line react/no-children-prop -- the provider's children are required, and this file has no JSX
const withFeatures = (element: ReactElement, overrides: FeatureOverride[]) => createElement(FeaturesProvider, { overrides, children: element });
const render = (element: ReactElement, overrides: FeatureOverride[] = []) => renderToStaticMarkup(withFeatures(element, overrides));
const text = (page: string) => page.replace(/<[^>]+>/g, "\n").replaceAll("\u00a0", " ").replace(/\n+/g, "\n");
/** Every shop sells on the tablet. A new installation has every till off. */
const TILLS_ON: FeatureOverride[] = [1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: true }));
const workspace = (over: Partial<DraftWorkspaceDto>, overrides: FeatureOverride[] = []) => render(createElement(UnloadingWorkspace, { drafts: [], openPublished: [], shops, products: [], cleared: [], cratesEverScanned: true, ...over }), overrides);
const times = (page: string, words: string) => page.split(words).length - 1;

const invoice = { invoice_id: "11111111-1111-4111-8111-111111111111", brand_name: null };
const tomato = makeDraft(invoice);
const lettuce = makeDraft({ ...invoice, product_name: "Lechuga", category_bracket: "Verdura", raw_product_name: "LECHUGA ROMANA 8 UDS", product_is_active: false, needs_review: true, events: [makeEvent({ shop_id: 1, confirmed_crates: 3, ai_detected_crates: 4 })] });

describe("the list to publish", () => {
  it("is one row per product by category, with the delivery said once", () => {
    const page = workspace({ drafts: [tomato, lettuce] });
    expect([...page.matchAll(/<h3[^>]*>([^<]+)/g)].map((m) => m[1].trim())).toEqual(["Verdura", "Hortaliza"]);
    expect([...page.matchAll(/<h4[\s\S]*?<span[^>]*>([^<]+)/g)].map((m) => m[1])).toEqual(["Lechuga", "Tomate Daniela"]);
    expect(times(text(page), "Frutas Ebro SL, factura A-100, del 16 de diciembre.")).toBe(1);
    // The rate is in each product's sum, not over the list.
    expect(times(text(page), "recargo")).toBe(0);
  });

  it("repeats a word of the invoice only when it says something else", () => {
    const page = text(workspace({ drafts: [tomato, lettuce] }));
    expect(page).toContain("En la factura: LECHUGA ROMANA 8 UDS.");
    expect(page).not.toContain("TOMATE DANIELA");
    expect(page).toContain("Producto nuevo.");
    expect(page).toContain("En tienda, a 2,50 €/kg.");
  });

  it("names each delivery on its rows when there are several", () => {
    const page = text(workspace({ drafts: [tomato, makeDraft({ product_name: "Kiwi", invoice_number: "B-7" })] }));
    expect(page).toContain("De 2 entregas.");
    expect(page).toContain("Frutas Ebro SL, factura B-7, del 16 de diciembre.");
  });

  it("offers to correct the crates only of what was unloaded, and says where they are", () => {
    const page = workspace({ drafts: [tomato, lettuce] });
    const keys = [...page.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]).replace(/\s+/g, " ").trim()).filter((name) => name.includes("Corregir"));
    expect(keys).toEqual(["3 de 10 cajas descargadas. Corregir las cajas de Lechuga"]);
    expect(text(page)).toContain("Tienda 1: 3, sin asignar: 7.");
  });

  it("keeps the names of the two fields that rewrite each other", () => {
    const page = text(workspace({ drafts: [tomato] })).replace(/\n/g, "");
    expect(page).toContain("Margen sobre coste (%)");
    expect(page).toContain("Precio de venta (€/kg)");
  });

  it("drops OFERTA with its switch", () => {
    expect(workspace({ drafts: [tomato] })).toContain('role="switch"');
    expect(workspace({ drafts: [tomato] }, [off("offers")])).not.toContain("OFERTA");
  });
});

describe("the key while the list is about to change", () => {
  const bar = (over: object) => render(createElement(PublishBar, { summary: computePublishSummary([]), shops, onOpen: () => undefined, ...over }), TILLS_ON);

  it("publishes nothing from the list of before, and says what is missing", () => {
    expect(bar({})).not.toMatch(/<button[^>]* disabled=""/);
    const page = bar({ waiting: true, arriving: true });
    expect(page).toMatch(/<button[^>]* disabled=""/);
    expect(text(page)).toContain("El producto añadido ya llega a la lista…");
    expect(text(page)).not.toMatch(/\d productos?/);
    expect(text(bar({ waiting: true }))).toContain("Llegan los productos de la factura…");
  });
});

describe("the one green key", () => {
  const green = (page: string) => [...page.matchAll(/<button[^>]*class="[^"]*\bbg-primary\b[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());

  it("is the next step: publish, scan an invoice, or unload what is still on the van", () => {
    expect(green(workspace({ drafts: [tomato] }, TILLS_ON))).toEqual(["Publicar en las 3 tiendas"]);
    expect(green(workspace({}))).toEqual(["Escanear facturas"]);
    expect(green(workspace({ openPublished: [makeDraft({ status: "published", published_at: new Date().toISOString() })] }))).toEqual(["Escanear cajas"]);
    expect(green(workspace({}, [off("invoice_scan"), off("crate_scan")]))).toEqual(["Añadir a mano"]);
  });

  it("is missing when all three ways in are switched off, and the screen says where to turn them on", () => {
    const page = workspace({}, [off("invoice_scan"), off("crate_scan"), off("manual_items")]);
    expect(green(page)).toEqual([]);
    expect(text(page)).toContain("Actívalos en «Funciones».");
  });
});

/** K.md: where a shop's scale gets no price by itself, "en las 3 tiendas" would promise too much. */
describe("publishing while a list for the scales comes out", () => {
  const ownScale = TILLS_ON.map((o) => (o.shop_id === 3 ? { ...o, enabled: false } : o));

  it("is called \"Publicar precios\", on the key, on the dialog and in the word after it", () => {
    expect(text(workspace({ drafts: [tomato] }, ownScale))).toContain("Publicar precios");
    expect(text(workspace({ drafts: [tomato] }, ownScale))).not.toContain("Publicar en las 3 tiendas");
    const dialog = text(render(createElement(PublishConfirmModal, { summary: computePublishSummary([resolveDraft(tomato, undefined, false)]), drafts: [tomato], shops, onClose: () => undefined, onDone: () => undefined }), ownScale));
    expect(dialog).toContain("Publicar precios");
    expect(dialog).not.toContain("Publicar en las 3 tiendas");
    expect(dialog).toContain("sale la lista");
  });

  it("keeps the release's words where the list is switched off", () => {
    const page = text(workspace({ drafts: [tomato] }, [...ownScale, { key: "scale_price_list", shop_id: 3, enabled: false }]));
    expect(page).toContain("Publicar en las 3 tiendas");
    expect(page).not.toContain("Publicar precios");
  });
});

describe("crates still on the van", () => {
  const line = (name: string, over: Partial<DraftLineDto> = {}) => makeDraft({ product_name: name, status: "published", published_at: new Date().toISOString(), ...over });

  it("are a table with their total, and the delivery once", () => {
    const page = text(workspace({ openPublished: [line("Kiwi", { crates_bought: 5 }), line("Limón", { crates_bought: 4, events: [makeEvent({ shop_id: 2, confirmed_crates: 1 })] })] }));
    expect(page).toMatch(/Kiwi\n–\n5\n/);
    expect(page).toMatch(/Limón\nTienda 2: 1\n3\n/);
    expect(page).toMatch(/Total\n8\n/);
    expect(times(page, "Frutas Ebro SL")).toBe(1);
  });
});

describe("before publishing", () => {
  const dialog = (drafts: DraftLineDto[]) => text(render(createElement(PublishConfirmModal, { summary: computePublishSummary(drafts.map((d) => resolveDraft(d, undefined, false))), drafts, shops, onClose: () => undefined, onDone: () => undefined })));

  it("says what enters each shop in one table, what changes in one sentence, and one notice for the doubts", () => {
    const page = dialog([tomato, lettuce]);
    expect(page).toMatch(/Tienda 1\n1\n3\n18,000\n/);
    expect(page).toMatch(/Tienda 2\n–\n–\n–\n/);
    expect(page).toContain("Cambia 1 precio. Hay 1 producto nuevo.");
    expect(page).toContain("17 cajas");
    expect(page).toContain("Revisa estos antes de publicar: Lechuga.");
  });
});

describe("the words of the scans", () => {
  const MACHINE = /\bIA\b|[Cc]onfianza|[Cc]oincidencia|[Dd]etectad/;

  it("ask to check what the photo shows, without the machine's own", () => {
    const analysis = makeAnalysis({ matched_invoice_line_id: tomato.invoice_line_id, confidence_score: 0.9, detected_crate_count: 3, detected_produce: "Tomate Daniela", detected_crate_brand: "Huerta Sol" });
    const modal = (over: Partial<typeof analysis>) => text(render(createElement(AssignShopModal, { analysis: { ...analysis, ...over }, photoUrl: "/x.jpg", lines: [tomato, lettuce], shops, onClose: () => undefined, onRetake: () => undefined, onDone: () => undefined })));
    expect(modal({})).toContain("En la foto se ven 3 cajas de Tomate Daniela, marca Huerta Sol.");
    expect(modal({ detected_crate_count: 0 })).toContain("En la foto no se ven cajas. Pon tú el número.");
    expect(modal({ detected_crate_count: 12 })).toContain("pero en la factura solo quedan");
    expect(modal({ confidence_score: 0.2 })).toContain("En la foto no queda claro qué producto es. Elígelo en la factura.");
    for (const page of [modal({}), modal({ detected_crate_count: 0 }), modal({ detected_crate_count: 12 }), modal({ confidence_score: 0.2 })]) expect(page).not.toMatch(MACHINE);
  });

  it("say what is being done and what was read", () => {
    const pages = [
      render(createElement(InvoiceScanNotice, { state: { status: "uploading", files: 2, requests: 1 }, onClose: () => undefined })),
      render(createElement(CrateScanNotice, { state: { status: "analyzing", photoUrl: "/x.jpg" }, onClose: () => undefined, onRetake: () => undefined })),
      render(createElement(CorrectUnloadingModal, { line: lettuce, shops, onClose: () => undefined })),
    ].map(text);
    expect(pages[0]).toContain("Leyendo las facturas.");
    expect(pages[1]).toContain("Contando las cajas de la foto.");
    expect(pages[2]).toContain("en la foto se contaron 4");
    for (const page of pages) expect(page).not.toMatch(MACHINE);
  });

  it("show a line left out as a line not saved, not as a file that could not be read", () => {
    const message = "Línea «Frambuesa» descartada: salen 0,050 kg por caja. Añádela con «Añadir a mano».";
    const result = { invoices: [], errors: [{ file: "bosque.jpg", code: "INVALID_LINE", message }] } as unknown as Parameters<typeof InvoiceScanSummary>[0]["result"];
    const page = text(render(createElement(InvoiceScanSummary, { result, onClose: () => undefined })));
    expect(page).toContain("Líneas sin guardar");
    expect(page).toContain(message);
    expect(page).not.toContain("Archivos que no se han podido leer");

    const fileErrors = [{ file: "bosque.jpg", code: "INVALID_LINE", message }];
    const refused = { status: "error" as const, code: "NO_SAVED_LINES", message: "No se ha guardado ninguna línea de las facturas.", fileErrors };
    const failed = text(render(createElement(InvoiceScanNotice, { state: refused, onClose: () => undefined })));
    expect(failed).toContain("No se ha guardado ninguna línea");
    expect(failed).toContain(message);
    expect(failed).not.toContain("No se han podido leer las facturas");
  });

  it("list an invoice as a table, with what to check under the product", () => {
    const line = { invoice_line_id: lettuce.invoice_line_id, product_id: lettuce.product_id, normalized_product_name: "Lechuga", brand_on_invoice: null, crates_bought: 10, total_weight_kg: 80, cost_per_kg: 0.9525, needs_review: true, review_reasons: ["El peso no cuadra con las cajas"] };
    const result = { invoices: [{ invoice_id: invoice.invoice_id, supplier_name: "Frutas Ebro SL", invoice_number: "A-100", duplicate: true, lines: [line] }], errors: [] } as unknown as Parameters<typeof InvoiceScanSummary>[0]["result"];
    const page = text(render(createElement(InvoiceScanSummary, { result, onClose: () => undefined })));
    expect(page).toContain("1 factura con 1 línea, 1 por revisar.");
    expect(page).toContain("Esta factura ya estaba registrada: no se ha duplicado.");
    expect(page).toMatch(/Lechuga\nEl peso no cuadra con las cajas\n10\n80,000\n0,95\n/);
  });
});

describe("the cost and the leftovers on screen (CDN)", () => {
  const kiwi = makeDraft({
    product_name: "Kiwi",
    category_bracket: "Fruta",
    cost_per_kg: 2.56,
    product_current_price_per_kg: 3.65,
    last_purchase: { cost_per_kg: 2.17, supplier_name: "Frutas Ebro SL", invoice_date: "2026-12-14" },
  });
  const forgotten = makeDraft({ product_name: "Cebolla", status: "published", published_at: "2026-12-07T08:00:00+00:00", crates_bought: 1 });

  it("says in the row how the cost moved and starts at the price the shops have", () => {
    const page = workspace({ drafts: [kiwi] });
    expect(text(page)).toContain("sube 18 %");
    expect(text(page)).toContain("Antes, 2,17 el 14 de diciembre.");
    expect(page).toContain('value="3,65"');
    expect(page).toContain('value="36,44"');
  });

  it("folds old crates into one line, which is not the next step (D5)", () => {
    const page = workspace({ openPublished: [forgotten] });
    expect(text(page)).toContain("Cajas de otros días sin descargar");
    expect(text(page)).toContain("Escanea las facturas");
    expect(page).not.toContain("Cajas por descargar de productos ya publicados");
  });

  it("shows no cost change and no folded line with the switch off (D6)", () => {
    const off_ = [off("purchase_check")];
    expect(text(workspace({ drafts: [kiwi] }, off_))).not.toContain("sube 18 %");
    expect(text(workspace({ openPublished: [forgotten] }, off_))).not.toContain("Cajas de otros días");
  });
});
