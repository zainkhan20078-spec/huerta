"use client";

import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/cn";

export interface DayChoice {
  day: string;
  href: string;
  /** "Hoy, lunes 28 de diciembre" */
  label: string;
  /** What is special about it: "Cerrado por Año Nuevo", "Nochevieja". */
  note?: string;
}

/**
 * The calendar key: the days that are usually wanted, one tap each, and room for a way to reach
 * any other (`children`). Give it a `key` with the shown day, so choosing one closes it.
 */
export function DayDialog({ title, days, shown, children }: { title: string; days: readonly DayChoice[]; shown: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label="Elegir otro día" variant="secondary" icon={<CalendarDays aria-hidden />} onClick={() => setOpen(true)} />
      {open && (
        <Modal open onClose={() => setOpen(false)} title={title}>
          <ul className="flex flex-col divide-y divide-line rounded-key border border-line">
            {days.map((d) => {
              const selected = d.day === shown;
              return (
                <li key={d.day}>
                  <Link
                    href={d.href}
                    aria-current={selected ? "date" : undefined}
                    onClick={() => setOpen(false)}
                    className={cn("num flex min-h-16 flex-col justify-center rounded-key px-4 focus-visible:-outline-offset-4", selected ? "bg-ink text-white focus-visible:outline-white" : "active:bg-canvas")}
                  >
                    <span className="font-semibold">{d.label}</span>
                    {d.note && <span className={cn("text-sm", !selected && "text-ink-muted")}>{d.note}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
          {children}
        </Modal>
      )}
    </>
  );
}
