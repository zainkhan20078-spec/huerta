import { describe, expect, it } from "vitest";
import { CLOCK_WARNING_MS, correctedTime } from "@/lib/closing/clock";
import { TillClock } from "@/lib/offline/till-clock";
import { madridToday } from "@/lib/time";

const HOUR = 3_600_000;
/** Madrid is UTC+1 in December. */
const at = (text: string) => Date.parse(text);

function clockAt(real: string, wrongBy: number): { clock: TillClock; device: Date } {
  const device = at(real) + wrongBy;
  const clock = new TillClock(() => device);
  clock.observe(new Date(at(real)).toISOString());
  return { clock, device: new Date(device) };
}

describe("TillClock", () => {
  it("before the server has said anything, it is the tablet's own clock", () => {
    const clock = new TillClock(() => at("2026-12-28T21:30:00Z"));
    expect([clock.day(), clock.now().toISOString(), clock.wrongBy()]).toEqual(["2026-12-28", "2026-12-28T21:30:00.000Z", 0]);
    clock.observe(undefined);
    clock.observe("nonsense");
    expect(clock.wrongBy()).toBe(0);
  });

  it("three hours ahead at 22:30 on the 28th: it is still the 28th, and the till can say so", () => {
    const { clock } = clockAt("2026-12-28T21:30:00Z", 3 * HOUR);
    expect(clock.day()).toBe("2026-12-28");
    expect(clock.now().toISOString()).toBe("2026-12-28T21:30:00.000Z");
    expect(clock.wrongBy()).toBe(-3 * HOUR);
    expect(Math.abs(clock.wrongBy())).toBeGreaterThan(CLOCK_WARNING_MS);
  });

  it("three hours behind at 01:00 on the 29th: it is the 29th", () => {
    expect(clockAt("2026-12-29T00:00:00Z", -3 * HOUR).clock.day()).toBe("2026-12-29");
  });

  it("90 seconds off is the network: nothing moves", () => {
    const { clock, device } = clockAt("2026-12-28T12:00:00Z", 90_000);
    expect([clock.wrongBy(), clock.now().getTime()]).toEqual([0, device.getTime()]);
  });

  it("puts a time of the tablet's own clock on its day", () => {
    const { clock } = clockAt("2026-12-28T21:30:00Z", 3 * HOUR);
    expect(clock.day(new Date("2026-12-28T01:30:00Z"))).toBe("2026-12-27"); // really 23:30 on the 27th
  });

  it("never names a day the server would refuse, however far off and however close to midnight", () => {
    for (const off of [-3 * HOUR, -240_001, -125_000, -121_000, -119_000, -30_000, 0, 30_000, 119_000, 121_000, 125_000, 240_001, 3 * HOUR]) {
      for (let second = -300; second <= 300; second += 10) {
        const real = at("2026-12-28T23:00:00Z") + second * 1000;
        const { clock, device } = clockAt(new Date(real).toISOString(), off);
        // The answer takes a moment more or less than the poll did: the server may land on the other side of its 2 minutes.
        for (const late of [0, 1_500, 4_000]) {
          const now = new Date(real + late);
          const made = correctedTime(device.toISOString(), device.toISOString(), now);
          const madeOn = madridToday(new Date(Math.min(Date.parse(made), now.getTime())));
          expect(clock.day() <= madeOn, `${off} ms off, ${second} s from midnight`).toBe(true);
        }
      }
    }
  });
});
