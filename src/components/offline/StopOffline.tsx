"use client";

import { useEffect } from "react";
import { stopOffline } from "@/lib/offline-pages/copy";

/** On the owner's screens while "Abrir sin red" is off: this device keeps nothing, from the moment he switches it off. */
export function StopOffline() {
  useEffect(() => void stopOffline(), []);
  return null;
}
