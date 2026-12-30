import { addDays, formatLongDayEs, formatTimeMadrid, madridToday } from "@/lib/time";

/** "lunes 28 de diciembre a las 21:40": also read days later, so never "ayer". */
export const savedText = (at: number): string => `${formatLongDayEs(madridToday(new Date(at)))} a las ${formatTimeMadrid(new Date(at))}`;

/** "martes 29 de diciembre, 21:05": what a device believes it is now. Somebody who reads it knows better. */
export const nowText = (now: number): string => `${formatLongDayEs(madridToday(new Date(now)))}, ${formatTimeMadrid(new Date(now))}`;

/** "de hoy a las 10:12", "de ayer a las 21:40", "del lunes 28 de diciembre a las 21:40". */
export function ageText(at: number, now: number): string {
  const [day, today] = [madridToday(new Date(at)), madridToday(new Date(now))];
  if (day === today) return `de hoy a las ${formatTimeMadrid(new Date(at))}`;
  if (day === addDays(today, -1)) return `de ayer a las ${formatTimeMadrid(new Date(at))}`;
  return `del ${savedText(at)}`;
}

export const fromAnotherDay = (at: number, now: number): boolean => madridToday(new Date(at)) !== madridToday(new Date(now));
