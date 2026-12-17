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
  it("shows the product name in the category ink on the category tint, plus a solid price band", () => {
    const html = plain(render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: null, pricePerKg: 1.89 }));
    expect(html).toContain(">Acelga</p>");
    expect(html).toContain(CATEGORY_VISUAL.Hortaliza.tint);
    expect(html).toContain(CATEGORY_VISUAL.Hortaliza.ink);
    expect(html).toContain("bg-ink");
    expect(html).toContain("1,89 €/kg");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("OFERTA");
  });

  it("treats an unsafe URL as no photo", () => {
    const html = render({ size: "card", name: "Nuez", category: "Frutos Secos", imageUrl: "javascript:alert(1)", pricePerKg: 7.9 });
    expect(html).not.toContain("<img");
    expect(html).toContain(CATEGORY_VISUAL["Frutos Secos"].tint);
    expect(html).toContain(">Nuez</p>");
  });

  it("shows the OFERTA badge and lets a marker replace the category glyph", () => {
    const marker = createElement("span", { "data-testid": "added" }, "✓");
    const html = render({ size: "card", name: "Caqui", category: "Fruta", imageUrl: null, pricePerKg: 2.5, promo: true, marker });
    expect(html).toContain(">OFERTA</span>");
    expect(html).toContain('data-testid="added"');
    expect(html).not.toContain("opacity-60");
  });

  it("renders a thumb as the tinted glyph only (no name, no price band)", () => {
    const html = render({ size: "thumb", name: "Patata", category: "Verdura", imageUrl: null });
    expect(html).toContain(CATEGORY_VISUAL.Verdura.tint);
    expect(html).not.toContain("Patata");
    expect(html).not.toContain("€/kg");
  });

  it("has a tint and ink class for every category", () => {
    for (const category of CATEGORY_BRACKETS) {
      const html = render({ size: "card", name: "X", category, imageUrl: null });
      expect(html, category).toContain(CATEGORY_VISUAL[category].tint);
      expect(html, category).toContain(CATEGORY_VISUAL[category].ink);
    }
  });
});

describe("ProductTile with a photo", () => {
  it("renders the photo under a scrim band with the name and the bold price", () => {
    const html = plain(render({ size: "card", name: "Acelga", category: "Hortaliza", imageUrl: "/img/acelga.jpg", pricePerKg: 1.89 }));
    expect(html).toContain('src="/img/acelga.jpg"');
    expect(html).toContain("bg-scrim");
    expect(html).toContain("1,89 €/kg");
    expect(html).toContain(">Acelga</p>");
    expect(html).not.toContain(CATEGORY_VISUAL.Hortaliza.tint);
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
