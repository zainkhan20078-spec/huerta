import { describe, expect, it } from "vitest";
import { scaleParts } from "@/components/pos/ScaleControls";
import type { ScaleSnapshot } from "@/lib/scale/types";

/** Decision 75: a shop whose till is off weighs nothing on the tablet until a scale is connected to it. */

const ALL: ScaleSnapshot["status"][] = ["connected", "connecting", "simulated", "unsupported", "error", "idle"];

describe("the scale in the till's header", () => {
  it("is all there where the tablet sells, whatever the scale does", () => {
    for (const status of ALL) expect(scaleParts(true, status)).toEqual({ weight: true, connection: true });
  });

  it("where the till is off, shows the weight only with a scale, and says nothing about one that never was", () => {
    expect(Object.fromEntries(ALL.map((s) => [s, scaleParts(false, s)]))).toEqual({
      connected: { weight: true, connection: true },
      simulated: { weight: true, connection: true },
      // Somebody is connecting one, or it failed: that is said, without a weight.
      connecting: { weight: false, connection: true },
      error: { weight: false, connection: true },
      unsupported: { weight: false, connection: false },
      idle: { weight: false, connection: false },
    });
  });
});
