"use client";

import { useEffect } from "react";
import { forgetOwner } from "@/lib/client/owner-keys";
import { forgetCopies } from "@/lib/offline-pages/copy";

/** What the logout route adds to the start page's address. */
export const AFTER_LOGOUT = "?salir";

/** "Salir" tapped before its page's code was there left as a plain form: then the owner's figures go here. */
export function AfterLogout() {
  useEffect(() => {
    if (window.location.search !== AFTER_LOGOUT) return;
    forgetOwner();
    void forgetCopies();
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return null;
}
