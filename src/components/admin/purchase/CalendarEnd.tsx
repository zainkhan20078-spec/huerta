"use client";

import { createContext, useContext, type ReactNode } from "react";

const Line = createContext<string | null>(null);

/** Hands the line about the holidays that run out (src/lib/forecast/calendar-notice.ts) from the layout to the screen's notice. */
export function CalendarEnd({ text, children }: { text: string | null; children: ReactNode }) {
  return <Line value={text}>{children}</Line>;
}

export const useCalendarEnd = (): string | null => useContext(Line);
