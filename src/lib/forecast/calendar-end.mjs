/**
 * The list of holidays (public.calendar_events) ends some day, and somebody has to add the next year.
 * From three months before, the owner reads it in Compra (calendar-notice.ts), `npm run check` warns
 * and a weekly job on GitHub fails (scripts/check-calendar.mjs). Aragón's list comes out in autumn.
 *
 * Plain .mjs with JSDoc types so that Node scripts and the Next.js server can both import it.
 */
export const CALENDAR_NOTICE_DAYS = 92;

/**
 * Days of the calendar that are left after `today`; negative once it has ended.
 * @param {string} last its last day, "YYYY-MM-DD"
 * @param {string} today "YYYY-MM-DD"
 * @returns {number}
 */
export const calendarDaysLeft = (last, today) => Math.round((Date.parse(last) - Date.parse(today)) / 86_400_000);
