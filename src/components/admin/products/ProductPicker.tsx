"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { TextField } from "@/components/ui/TextField";
import { searchText } from "@/lib/day-close/view";
import { formatPriceNumber } from "@/lib/money";
import type { PriceBookRow } from "@/lib/price-book";

/** Every published product by name; typing filters, accents or not. */
export function ProductPicker({ products, onPick }: { products: readonly PriceBookRow[]; onPick: (productId: string) => void }) {
  const [query, setQuery] = useState("");
  // After the dialog has opened: showModal() would otherwise leave the focus on its close key.
  useEffect(() => {
    document.getElementById("price-search")?.focus();
  }, []);
  if (products.length === 0) return <p className="text-ink-muted">Todavía no hay productos publicados. El precio se pone al publicar la primera entrega.</p>;
  const needle = searchText(query.trim());
  const shown = products.filter((p) => searchText(p.name).includes(needle));
  return (
    <div className="flex flex-col gap-3">
      <TextField id="price-search" label="Producto" value={query} onValueChange={setQuery} autoComplete="off" enterKeyHint="search" />
      {shown.length === 0 ? (
        <p className="text-ink-muted">Ningún producto con ese nombre.</p>
      ) : (
        <ul className="rounded-card border border-line">
          {shown.map((p) => (
            <li key={p.product_id} className="border-line not-first:border-t">
              <button type="button" onClick={() => onPick(p.product_id)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 text-left active:bg-canvas">
                <span className="font-semibold">{p.name}</span>
                <span className="num flex shrink-0 items-center gap-1">
                  {p.sold_by === "unit" ? (p.unit_price === null ? "s/d" : `${formatPriceNumber(p.unit_price)} €/ud`) : p.price_per_kg === null ? "s/d" : `${formatPriceNumber(p.price_per_kg)} €/kg`}
                  <ChevronRight className="size-5 text-ink-muted" aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
