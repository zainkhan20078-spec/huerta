// The next customer buys the same product at the same simulated weight: does the till take it?
import { tmpdir } from "node:os";
import { startDemo } from "./server.mjs";
import { launch, LAPTOP, openTill, person, PHONE, recorder, scaleKey, sell, tile } from "./kit.mjs";

const rec = recorder(process.env.LOAD_OUT ?? `${tmpdir()}/huerta-repeat-product`);
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200));
const browser = await launch();
try {
  for (const [name, device] of [["phone", PHONE], ["laptop", LAPTOP]]) {
    const p = await person(browser, rec, name, server.url, device, {});
    await openTill(p, 1);
    await sell(p, [["Banana", 500]]);
    await p.page.waitForTimeout(8000); // the "Cobrado" confirmation is over
    if (process.env.PRESS_WEIGHT === "1") await scaleKey(p.page, 500).click();
    await tile(p.page, "Banana").click();
    await p.page.waitForTimeout(500);
    const notice = await p.page.getByText(/ya está en el ticket/).first().innerText().catch(() => null);
    console.log(`${name}: second customer, same product and weight: Cobrar ${(await p.page.getByRole("button", { name: "Cobrar" }).isEnabled()) ? "enabled (added)" : "disabled (not added)"}; notice: ${notice}`);
    await p.shot("repeat");
    await p.close();
  }
} finally {
  await browser.close();
  server.stop();
}
