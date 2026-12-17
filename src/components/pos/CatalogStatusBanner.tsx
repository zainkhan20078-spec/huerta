import { CloudOff, LogIn } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { toneClass } from "@/components/ui/tones";
import { cn } from "@/lib/cn";
import { isSessionError, type RequestError } from "@/lib/client/request";
import { loginHref } from "@/lib/auth/login-href";
import type { ShopId } from "@/lib/contracts";

function bannerText(error: RequestError | null, neverLoaded: boolean): string | null {
  if (error !== null && isSessionError(error)) return error.message;
  if (neverLoaded) return "No se pudo cargar el catálogo. Reintentando…";
  return error?.message ?? null;
}

/**
 * Thin bar under the top bar while the stock cannot be refreshed. The till keeps selling
 * with the stock it has; an expired session offers the PIN screen.
 */
export function CatalogStatusBanner({ error, neverLoaded, shopId }: { error: RequestError | null; neverLoaded: boolean; shopId: ShopId }) {
  const message = bannerText(error, neverLoaded);
  if (message === null) return null;
  return (
    <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1 font-semibold", toneClass("warn"))}>
      <CloudOff className="size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 py-2">{message}</p>
      {error !== null && isSessionError(error) && (
        <ButtonLink href={loginHref(`/pos/${shopId}`)} variant="danger" icon={<LogIn className="size-5" aria-hidden />}>
          Introducir PIN
        </ButtonLink>
      )}
    </div>
  );
}
