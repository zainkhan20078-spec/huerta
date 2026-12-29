"use client";

import { LogOut } from "lucide-react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { forgetCopies } from "@/lib/offline-pages/copy";

/**
 * HTML form POST to the foundation logout route (clears the PIN session, 303 to "/"), after what this device keeps of
 * the owner's pages ("Abrir sin red") is gone.
 */
export function LogoutButton() {
  const leave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void forgetCopies().finally(() => form.submit());
  };
  return (
    <form action="/api/auth/logout" method="post" onSubmit={leave}>
      <Button type="submit" icon={<LogOut className="size-6" aria-hidden />}>
        Salir
      </Button>
    </form>
  );
}
