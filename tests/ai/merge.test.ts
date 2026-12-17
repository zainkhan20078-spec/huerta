import { describe, expect, it } from "vitest";
import type { ExtractedLineItem, InvoiceExtraction } from "@/lib/ai/invoice-extraction";
import { mergeInvoicePages, UNKNOWN_SUPPLIER_NAME, type FileExtraction } from "@/lib/ai/invoice-postprocess";

const TODAY = "2026-12-16";

function line(name: string, supplier: string | null = null): ExtractedLineItem {
  return {
    supplier_name: supplier,
    raw_product_name: name,
    normalized_product_name: name,
    category_bracket: "Fruta",
    brand_on_invoice: null,
    crates_bought: 2,
    total_weight_kg: 20,
    cost_per_kg: 1,
    line_total_eur: 20,
  };
}

function doc(overrides: Partial<InvoiceExtraction>): InvoiceExtraction {
  return {
    is_invoice_document: true,
    readable: true,
    unreadable_reason: "none",
    supplier_name: null,
    supplier_tax_id: null,
    invoice_number: null,
    invoice_date: null,
    line_items: [],
    ...overrides,
  };
}

function file(fileIndex: number, document: InvoiceExtraction, storageRef: string | null = `invoice-scans/2026/12/16/f${fileIndex}.jpg`): FileExtraction {
  return { fileIndex, fileName: `pagina-${fileIndex + 1}.jpg`, storageRef, document };
}

describe("mergeInvoicePages", () => {
  it("merges pages of the same invoice by normalised supplier + invoice number", () => {
    const merged = mergeInvoicePages(
      [
        file(0, doc({ supplier_name: "Frutas García, S.L.", invoice_number: "F-001", invoice_date: "2026-12-15", line_items: [line("Naranja")] })),
        file(1, doc({ supplier_name: "FRUTAS GARCIA SL", invoice_number: "f-001", supplier_tax_id: "B50123456", line_items: [line("Limón")] })),
        file(2, doc({ supplier_name: "Hortalizas del Ebro", invoice_number: "77", line_items: [line("Tomate")] })),
      ],
      TODAY,
    );
    expect(merged).toHaveLength(2);
    const [garcia, ebro] = merged;
    expect(garcia.supplier_name).toBe("Frutas García, S.L.");
    expect(garcia.invoice_number).toBe("F-001");
    expect(garcia.supplier_tax_id).toBe("B50123456"); // taken from page 2
    expect(garcia.invoice_date).toBe("2026-12-15");
    expect(garcia.source_files).toEqual(["pagina-1.jpg", "pagina-2.jpg"]);
    expect(garcia.file_indexes).toEqual([0, 1]);
    expect(garcia.source_image_paths).toEqual(["invoice-scans/2026/12/16/f0.jpg", "invoice-scans/2026/12/16/f1.jpg"]);
    expect(garcia.items.map((i) => i.raw_product_name)).toEqual(["Naranja", "Limón"]);
    expect(ebro.items).toHaveLength(1);
  });

  it("never merges files without an invoice number", () => {
    const merged = mergeInvoicePages(
      [
        file(0, doc({ supplier_name: "Frutas García", line_items: [line("A")] })),
        file(1, doc({ supplier_name: "Frutas García", line_items: [line("B")] })),
      ],
      TODAY,
    );
    expect(merged).toHaveLength(2);
    expect(merged.map((m) => m.invoice_number)).toEqual([null, null]);
  });

  it("does not merge different suppliers that share an invoice number", () => {
    const merged = mergeInvoicePages(
      [
        file(0, doc({ supplier_name: "Frutas García", invoice_number: "1", line_items: [line("A")] })),
        file(1, doc({ supplier_name: "Hortalizas Ebro", invoice_number: "1", line_items: [line("B")] })),
      ],
      TODAY,
    );
    expect(merged).toHaveLength(2);
  });

  it("never merges pages whose supplier could not be read, even with the same number", () => {
    const merged = mergeInvoicePages(
      [
        file(0, doc({ invoice_number: "125", line_items: [line("A")] })),
        file(1, doc({ invoice_number: "125", supplier_tax_id: "B50123456", line_items: [line("B")] })),
      ],
      TODAY,
    );
    expect(merged).toHaveLength(2);
    expect(merged.map((m) => [m.supplier_identified, m.invoice_number])).toEqual([
      [false, "125"],
      [false, "125"],
    ]);
  });

  it("follows upload order even when extractions arrive out of order", () => {
    const merged = mergeInvoicePages(
      [
        file(1, doc({ supplier_name: "S", invoice_number: "9", line_items: [line("Page 2")] })),
        file(0, doc({ supplier_name: "S", invoice_number: "9", line_items: [line("Page 1")] })),
      ],
      TODAY,
    );
    expect(merged[0].items.map((i) => i.raw_product_name)).toEqual(["Page 1", "Page 2"]);
  });

  it("falls back to the line-level supplier, then to an unidentified supplier", () => {
    const merged = mergeInvoicePages(
      [
        file(0, doc({ invoice_number: "5", line_items: [line("A", "Cooperativa Ebro"), line("B", "Cooperativa Ebro")] })),
        file(1, doc({ invoice_number: "6", line_items: [line("C")] })),
      ],
      TODAY,
    );
    expect(merged[0].supplier_name).toBe("Cooperativa Ebro");
    expect(merged[0].supplier_identified).toBe(true);
    expect(merged[1].supplier_name).toBe(UNKNOWN_SUPPLIER_NAME);
    expect(merged[1].supplier_identified).toBe(false);
  });

  it("skips failed uploads in source_image_paths and drops invalid header values", () => {
    const merged = mergeInvoicePages(
      [file(0, doc({ supplier_name: "S", invoice_number: "1", supplier_tax_id: "not-a-cif", invoice_date: "31/12/2026", line_items: [line("A")] }), null)],
      TODAY,
    );
    expect(merged[0].source_image_paths).toEqual([]);
    expect(merged[0].supplier_tax_id).toBeNull();
    expect(merged[0].invoice_date).toBeNull();
  });
});
