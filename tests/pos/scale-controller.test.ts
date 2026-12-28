import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkScaleWeight } from "@/lib/pos/weighing";
import { ScaleController, SIMULATOR_SETTLE_MS, type PortLike, type ScaleControllerDeps, type SerialLike } from "@/lib/scale/controller";
import type { SavedPortInfo } from "@/lib/scale/settings";

const enc = new TextEncoder();

class FakePort implements PortLike {
  opened: SerialOptions[] = [];
  closeCalls = 0;
  written: number[][] = [];
  isOpen = false;
  failOpen: string | null = null;
  private stream: ReadableStream<Uint8Array> | null = null;
  private ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  private sink: WritableStream<Uint8Array> | null = null;

  constructor(private readonly info: SerialPortInfo = { usbVendorId: 0x0403, usbProductId: 0x6001 }) {}

  get readable(): ReadableStream<Uint8Array> | null {
    return this.isOpen ? this.stream : null;
  }
  get writable(): WritableStream<Uint8Array> | null {
    return this.isOpen ? this.sink : null;
  }
  async open(options: SerialOptions): Promise<void> {
    if (this.failOpen) throw new DOMException("cannot open", this.failOpen);
    if (this.isOpen) throw new DOMException("already open", "InvalidStateError");
    this.opened.push(options);
    this.isOpen = true;
    this.stream = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
    });
    this.sink = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.written.push(Array.from(chunk));
      },
    });
  }
  async close(): Promise<void> {
    this.closeCalls += 1;
    this.isOpen = false;
  }
  getInfo(): SerialPortInfo {
    return this.info;
  }
  /** Bytes coming from the scale. */
  send(text: string): void {
    this.ctrl?.enqueue(enc.encode(text));
  }
  /** The device closes its stream (cable pulled mid-read). */
  endStream(): void {
    this.ctrl?.close();
  }
}

class FakeSerial implements SerialLike {
  ports: PortLike[] = [];
  requestPort = vi.fn<(options?: SerialPortRequestOptions) => Promise<PortLike>>();
  private readonly listeners = new Map<string, Set<(ev: Event) => void>>();
  async getPorts(): Promise<PortLike[]> {
    return this.ports;
  }
  addEventListener(type: "connect" | "disconnect", listener: (ev: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: "connect" | "disconnect", listener: (ev: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  /** Web Serial fires connect/disconnect on the port and bubbles them to navigator.serial. */
  emit(type: "connect" | "disconnect", port: PortLike): void {
    const ev = new Event(type);
    Object.defineProperty(ev, "target", { value: port });
    for (const l of this.listeners.get(type) ?? []) l(ev);
  }
  listenerCount(): number {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
    return n;
  }
}

async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

function setup(opts: { serial?: FakeSerial | null; saved?: SavedPortInfo | null } = {}) {
  let clock = 1_000_000;
  const serial = opts.serial === undefined ? new FakeSerial() : opts.serial;
  const saved: SavedPortInfo[] = [];
  const ctl = new ScaleController({
    getSerial: () => serial,
    now: () => clock,
    loadSavedPort: () => opts.saved ?? null,
    savePort: (info) => saved.push(info),
  });
  return {
    ctl,
    serial,
    saved,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

beforeEach(() => {
  // Only intervals are faked (stale check + polling); promises and streams run normally.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sources switched off in Funciones", () => {
  it("neither simulates nor lets a simulation go on when the simulator is off", () => {
    const { ctl } = setup({ serial: null });
    ctl.start();
    ctl.enableSimulation();
    ctl.setSimulatedGrams(500);
    ctl.allowSources({ serial: true, simulator: false });
    expect(ctl.getSnapshot()).toMatchObject({ status: "unsupported", grams: 0 });
    ctl.enableSimulation();
    expect(ctl.getSnapshot().status).toBe("unsupported");
    ctl.allowSources({ serial: true, simulator: true });
    ctl.enableSimulation();
    expect(ctl.getSnapshot().status).toBe("simulated");
    ctl.stop();
  });

  it("closes the scale while it is off and reconnects it when it is back", async () => {
    const serial = new FakeSerial();
    const port = new FakePort();
    serial.ports = [port];
    const { ctl } = setup({ serial });
    ctl.allowSources({ serial: false, simulator: false });
    ctl.start();
    await settle();
    ctl.connect();
    await settle();
    expect(port.opened).toHaveLength(0);
    expect(serial.requestPort).not.toHaveBeenCalled();

    ctl.allowSources({ serial: true, simulator: false });
    await settle();
    expect(ctl.getSnapshot().status).toBe("connected");
    ctl.allowSources({ serial: false, simulator: false });
    await settle();
    expect(port.isOpen).toBe(false);
    expect(ctl.getSnapshot()).toMatchObject({ status: "idle", grams: 0 });
    ctl.stop();
  });
});

describe("ScaleController", () => {
  it("reports unsupported browsers and still allows the simulator", () => {
    const { ctl } = setup({ serial: null });
    ctl.start();
    expect(ctl.getSnapshot().status).toBe("unsupported");
    ctl.enableSimulation();
    ctl.setSimulatedGrams(20_000);
    expect(ctl.getSnapshot()).toMatchObject({ status: "simulated", grams: 15_000, stable: true });
    ctl.setSimulatedGrams(-5);
    expect(ctl.getSnapshot().grams).toBe(0);
    ctl.disableSimulation();
    expect(ctl.getSnapshot().status).toBe("unsupported");
    ctl.stop();
  });

  it("connects through the chooser, opens 8N1 at the configured baud rate and parses frames", async () => {
    const { ctl, serial, saved } = setup();
    const port = new FakePort();
    serial!.requestPort.mockResolvedValue(port);
    ctl.start();
    ctl.updateSettings({ baudRate: 4800, poll: "none" });
    ctl.connect();
    // requestPort must be called synchronously (user activation).
    expect(serial!.requestPort).toHaveBeenCalledTimes(1);
    expect(ctl.getSnapshot().status).toBe("connecting");
    await settle();
    expect(port.opened[0]).toEqual({ baudRate: 4800, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
    expect(ctl.getSnapshot()).toMatchObject({ status: "connected", portLabel: "USB FTDI (0403:6001)", error: null });
    expect(saved).toEqual([{ usbVendorId: 0x0403, usbProductId: 0x6001 }]);

    port.send("ST,GS,+  1.2");
    port.send("30kg\r\nUS,GS,+  0.990kg\r\n");
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ grams: 990, stable: false, stale: false });
    port.send("ST,GS,+  1.230kg\r\n");
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ grams: 1230, kg: 1.23, stable: true, overload: false });
    ctl.stop();
    await settle();
    expect(port.closeCalls).toBe(1);
  });

  it("flags a silent scale as stale (Sin señal) and recovers on the next frame", async () => {
    const { ctl, serial, advance } = setup();
    const port = new FakePort();
    serial!.requestPort.mockResolvedValue(port);
    ctl.start();
    ctl.connect();
    await settle();
    port.send("ST,GS,+  0.500kg\r\n");
    await settle();
    advance(2_500);
    vi.advanceTimersByTime(250);
    expect(ctl.getSnapshot()).toMatchObject({ stale: true, stable: false });
    port.send("ST,GS,+  0.500kg\r\n");
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ stale: false, stable: true, grams: 500 });
    ctl.stop();
  });

  it("dismissing the chooser returns to the previous state without an error", async () => {
    const { ctl, serial } = setup();
    serial!.requestPort.mockRejectedValue(new DOMException("No port selected", "NotFoundError"));
    ctl.start();
    await settle();
    ctl.connect();
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ status: "idle", error: null });

    ctl.enableSimulation();
    ctl.connect();
    await settle();
    expect(ctl.getSnapshot().status).toBe("simulated");
    ctl.stop();
  });

  it("shows a Spanish error when the port is busy", async () => {
    const { ctl, serial } = setup();
    const port = new FakePort();
    port.failOpen = "NetworkError";
    serial!.requestPort.mockResolvedValue(port);
    ctl.start();
    ctl.connect();
    await settle();
    expect(ctl.getSnapshot().status).toBe("error");
    expect(ctl.getSnapshot().error).toMatch(/No se pudo abrir la balanza/);
    ctl.stop();
  });

  it("detects a lost device and a physical unplug", async () => {
    const { ctl, serial } = setup();
    const port = new FakePort();
    serial!.requestPort.mockResolvedValue(port);
    ctl.start();
    ctl.connect();
    await settle();
    port.endStream();
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ status: "error", grams: 0 });
    expect(ctl.getSnapshot().error).toMatch(/Se perdió la conexión/);

    const port2 = new FakePort();
    serial!.requestPort.mockResolvedValue(port2);
    ctl.connect();
    await settle();
    expect(ctl.getSnapshot().status).toBe("connected");
    serial!.emit("disconnect", port2);
    await settle();
    expect(ctl.getSnapshot().error).toMatch(/Balanza desconectada/);
    expect(port2.isOpen).toBe(false);
    ctl.stop();
  });

  it("auto-reconnects to the saved device on start and on plug-in, but not after Desconectar", async () => {
    const other = new FakePort({ usbVendorId: 0x1a86, usbProductId: 0x7523 });
    const mine = new FakePort({ usbVendorId: 0x0403, usbProductId: 0x6001 });
    const { ctl, serial } = setup({ saved: { usbVendorId: 0x0403, usbProductId: 0x6001 } });
    serial!.ports = [other, mine];
    ctl.start();
    await settle();
    expect(mine.isOpen).toBe(true);
    expect(other.isOpen).toBe(false);
    expect(ctl.getSnapshot().status).toBe("connected");

    ctl.disconnect();
    await settle();
    expect(ctl.getSnapshot()).toMatchObject({ status: "idle", portLabel: null });
    expect(mine.isOpen).toBe(false);
    serial!.emit("connect", mine);
    await settle();
    expect(mine.isOpen).toBe(false);
    ctl.stop();
    expect(serial!.listenerCount()).toBe(0);
  });

  it("is restartable (React StrictMode mount -> unmount -> mount)", async () => {
    const port = new FakePort();
    const { ctl, serial } = setup();
    serial!.ports = [port];
    ctl.start();
    ctl.stop();
    ctl.start();
    await settle(10);
    expect(ctl.getSnapshot().status).toBe("connected");
    expect(port.isOpen).toBe(true);
    expect(serial!.listenerCount()).toBe(2);
    ctl.stop();
    await settle();
    expect(port.isOpen).toBe(false);
  });

  it("polls with W<CR><LF> or ENQ when configured", async () => {
    const { ctl, serial } = setup();
    const port = new FakePort();
    serial!.requestPort.mockResolvedValue(port);
    ctl.updateSettings({ baudRate: 9600, poll: "W" });
    ctl.start();
    ctl.connect();
    await settle();
    vi.advanceTimersByTime(200);
    await settle();
    expect(port.written[0]).toEqual([0x57, 0x0d, 0x0a]);
    ctl.updateSettings({ baudRate: 9600, poll: "ENQ" });
    vi.advanceTimersByTime(200);
    await settle();
    expect(port.written.at(-1)).toEqual([0x05]);
    ctl.updateSettings({ baudRate: 9600, poll: "none" });
    const count = port.written.length;
    vi.advanceTimersByTime(1_000);
    await settle();
    expect(port.written.length).toBe(count);
    ctl.stop();
  });

  it("reopens the port when the baud rate changes", async () => {
    const { ctl, serial } = setup();
    const port = new FakePort();
    serial!.requestPort.mockResolvedValue(port);
    ctl.start();
    ctl.connect();
    await settle();
    ctl.updateSettings({ baudRate: 2400, poll: "none" });
    await settle(10);
    expect(port.opened.map((o) => o.baudRate)).toEqual([9600, 2400]);
    expect(ctl.getSnapshot().status).toBe("connected");
    ctl.stop();
  });
});

describe("the practice scale of a real shop", () => {
  it("reads the chosen grams at once, still, and stops at 15 kg, as before the demo", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const ctl = new ScaleController({ getSerial: () => null, reducedMotion: () => false });
    ctl.start();
    ctl.enableSimulation();
    for (const [asked, grams] of [[1_003, 1_003], [500, 500], [500, 500], [1.6, 2], [20_000, 15_000], [-5, 0]]) {
      ctl.setSimulatedGrams(asked);
      expect(ctl.getSnapshot()).toMatchObject({ grams, kg: grams / 1000, stable: true, overload: false });
    }
    expect(vi.getTimerCount()).toBe(0); // nothing is left moving
    ctl.stop();
  });
});

describe("the public demo's counter scale", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  });

  function simulated(deps: ScaleControllerDeps = {}) {
    const ctl = new ScaleController({ getSerial: () => null, reducedMotion: () => false, ...deps });
    ctl.start();
    ctl.useCounterScale();
    ctl.enableSimulation();
    return ctl;
  }
  const reading = (ctl: ScaleController) => {
    const { grams, stable, overload } = ctl.getSnapshot();
    return { grams, stable, overload };
  };

  it("moves as unstable for a moment, then settles on 5 g divisions", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(1_003);
    const seen = [reading(ctl)];
    for (let ms = 100; ms < SIMULATOR_SETTLE_MS; ms += 100) {
      vi.advanceTimersByTime(100);
      seen.push(reading(ctl));
    }
    expect(seen.every((r) => !r.stable && r.grams % 5 === 0)).toBe(true);
    expect(new Set(seen.map((r) => r.grams)).size).toBeGreaterThan(2);
    vi.advanceTimersByTime(100);
    expect(reading(ctl)).toEqual({ grams: 1_005, stable: true, overload: false });
  });

  it("refuses a tap while moving, as with a real scale, and takes it once still", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(500);
    expect(checkScaleWeight(ctl.getSnapshot(), { simulator: true })).toMatchObject({ ok: false, problem: "unstable" });
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(checkScaleWeight(ctl.getSnapshot(), { simulator: true })).toEqual({ ok: true, grams: 500 });
  });

  it("returns to zero when the goods are lifted off", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(2_000);
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    ctl.setSimulatedGrams(0);
    expect(reading(ctl)).toMatchObject({ stable: false });
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(reading(ctl)).toEqual({ grams: 0, stable: true, overload: false });
  });

  it("shows overload above 15 kg", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(15_000);
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(reading(ctl)).toEqual({ grams: 15_000, stable: true, overload: false });
    ctl.setSimulatedGrams(20_000);
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(reading(ctl)).toEqual({ grams: 15_500, stable: false, overload: true });
    expect(checkScaleWeight(ctl.getSnapshot(), { simulator: true })).toMatchObject({ ok: false });
  });

  it("settles at once with reduced motion", () => {
    const ctl = simulated({ reducedMotion: () => true });
    ctl.setSimulatedGrams(750);
    expect(reading(ctl)).toEqual({ grams: 750, stable: true, overload: false });
  });

  it("rests exactly on the chosen weight, however often it is chosen", () => {
    const ctl = simulated({ reducedMotion: () => true });
    const readings = [500, 1_000, 500, 2_000, 2_000].map((grams) => {
      ctl.setSimulatedGrams(grams);
      return reading(ctl).grams;
    });
    expect(readings).toEqual([500, 1_000, 500, 2_000, 2_000]);
  });

  it.each([true, false])("lifts and puts back the same weight chosen again (reduced motion: %s), a new weighing", (reduced) => {
    const ctl = simulated({ reducedMotion: () => reduced });
    ctl.setSimulatedGrams(1_000);
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    const seen: number[] = [];
    ctl.subscribe(() => seen.push(ctl.getSnapshot().grams));
    ctl.setSimulatedGrams(1_000);
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(seen[0]).toBe(0);
    expect(reading(ctl)).toEqual({ grams: 1_000, stable: true, overload: false });
  });

  it("keeps the chosen amount for the slider while the reading swings around it", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(1_000);
    const readings: number[] = [];
    for (let ms = 0; ms <= SIMULATOR_SETTLE_MS; ms += 100) {
      expect(ctl.getSimulatorGrams()).toBe(1_000);
      readings.push(reading(ctl).grams);
      vi.advanceTimersByTime(100);
    }
    expect(new Set(readings).size).toBeGreaterThan(2);
  });

  it("stops moving when switched off", () => {
    const ctl = simulated();
    ctl.setSimulatedGrams(500);
    ctl.disableSimulation();
    vi.advanceTimersByTime(SIMULATOR_SETTLE_MS);
    expect(ctl.getSnapshot()).toMatchObject({ status: "unsupported", grams: 0, stable: false });
  });
});
