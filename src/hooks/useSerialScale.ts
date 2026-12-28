"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ScaleController, SERVER_SCALE_SNAPSHOT } from "@/lib/scale/controller";
import { getServerScaleSettings, readScaleSettings, subscribeScaleSettings } from "@/lib/scale/settings";
import type { ScaleSettings, ScaleSnapshot, ScaleStatus } from "@/lib/scale/types";

/**
 * React bindings for the till's RS-232/USB scale (Web Serial API, spec §S4.1), with a
 * simulator fallback for browsers without navigator.serial.
 *
 * The scale sends several readings per second, so subscribing re-renders on every one.
 * The till therefore holds the controller without subscribing, reads the weight at the
 * instant of a tap (controller.getSnapshot()), and only the components that SHOW the
 * reading call useScaleSnapshot.
 */

/** What the simulated scale weighs at first, so a tap sells something. */
const SIMULATED_START_GRAMS = 500;

function getServerScaleSnapshot(): ScaleSnapshot {
  return SERVER_SCALE_SNAPSHOT;
}

/** This device's saved serial settings (baud rate, poll command; localStorage). Write them with writeScaleSettings. */
export function useScaleSettings(): ScaleSettings {
  return useSyncExternalStore(subscribeScaleSettings, readScaleSettings, getServerScaleSettings);
}

/** The till's one scale controller: started on mount (auto-reconnects) and kept on the saved settings. */
export function useSerialScale(simulate = false): ScaleController {
  const [controller] = useState(() => new ScaleController());
  const settings = useScaleSettings();

  // Declared before the start effect so the first auto-reconnect already uses the saved baud rate.
  useEffect(() => {
    controller.updateSettings(settings);
  }, [controller, settings]);

  useEffect(() => {
    controller.start();
    if (simulate) {
      controller.useCounterScale();
      controller.enableSimulation();
      controller.setSimulatedGrams(SIMULATED_START_GRAMS);
    }
    return controller.stop;
  }, [controller, simulate]);

  return controller;
}

function getServerSimulatorGrams(): number {
  return 0;
}

/** The weight chosen on the simulator: what its slider shows, not the reading still moving around it. */
export function useSimulatorGrams(controller: ScaleController): number {
  return useSyncExternalStore(controller.subscribe, controller.getSimulatorGrams, getServerSimulatorGrams);
}

/** Only the scale's state: re-renders when it changes, not on every reading. */
export function useScaleStatus(controller: ScaleController): ScaleStatus {
  return useSyncExternalStore(controller.subscribe, () => controller.getSnapshot().status, () => SERVER_SCALE_SNAPSHOT.status);
}

/** The live reading. Re-renders on every reading: use it only where the weight or the scale status is shown. */
export function useScaleSnapshot(controller: ScaleController): ScaleSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, getServerScaleSnapshot);
}
