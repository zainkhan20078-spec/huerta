import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/Button";

/** Plain HTML form POST to the foundation logout route (clears the PIN session, 303 to "/"). */
export function LogoutButton() {
  return (
    <form action="/api/auth/logout" method="post">
      <Button type="submit" variant="secondary" icon={<LogOut className="size-6" aria-hidden />}>
        Salir
      </Button>
    </form>
  );
}
