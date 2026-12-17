import { z } from "zod";
import { BAUD_RATES, DEFAULT_SCALE_SETTINGS, POLL_COMMANDS, type ScaleSettings } from "./types";

/**
 * Per-device scale settings in localStorage, exposed as an external store
 * (subscribe / getSnapshot / getServerSnapshot) for useSyncExternalStore.
 * The snapshot is cached by raw string so getSnapshot returns a stable reference.
 */

const SETTINGS_KEY = "fruterias.scale.settings";
const PORT_KEY = "fruterias.scale.port";

const SettingsSchema = z.object({
  baudRate: z.union(BAUD_RATES.map((b) => z.literal(b))),
  poll: z.enum(POLL_COMMANDS),
});

const PortInfoSchema = z.object({
  usbVendorId: z.number().int().optional(),
  usbProductId: z.number().int().optional(),
});
export type SavedPortInfo = z.infer<typeof PortInfoSchema>;

let cachedRaw: string | null = null;
let cachedSettings: ScaleSettings = DEFAULT_SCALE_SETTINGS;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readScaleSettings(): ScaleSettings {
  const raw = storage()?.getItem(SETTINGS_KEY) ?? null;
  if (raw === cachedRaw) return cachedSettings;
  cachedRaw = raw;
  if (raw === null) {
    cachedSettings = DEFAULT_SCALE_SETTINGS;
    return cachedSettings;
  }
  try {
    const parsed = SettingsSchema.safeParse(JSON.parse(raw));
    cachedSettings = parsed.success ? parsed.data : DEFAULT_SCALE_SETTINGS;
  } catch {
    cachedSettings = DEFAULT_SCALE_SETTINGS;
  }
  return cachedSettings;
}

export function getServerScaleSettings(): ScaleSettings {
  return DEFAULT_SCALE_SETTINGS;
}

export function writeScaleSettings(next: ScaleSettings): void {
  const parsed = SettingsSchema.parse(next);
  try {
    storage()?.setItem(SETTINGS_KEY, JSON.stringify(parsed));
  } catch {
    // Quota / privacy mode: settings simply do not persist.
  }
  for (const l of listeners) l();
}

export function subscribeScaleSettings(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** USB ids of the last port that worked, to auto-reconnect to the same adapter. */
export function readSavedPort(): SavedPortInfo | null {
  try {
    const raw = storage()?.getItem(PORT_KEY);
    if (!raw) return null;
    const parsed = PortInfoSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeSavedPort(info: SavedPortInfo): void {
  try {
    storage()?.setItem(PORT_KEY, JSON.stringify(PortInfoSchema.parse(info)));
  } catch {
    // Not critical.
  }
}
