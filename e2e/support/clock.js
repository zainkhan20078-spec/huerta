/**
 * The suite's clock. The app's day ends at 06:00 (an evening closed at 00:40 is yesterday's) while a sale
 * belongs to the calendar day, so a spec that sells and then closes cannot run in those hours, and no shop
 * sells then. Run at night, the whole suite therefore happens at midday of the same Madrid date: the server
 * (NODE_OPTIONS --require), the database inside it, the test runner and every browser, all shifted by the
 * same number of milliseconds. By day the real clock is used and nothing is touched.
 *
 * Plain CommonJS and self-contained: Node preloads it, and browsers get `shiftClock` as an init script.
 */
function shiftClock(ms) {
  const Real = Date;
  if (!ms || Real.shiftedBy !== undefined) return;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length > 0 ? args : [target.now() + ms], newTarget),
    apply: (target) => new target(target.now() + ms).toString(),
    get: (target, key) => (key === "now" ? () => target.now() + ms : key === "shiftedBy" ? ms : Reflect.get(target, key)),
  });
}

/** By day (07:00 to 21:00 in Madrid) nothing; else what brings `now` to 12:00 of the same Madrid date. */
function nightShiftMs(now) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const of = (type) => Number(parts.find((p) => p.type === type).value);
  const hour = of("hour");
  return hour >= 7 && hour < 21 ? 0 : ((12 - hour) * 60 - of("minute")) * 60_000;
}

module.exports = { shiftClock, nightShiftMs };
shiftClock(Number(process.env.E2E_CLOCK_MS ?? 0));
