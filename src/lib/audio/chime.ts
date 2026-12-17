/**
 * Confirmation sounds for the POS (spec §S6.2), synthesised with Web Audio so no
 * asset has to load (works offline). Browsers only allow audio after a user
 * gesture, so the single AudioContext is created/resumed lazily from the tap
 * handlers that call these functions. Every function silently no-ops when Web
 * Audio is unavailable or blocked: sound is feedback, never a requirement.
 */

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

let context: AudioContext | null = null;
let unavailable = false;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  if (typeof AudioContext !== "undefined") return AudioContext;
  const w = window as Window & { webkitAudioContext?: AudioContextCtor };
  return w.webkitAudioContext ?? null;
}

function getContext(): AudioContext | null {
  if (unavailable) return null;
  if (!context) {
    const Ctor = audioContextCtor();
    if (!Ctor) {
      unavailable = true;
      return null;
    }
    try {
      context = new Ctor({ latencyHint: "interactive" });
    } catch {
      unavailable = true;
      return null;
    }
  }
  if (context.state === "suspended") {
    context.resume().catch(() => {
      // Still locked (no gesture yet): the next tap will retry.
    });
  }
  return context;
}

/** Call from the first user gesture (e.g. any tap) so later sounds play without delay. */
export function unlockAudio(): void {
  getContext();
}

interface Note {
  frequency: number;
  /** Offset from "now" in seconds. */
  start: number;
  duration: number;
  type: OscillatorType;
  peak: number;
}

/**
 * Plays notes with a short linear attack and an exponential release to (almost)
 * silence before the oscillator stops: no discontinuity, so no clicks.
 */
function playNotes(notes: readonly Note[]): void {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.005;
    let end = t0;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type;
      osc.frequency.setValueAtTime(n.frequency, t0 + n.start);
      const start = t0 + n.start;
      const attack = 0.006;
      const stop = start + n.duration;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(n.peak, start + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(stop + 0.02);
      end = Math.max(end, stop + 0.02);
    }
    // Disconnect the graph once silent so repeated taps do not accumulate nodes.
    const cleanupMs = Math.ceil((end - ctx.currentTime) * 1000) + 50;
    setTimeout(() => master.disconnect(), cleanupMs);
  } catch {
    // Audio graph errors must never break a sale.
  }
}

/** Item added to the ticket: clean rising two-note sine (E6 -> A6), ~140 ms. */
export function playAddChime(): void {
  playNotes([
    { frequency: 1318.51, start: 0, duration: 0.07, type: "sine", peak: 0.22 },
    { frequency: 1760, start: 0.065, duration: 0.075, type: "sine", peak: 0.2 },
  ]);
}

/** Something prevented the action: low descending triangle pair, ~220 ms. */
export function playErrorTone(): void {
  playNotes([
    { frequency: 330, start: 0, duration: 0.1, type: "triangle", peak: 0.28 },
    { frequency: 220, start: 0.11, duration: 0.11, type: "triangle", peak: 0.28 },
  ]);
}
