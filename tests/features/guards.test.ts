import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DayCloseLayout from "@/app/admin/cierre/layout";
import TomorrowBuyingLayout from "@/app/admin/compra/layout";
import { featureOn } from "@/lib/features/server";

const connection = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/features/server", () => ({ featureOn: vi.fn() }));
// connection() needs a real request; the layouts wait for one so nothing is decided while building.
vi.mock("next/server", () => ({ connection }));
vi.mock("@/lib/forecast/calendar-notice", () => ({ calendarNotice: () => null, loadCalendarEnd: async () => null }));

/** The screens of the day-close work are guarded here, by folder, whatever their pages do. */
describe("screens switched off in Funciones", () => {
  beforeEach(() => {
    vi.mocked(featureOn).mockReset();
  });

  it.each([
    ["day_close", DayCloseLayout],
    ["tomorrow_buying", TomorrowBuyingLayout],
  ] as const)("%s cannot be opened while off", async (key, Layout) => {
    vi.mocked(featureOn).mockResolvedValue(true);
    expect(renderToStaticMarkup((await Layout({ children: "pantalla" })) as ReactElement)).toBe("pantalla");
    expect(connection).toHaveBeenCalled();
    vi.mocked(featureOn).mockResolvedValue(false);
    await expect(Layout({ children: "pantalla" })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(featureOn).toHaveBeenLastCalledWith(key);
  });
});
