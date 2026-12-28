/** Shared scale types (no runtime code), importable from server and client modules alike. */

export type ScaleStatus = "unsupported" | "idle" | "connecting" | "connected" | "error" | "simulated";

export const BAUD_RATES = [2400, 4800, 9600, 19200] as const;
export type BaudRate = (typeof BAUD_RATES)[number];

/**
 * Request command sent every 200 ms for scales that only answer when asked.
 *  - none: continuous-output scales
 *  - W:    "W\r\n" (CAS / Toledo style)
 *  - ENQ:  single 0x05 byte (not tested with a Dibal scale)
 */
export const POLL_COMMANDS = ["none", "W", "ENQ"] as const;
export type PollCommand = (typeof POLL_COMMANDS)[number];

export interface ScaleSettings {
  baudRate: BaudRate;
  poll: PollCommand;
}

export const DEFAULT_SCALE_SETTINGS: ScaleSettings = { baudRate: 9600, poll: "none" };

export interface ScaleSnapshot {
  status: ScaleStatus;
  grams: number;
  kg: number;
  stable: boolean;
  overload: boolean;
  /** No frame received for STALE_AFTER_MS while connected; stable is forced to false. */
  stale: boolean;
  /** Spanish, user-facing. */
  error: string | null;
  portLabel: string | null;
}
