import { describe, expect, it } from "vitest";
import {
  alignColumns,
  balanceFenceChunks,
  balanceHtmlChunks,
  chunkText,
  crateWord,
  escapeHtml,
  escapeXml,
  fmtCrates,
  fmtEur,
  fmtInt,
  fmtIsoDate,
  fmtKg,
  fmtPercent,
  styleKit,
} from "@/lib/bot/format";

describe("escaping", () => {
  it("escapes Telegram HTML and XML", () => {
    expect(escapeHtml(`a<b>&"c"`)).toBe(`a&lt;b&gt;&amp;"c"`);
    expect(escapeXml(`a<b>&"c"'`)).toBe("a&lt;b&gt;&amp;&quot;c&quot;&apos;");
  });

  it("style kits escape only where the channel needs it", () => {
    expect(styleKit("telegram-html").bold("A&B")).toBe("<b>A&amp;B</b>");
    expect(styleKit("telegram-html").mono(["<x>"])).toBe("<pre>&lt;x&gt;</pre>");
    expect(styleKit("whatsapp").bold("A&B")).toBe("*A&B*");
    expect(styleKit("plain").bold("A&B")).toBe("A&B");
  });
});

describe("number formatting", () => {
  it("renders exact grams with 3 decimals per locale", () => {
    expect(fmtKg(12345, "es")).toBe("12,345 kg");
    expect(fmtKg(12345, "en")).toBe("12.345 kg");
    expect(fmtKg(1, "es")).toBe("0,001 kg");
    expect(fmtKg(0, "en")).toBe("0.000 kg");
  });

  it("renders euros and percentages per locale", () => {
    // es-ES puts a no-break space before the euro sign.
    expect(fmtEur(12.5, "es")).toBe("12,50 €");
    expect(fmtEur(12.5, "en")).toBe("€12.50");
    expect(fmtPercent(34.28, "es")).toBe("34,3 %");
    expect(fmtPercent(34.25, "en")).toBe("34.3%");
  });

  it("groups the thousands of integers like the € and kg figures (es: '1.234')", () => {
    expect(fmtInt(1234, "es")).toBe("1.234");
    expect(fmtInt(12, "es")).toBe("12");
    expect(fmtInt(1234, "en")).toBe("1,234");
  });

  it("groups one-decimal figures with the app-wide es rule (money.ts)", () => {
    expect(fmtPercent(1234.56, "es")).toBe("1.234,6 %");
    expect(fmtPercent(1234.56, "en")).toBe("1,234.6%");
    expect(fmtCrates(1234.5, "es")).toBe("1.234,5");
    expect(fmtCrates(4.25, "en")).toBe("4.3");
  });

  it("names crates in the right number", () => {
    expect([crateWord(1, "es"), crateWord(2, "es"), crateWord(0, "en"), crateWord(1, "en")]).toEqual(["caja", "cajas", "crates", "crate"]);
    expect([crateWord(0, "es"), crateWord(1234, "es"), crateWord(1_000_000, "es"), crateWord(2, "en")]).toEqual(["cajas", "cajas", "cajas", "crates"]);
  });

  it("formats ISO dates without timezone shifts", () => {
    expect(fmtIsoDate("2026-12-16")).toBe("16/12/2026");
    expect(() => fmtIsoDate("16/12/2026")).toThrow();
  });
});

describe("alignColumns", () => {
  it("left/right aligns monospace columns", () => {
    expect(
      alignColumns(
        [
          ["Shop 1", "1,000 kg", "2,00 €"],
          ["Total 3 tiendas", "12,345 kg", "20,00 €"],
        ],
        ["left", "right", "right"],
      ),
    ).toEqual(["Shop 1            1,000 kg   2,00 €", "Total 3 tiendas  12,345 kg  20,00 €"]);
  });
});

describe("chunkText", () => {
  it("returns short texts unchanged", () => {
    expect(chunkText("hola", 100)).toEqual(["hola"]);
    expect(chunkText("", 100)).toEqual([]);
  });

  it("splits on line boundaries, never exceeding the limit and keeping every line in order", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${String(i).padStart(2, "0")} ${"x".repeat(20)}`);
    const chunks = chunkText(lines.join("\n"), 200);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(200);
    expect(chunks.join("\n").split("\n")).toEqual(lines);
  });

  it("prefers paragraph breaks so report blocks stay together", () => {
    const block = (n: number) => [`Producto ${n}`, "a".repeat(30), "b".repeat(30)].join("\n");
    const text = [block(1), block(2), block(3)].join("\n\n");
    const chunks = chunkText(text, 160);
    expect(chunks[0]).toBe([block(1), block(2)].join("\n\n"));
    expect(chunks[1]).toBe(block(3));
  });

  it("hard-splits lines longer than the limit", () => {
    const chunks = chunkText("y".repeat(45), 20);
    expect(chunks).toEqual(["y".repeat(20), "y".repeat(20), "y".repeat(5)]);
  });
});

describe("chunk balancing", () => {
  it("closes and re-opens HTML tags across chunks", () => {
    expect(balanceHtmlChunks(["<b>Title</b>\n<pre>a\nb", "c\nd</pre>\nend"])).toEqual(["<b>Title</b>\n<pre>a\nb</pre>", "<pre>c\nd</pre>\nend"]);
  });

  it("re-balances WhatsApp ``` fences", () => {
    expect(balanceFenceChunks(["*T*\n```a\nb", "c```\nend", "plain"])).toEqual(["*T*\n```a\nb```", "```c```\nend", "plain"]);
  });
});
