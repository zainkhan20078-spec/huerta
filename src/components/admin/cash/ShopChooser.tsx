"use client";

import Link from "next/link";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";

/** The shops as one chooser of links, like AdminNav. A client file: the segment classes live in one. */
export function ShopChooser({ shops, chosen }: { shops: readonly { id: number; name: string; href: string }[]; chosen: number }) {
  return (
    <nav aria-label="Tienda" className={segmentGroupClass({})}>
      {shops.map((s) => (
        <Link key={s.id} href={s.href} aria-current={s.id === chosen ? "page" : undefined} className={segmentClass({ selected: s.id === chosen })}>
          {s.name}
        </Link>
      ))}
    </nav>
  );
}
