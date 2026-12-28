import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATEGORY_VISUAL } from "@/components/product/CategoryIcon";
import { ProductTile, type ProductTileProps } from "@/components/product/ProductTile";
import { CATEGORY_BRACKETS } from "@/lib/contracts";

const render = (props: ProductTileProps) => renderToStaticMarkup(createElement(ProductTile, props));
/** Intl separates the amount from "€" with a no-break space. */
const plain = (html: string) => html.replace(/ /g, " ");

const OWN_PHOTO = "https://abc123.supabase.co/storage/v1/object/public/product-images/products/acelga.webp";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ProductTile without a photo", () => {
  it("shows the name under the category strip, with the price card", () => {
    const html = plain(render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: null, pricePerKg: 1.89 }));
    expect(html).toContain(">Acelga</p>");
    expect(html).toContain(CATEGORY_VISUAL.Hortaliza.strip);
    expect(html).toContain("bg-pizarra");
    expect(html).toContain(">1,89</span>");
    expect(html).toContain(">€/kg</span>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("OFERTA");
  });

  it("treats an unsafe URL as no photo", () => {
    const html = render({ size: "card", name: "Nuez", category: "Frutos Secos", imageUrl: "javascript:alert(1)", pricePerKg: 7.9 });
    expect(html).not.toContain("<img");
    expect(html).toContain(CATEGORY_VISUAL["Frutos Secos"].strip);
    expect(html).toContain(">Nuez</p>");
  });

  it("turns the price card yellow and heads it OFERTA, and shows the marker", () => {
    const marker = createElement("span", { "data-testid": "added" }, "✓");
    const html = render({ size: "card", name: "Caqui", category: "Fruta", imageUrl: null, pricePerKg: 2.5, promo: true, marker });
    expect(html).toContain(">OFERTA</span>");
    expect(html).toContain("bg-cartel");
    expect(html).not.toContain("bg-pizarra");
    expect(html).toContain('data-testid="added"');
  });

  it("keeps the OFERTA card while the price is still missing", () => {
    const html = render({ size: "card", name: "Caqui", category: "Fruta", imageUrl: null, promo: true });
    expect(html).toContain(">OFERTA</span>");
    expect(html).not.toContain("€/kg");
  });

  it("renders a thumb as the strip and the category glyph only (no name, no price card)", () => {
    const html = render({ size: "thumb", name: "Patata", category: "Verdura", imageUrl: null });
    expect(html).toContain(CATEGORY_VISUAL.Verdura.strip);
    expect(html).toContain("<svg");
    expect(html).not.toContain("Patata");
    expect(html).not.toContain("€/kg");
  });

  it("has a strip colour for every category", () => {
    for (const category of CATEGORY_BRACKETS) {
      const html = render({ size: "card", name: "X", category, imageUrl: null });
      expect(html, category).toContain(CATEGORY_VISUAL[category].strip);
    }
  });
});

describe("ProductTile with a photo", () => {
  it("renders the photo with the price card and leaves the name to the caller", () => {
    const html = plain(render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: "/img/acelga.jpg", pricePerKg: 1.89 }));
    expect(html).toContain('src="/img/acelga.jpg"');
    expect(html).toContain(">1,89</span>");
    expect(html).not.toContain("Acelga");
    expect(html).not.toContain(CATEGORY_VISUAL.Hortaliza.strip);
    expect(html).not.toContain("grayscale");
  });

  it("greys the photo and the price card when the shop has none left", () => {
    const html = render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: "/img/acelga.jpg", pricePerKg: 1.89, soldOut: true });
    expect(html).toContain("grayscale");
    expect(html).toContain("bg-line");
    expect(html).not.toContain("bg-pizarra");
  });

  it("mutes a sold-out tile without a photo: grey strip, grey price card, muted name", () => {
    const html = render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: null, pricePerKg: 1.89, promo: true, soldOut: true });
    expect(html).not.toContain(CATEGORY_VISUAL.Hortaliza.strip);
    expect(html).not.toContain("bg-cartel");
    expect(html).toContain("text-ink-muted");
    expect(html).toContain(">OFERTA</span>");
  });

  it("steps long names down a size so they fit two lines", () => {
    const size = (name: string, promo = false) =>
      render({ size: "card", name, category: "Otros", imageUrl: null, promo }).match(/<p class="cartel[^"]*?\s(text-(?:base|lg|xl|2xl|3xl))\b/)?.[1];
    expect(size("Naranja")).toBe("text-3xl");
    expect(size("Espárrago Triguero")).toBe("text-2xl");
    expect(size("Espárrago Blanco de Navarra")).toBe("text-xl");
    expect(size("Borraja de la Huerta de Zaragoza")).toBe("text-lg");
    expect(size("Aceituna Negra de Aragón Arrugada en Aceite")).toBe("text-base");
    // The OFERTA card is taller than the plain one.
    expect(size("Lechuga Iceberg")).toBe("text-3xl");
    expect(size("Lechuga Iceberg", true)).toBe("text-2xl");
  });

  it("goes through /_next/image only for this project's product-images bucket", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc123.supabase.co");
    expect(render({ size: "thumb", name: "Acelga", category: "Hortaliza", imageUrl: OWN_PHOTO })).toContain("/_next/image?url=");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://other.supabase.co");
    const html = render({ size: "thumb", name: "Acelga", category: "Hortaliza", imageUrl: OWN_PHOTO });
    expect(html).not.toContain("/_next/image");
    expect(html).toContain(`src="${OWN_PHOTO}"`);
  });
});
