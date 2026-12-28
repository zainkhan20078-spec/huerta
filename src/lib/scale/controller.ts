import { log } from "@/lib/log";
import { LineFramer, parseScaleLine } from "./parse";
import { readSavedPort, writeSavedPort, type SavedPortInfo } from "./settings";
import { DEFAULT_SCALE_SETTINGS, type PollCommand, type ScaleSettings, type ScaleSnapshot } from "./types";

/**
 * Web Serial scale connection (spec §S4.1) as a framework-free external store.
 * src/hooks/useSerialScale.ts only wires it into React; all I/O, timers and state live here
 * so the hook never sets state synchronously in effects or touches refs in render.
 *
 * Lifecycle: start() on mount (auto-reconnects to a previously granted port),
 * stop() on unmount. Both are idempotent and restartable (React StrictMode runs
 * mount -> unmount -> mount). Port operations are serialised through one promise
 * chain so connect / disconnect / reconnect can never interleave.
 */

export const STALE_AFTER_MS = 2_000;
export const POLL_INTERVAL_MS = 200;
export const SIMULATOR_MAX_GRAMS = 15_000;
// The public demo's practice scale behaves like a counter scale: 5 g divisions, a moving
// reading, and overload past 15 kg.
export const SIMULATOR_DIVISION_GRAMS = 5;
export const COUNTER_SCALE_MAX_GRAMS = 15_500;
/** How long the simulated reading moves before it settles, and how often it changes meanwhile. */
export const SIMULATOR_SETTLE_MS = 500;
const SIMULATOR_STEP_MS = 100;
/** Fractions of the placed weight shown while the pan is still moving. */
const SETTLE_CURVE = [0.6, 1.12, 0.94, 1.02] as const;
/** What produce put on the pan "weighs" around the chosen amount, in turn (grams). */
const VARIATION_GRAMS = [10, -5, 25, 0, -15, 5, 20] as const;

function toDivision(grams: number): number {
  return Math.round(grams / SIMULATOR_DIVISION_GRAMS) * SIMULATOR_DIVISION_GRAMS;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Structural subset of SerialPort we rely on (keeps the controller testable with fakes). */
export interface PortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: SerialOptions): Promise<void>;
  close(): Promise<void>;
  getInfo(): SerialPortInfo;
}

export interface SerialLike {
  getPorts(): Promise<PortLike[]>;
  requestPort(options?: SerialPortRequestOptions): Promise<PortLike>;
  addEventListener(type: "connect" | "disconnect", listener: (ev: Event) => void): void;
  removeEventListener(type: "connect" | "disconnect", listener: (ev: Event) => void): void;
}

export interface ScaleControllerDeps {
  /** navigator.serial, or null when unsupported. Resolved lazily in start(). */
  getSerial?: () => SerialLike | null;
  now?: () => number;
  staleAfterMs?: number;
  pollIntervalMs?: number;
  loadSavedPort?: () => SavedPortInfo | null;
  savePort?: (info: SavedPortInfo) => void;
  /** Counter scale only: settle at once instead of moving. */
  reducedMotion?: () => boolean;
}

export const SERVER_SCALE_SNAPSHOT: ScaleSnapshot = Object.freeze({
  status: "idle",
  grams: 0,
  kg: 0,
  stable: false,
  overload: false,
  stale: false,
  error: null,
  portLabel: null,
});

const POLL_BYTES: Readonly<Record<Exclude<PollCommand, "none">, Uint8Array>> = {
  W: new Uint8Array([0x57, 0x0d, 0x0a]),
  ENQ: new Uint8Array([0x05]),
};

const USB_VENDORS: Readonly<Record<number, string>> = {
  0x0403: "FTDI",
  0x067b: "Prolific",
  0x1a86: "CH340",
  0x10c4: "CP210x",
  0x2341: "Arduino",
};

function hex4(n: number): string {
  return n.toString(16).padStart(4, "0").toUpperCase();
}

export function describePort(info: SerialPortInfo): string {
  if (info.usbVendorId === undefined) return "Puerto serie";
  const vendor = USB_VENDORS[info.usbVendorId];
  const ids = `${hex4(info.usbVendorId)}:${hex4(info.usbProductId ?? 0)}`;
  return vendor ? `USB ${vendor} (${ids})` : `USB ${ids}`;
}

function defaultGetSerial(): SerialLike | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  if (!window.isSecureContext || !("serial" in navigator) || !navigator.serial) return null;
  return navigator.serial;
}

function isPortLike(x: unknown): x is PortLike {
  return typeof x === "object" && x !== null && "open" in x && "getInfo" in x && "close" in x;
}

function errorName(err: unknown): string {
  return err instanceof Error || (typeof DOMException !== "undefined" && err instanceof DOMException) ? err.name : "";
}

function sameDevice(info: SerialPortInfo, saved: SavedPortInfo): boolean {
  return info.usbVendorId === saved.usbVendorId && info.usbProductId === saved.usbProductId;
}

export class ScaleController {
  private snap: ScaleSnapshot = SERVER_SCALE_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private readonly deps: Required<ScaleControllerDeps>;
  private settings: ScaleSettings = DEFAULT_SCALE_SETTINGS;
  private serial: SerialLike | null = null;
  private started = false;
  private simulated = false;
  private simulatedGrams = 0;
  /** What the simulated pan reads once still (the chosen grams; a counter scale reads a little off). */
  private settledGrams = 0;
  private counterScale = false;
  private placements = 0;
  private motion: ReturnType<typeof setTimeout>[] = [];
  /** Set by an explicit "Desconectar": suppresses auto-reconnect until the next manual connect. */
  private userDisconnected = false;
  /** What "Funciones" allows: the serial scale and the simulator. */
  private allowed = { serial: true, simulator: true };

  private port: PortLike | null = null;
  /** Bumped on every open/close so callbacks from an old connection are ignored. */
  private generation = 0;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readLoop: Promise<void> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollWrite: Promise<void> | null = null;
  private staleTimer: ReturnType<typeof setInterval> | null = null;
  private lastFrameAt = 0;
  private readonly framer = new LineFramer();
  private ops: Promise<void> = Promise.resolve();

  constructor(deps: ScaleControllerDeps = {}) {
    this.deps = {
      getSerial: deps.getSerial ?? defaultGetSerial,
      now: deps.now ?? (() => Date.now()),
      staleAfterMs: deps.staleAfterMs ?? STALE_AFTER_MS,
      pollIntervalMs: deps.pollIntervalMs ?? POLL_INTERVAL_MS,
      loadSavedPort: deps.loadSavedPort ?? readSavedPort,
      savePort: deps.savePort ?? writeSavedPort,
      reducedMotion: deps.reducedMotion ?? prefersReducedMotion,
    };
  }

  // -- external store -------------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ScaleSnapshot => this.snap;

  private set(patch: Partial<ScaleSnapshot>): void {
    const next = { ...this.snap, ...patch };
    const changed = (Object.keys(patch) as Array<keyof ScaleSnapshot>).some((k) => next[k] !== this.snap[k]);
    if (!changed) return;
    this.snap = next;
    this.notify();
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  private runOp(fn: () => Promise<void>): Promise<void> {
    const next = this.ops.then(fn, fn);
    this.ops = next.catch((err: unknown) => {
      log.warn("pos.scale.operation_failed", {}, err);
    });
    return this.ops;
  }

  // -- lifecycle ------------------------------------------------------------

  readonly start = (): void => {
    if (this.started) return;
    this.started = true;
    this.serial = this.deps.getSerial();
    if (this.simulated) {
      this.enterSimulation();
    } else if (!this.serial) {
      this.set({ status: "unsupported", error: null });
    } else if (this.snap.status === "unsupported") {
      this.set({ status: "idle" });
    }
    if (!this.serial) return;
    this.serial.addEventListener("connect", this.onSerialConnect);
    this.serial.addEventListener("disconnect", this.onSerialDisconnect);
    this.staleTimer = setInterval(this.checkStale, 250);
    if (!this.simulated && !this.userDisconnected) void this.runOp(() => this.autoReconnect());
  };

  readonly stop = (): void => {
    if (!this.started) return;
    this.started = false;
    this.serial?.removeEventListener("connect", this.onSerialConnect);
    this.serial?.removeEventListener("disconnect", this.onSerialDisconnect);
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.staleTimer = null;
    this.stopMotion();
    void this.runOp(() => this.closePort());
  };

  // -- public commands ------------------------------------------------------

  /** A source switched off is closed at once; the scale switched back on reconnects by itself. */
  readonly allowSources = (next: { serial: boolean; simulator: boolean }): void => {
    const prev = this.allowed;
    if (prev.serial === next.serial && prev.simulator === next.simulator) return;
    this.allowed = { serial: next.serial, simulator: next.simulator };
    if (!next.simulator) this.disableSimulation();
    if (!next.serial) {
      void this.runOp(async () => {
        await this.closePort();
        if (!this.simulated) this.set({ ...this.zeroReading(), status: this.serial ? "idle" : "unsupported", error: null, portLabel: null });
      });
    } else if (!prev.serial && this.started && !this.simulated) {
      void this.runOp(() => this.autoReconnect());
    }
  };

  /** Must be called from a user gesture: requestPort() needs transient activation. */
  readonly connect = (): void => {
    if (!this.allowed.serial) return;
    const serial = this.serial ?? this.deps.getSerial();
    if (!serial) {
      this.set({ status: "unsupported" });
      return;
    }
    this.serial = serial;
    this.userDisconnected = false;
    this.simulated = false;
    this.stopMotion();
    const previous = this.snap.status;
    this.set({ status: "connecting", error: null });
    // Called synchronously, before any await, to keep the user activation.
    const requested = serial.requestPort();
    void this.runOp(async () => {
      let port: PortLike;
      try {
        port = await requested;
      } catch (err) {
        const name = errorName(err);
        if (name === "NotFoundError") {
          // Chooser dismissed: back to where we were, no error banner.
          if (previous === "simulated" && this.allowed.simulator) {
            this.simulated = true;
            this.enterSimulation();
          } else {
            this.set({ status: previous === "connecting" ? "idle" : previous });
          }
          return;
        }
        this.set({
          status: "error",
          error: name === "SecurityError" ? "El navegador ha bloqueado el acceso al puerto serie." : "No se pudo seleccionar la balanza.",
        });
        return;
      }
      await this.closePort();
      await this.openPort(port);
    });
  };

  readonly disconnect = (): void => {
    this.userDisconnected = true;
    void this.runOp(async () => {
      await this.closePort();
      if (!this.simulated) this.set({ ...this.zeroReading(), status: this.serial ? "idle" : "unsupported", error: null, portLabel: null });
    });
  };

  readonly enableSimulation = (): void => {
    if (!this.allowed.simulator) return;
    this.simulated = true;
    void this.runOp(async () => {
      await this.closePort();
      this.enterSimulation();
    });
    this.enterSimulation();
  };

  readonly disableSimulation = (): void => {
    if (!this.simulated) return;
    this.simulated = false;
    this.stopMotion();
    this.set({ ...this.zeroReading(), status: this.serial ? "idle" : "unsupported", portLabel: null, error: null });
    if (this.serial && this.started && !this.userDisconnected) void this.runOp(() => this.autoReconnect());
  };

  /** Puts `grams` on the simulated pan (0 takes everything off). */
  readonly setSimulatedGrams = (grams: number): void => {
    const max = this.counterScale ? COUNTER_SCALE_MAX_GRAMS : SIMULATOR_MAX_GRAMS;
    const asked = Math.min(max, Math.max(0, Math.round(Number.isFinite(grams) ? grams : 0)));
    const g = this.counterScale ? toDivision(asked) : asked;
    const chosen = g !== this.simulatedGrams;
    this.simulatedGrams = g;
    let settled = g;
    if (g > 0 && g <= SIMULATOR_MAX_GRAMS && this.counterScale) {
      settled = Math.max(SIMULATOR_DIVISION_GRAMS, g + VARIATION_GRAMS[this.placements % VARIATION_GRAMS.length]);
      // The variation alone never tips the pan into overload.
      settled = Math.min(settled, SIMULATOR_MAX_GRAMS);
      this.placements += 1;
    }
    const moved = settled !== this.settledGrams;
    this.settledGrams = settled;
    if (!this.simulated) return;
    if (!this.counterScale) this.showSimulated(settled, true);
    else if (moved) this.settle();
    // The slider shows the choice even when the reading stays the same (see useSimulatorGrams).
    if (chosen) this.notify();
  };

  /**
   * Public demo: the practice scale moves before it settles and reads a little more or less than
   * the chosen amount, as real produce does.
   */
  readonly useCounterScale = (): void => {
    this.counterScale = true;
  };

  /** The amount chosen on the simulator, still while the reading swings around it. */
  readonly getSimulatorGrams = (): number => this.simulatedGrams;

  /** Baud rate changes reopen the port; poll changes only restart the poll timer. */
  readonly updateSettings = (next: ScaleSettings): void => {
    const prev = this.settings;
    this.settings = next;
    if (!this.port) return;
    if (prev.baudRate !== next.baudRate) {
      const port = this.port;
      void this.runOp(async () => {
        await this.closePort();
        await this.openPort(port);
      });
    } else if (prev.poll !== next.poll) {
      this.startPolling(this.port, this.generation);
    }
  };

  // -- internals ------------------------------------------------------------

  private zeroReading(): Pick<ScaleSnapshot, "grams" | "kg" | "stable" | "overload" | "stale"> {
    return { grams: 0, kg: 0, stable: false, overload: false, stale: false };
  }

  private enterSimulation(): void {
    this.set({ status: "simulated", stale: false, error: null, portLabel: null });
    // A weight still settling keeps moving.
    if (this.motion.length === 0) this.showSimulated(this.settledGrams, true);
  }

  private showSimulated(grams: number, still: boolean): void {
    const overload = grams > SIMULATOR_MAX_GRAMS;
    this.set({ grams, kg: grams / 1000, stable: still && !overload, overload, stale: false });
  }

  private stopMotion(): void {
    for (const timer of this.motion) clearTimeout(timer);
    this.motion = [];
  }

  /** The reading swings, unstable, then settles (at once with reduced motion). */
  private settle(): void {
    this.stopMotion();
    const target = this.settledGrams;
    if (this.deps.reducedMotion()) {
      this.showSimulated(target, true);
      return;
    }
    // Lifting the goods off: a swing down from what was there.
    const from = target === 0 ? this.snap.grams : target;
    const curve = target === 0 ? [0.4, 0.1] : SETTLE_CURVE;
    this.showSimulated(toDivision(from * curve[0]), false);
    this.motion = curve.slice(1).map((factor, i) => setTimeout(() => this.showSimulated(toDivision(from * factor), false), (i + 1) * SIMULATOR_STEP_MS));
    this.motion.push(
      setTimeout(() => {
        this.motion = [];
        this.showSimulated(target, true);
      }, SIMULATOR_SETTLE_MS),
    );
  }

  private async autoReconnect(): Promise<void> {
    if (!this.allowed.serial || !this.serial || this.port || this.simulated || this.userDisconnected || !this.started) return;
    let ports: PortLike[];
    try {
      ports = await this.serial.getPorts();
    } catch {
      return;
    }
    if (ports.length === 0) return;
    const saved = this.deps.loadSavedPort();
    const port = (saved && ports.find((p) => sameDevice(p.getInfo(), saved))) || ports[0];
    await this.openPort(port);
  }

  private readonly onSerialConnect = (ev: Event): void => {
    const port = ev.target;
    if (!isPortLike(port) || this.simulated || this.userDisconnected || !this.started) return;
    if (this.snap.status === "connected" || this.snap.status === "connecting") return;
    void this.runOp(async () => {
      if (this.port) return;
      await this.openPort(port);
    });
  };

  private readonly onSerialDisconnect = (ev: Event): void => {
    const target: unknown = ev.target;
    if (!this.port || target !== this.port) return;
    void this.runOp(async () => {
      await this.closePort();
      if (!this.simulated) this.set({ ...this.zeroReading(), status: "error", error: "Balanza desconectada. Vuelve a conectarla." });
    });
  };

  private async openPort(port: PortLike): Promise<void> {
    if (!this.allowed.serial || this.simulated || !this.started) return;
    const info = port.getInfo();
    this.set({ status: "connecting", error: null, portLabel: describePort(info) });
    try {
      await port.open({ baudRate: this.settings.baudRate, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
    } catch (err) {
      // InvalidStateError: the port is already open (e.g. a previous mount did not finish closing).
      if (errorName(err) === "InvalidStateError") {
        try {
          await port.close();
          await port.open({ baudRate: this.settings.baudRate, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
        } catch {
          this.set({ ...this.zeroReading(), status: "error", error: "No se pudo abrir la balanza. ¿Está abierta en otra pestaña?" });
          return;
        }
      } else {
        this.set({ ...this.zeroReading(), status: "error", error: "No se pudo abrir la balanza. ¿Está abierta en otra pestaña o programa?" });
        return;
      }
    }
    if (this.simulated || !this.started) {
      await port.close().catch(() => undefined);
      return;
    }
    this.port = port;
    this.generation += 1;
    const gen = this.generation;
    this.framer.reset();
    this.lastFrameAt = this.deps.now();
    this.deps.savePort({ usbVendorId: info.usbVendorId, usbProductId: info.usbProductId });
    this.set({ ...this.zeroReading(), status: "connected", error: null });
    this.readLoop = this.runReadLoop(port, gen);
    this.startPolling(port, gen);
  }

  private async runReadLoop(port: PortLike, gen: number): Promise<void> {
    const decoder = new TextDecoder();
    let lost = false;
    while (port.readable && this.generation === gen) {
      const reader = port.readable.getReader();
      this.reader = reader;
      let ended = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            ended = true;
            break;
          }
          if (value) this.onChunk(decoder.decode(value, { stream: true }), gen);
        }
      } catch {
        // Break/framing/parity/overrun errors are recoverable: port.readable is replaced and we loop.
        // A lost device leaves port.readable null, which ends the loop below.
      } finally {
        reader.releaseLock();
        if (this.reader === reader) this.reader = null;
      }
      if (ended) {
        // Either we cancelled (generation changed) or the device closed the stream.
        lost = this.generation === gen;
        break;
      }
    }
    if (!port.readable && this.generation === gen) lost = true;
    if (lost) {
      void this.runOp(async () => {
        if (this.generation !== gen) return;
        await this.closePort();
        if (!this.simulated) this.set({ ...this.zeroReading(), status: "error", error: "Se perdió la conexión con la balanza." });
      });
    }
  }

  private onChunk(text: string, gen: number): void {
    if (gen !== this.generation) return;
    for (const line of this.framer.push(text)) {
      const reading = parseScaleLine(line);
      if (!reading) continue;
      this.lastFrameAt = this.deps.now();
      this.set({
        grams: reading.grams,
        kg: reading.kg,
        stable: reading.stable && !reading.overload,
        overload: reading.overload,
        stale: false,
      });
    }
  }

  private readonly checkStale = (): void => {
    if (this.snap.status !== "connected" || this.snap.stale) return;
    if (this.deps.now() - this.lastFrameAt > this.deps.staleAfterMs) this.set({ stale: true, stable: false });
  };

  private startPolling(port: PortLike, gen: number): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    const command = this.settings.poll;
    if (command === "none") return;
    const bytes = POLL_BYTES[command];
    this.pollTimer = setInterval(() => {
      if (gen !== this.generation || this.pollWrite || !port.writable) return;
      const writer = port.writable.getWriter();
      this.pollWrite = writer
        .write(bytes)
        .catch(() => undefined)
        .finally(() => {
          writer.releaseLock();
          this.pollWrite = null;
        });
    }, this.deps.pollIntervalMs);
  }

  /** Releases reader/writer locks before closing: SerialPort.close() rejects while streams are locked. */
  private async closePort(): Promise<void> {
    const port = this.port;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (!port) return;
    this.port = null;
    this.generation += 1;
    try {
      await this.reader?.cancel();
    } catch {
      // Already errored.
    }
    await this.readLoop?.catch(() => undefined);
    this.readLoop = null;
    await this.pollWrite?.catch(() => undefined);
    try {
      await port.close();
    } catch {
      // Device already gone.
    }
    this.framer.reset();
  }
}
