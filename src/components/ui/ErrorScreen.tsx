import { House, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "./Button";
import { ButtonLink } from "./ButtonLink";
import { Notice } from "./Notice";

export interface ErrorScreenProps {
  /** What failed, e.g. "No se ha podido cargar el cierre". */
  title: string;
  /** What is safe, e.g. "Los datos están guardados." */
  message: string;
  /** The value an error.tsx boundary received. Never shown: onRequestError logs its digest. */
  error?: unknown;
  /** The boundary's retry(). Shown as the primary 64 px button. */
  retry?: () => void;
  retryLabel?: string;
  /** Way out, shown as "Volver al inicio". */
  homeHref?: string;
  /** Whole-page screens (root, global, till): the page's margins and its own <main>. */
  fullPage?: boolean;
  /** "info" for what is not a failure, such as a wrong address. */
  tone?: "error" | "info";
}

/** Public demo only: the page was refused because too many visitors came at once (src/lib/supabase/read.ts). */
function isBusyDemo(error: unknown): boolean {
  return process.env.PUBLIC_DEMO === "1" && typeof error === "object" && error !== null && "digest" in error && error.digest === "DEMO_BUSY";
}

/**
 * The one shape of every error / not-found boundary: what failed, what is safe, and the way
 * out (retry, home). On the page's left edge, up to 640 px; details stay in the server logs.
 */
export function ErrorScreen({ title, message, error, retry, retryLabel = "Reintentar", homeHref, fullPage, tone = "error" }: ErrorScreenProps) {
  const body = (
    <div className={cn("flex w-full max-w-[40rem] flex-col gap-4", fullPage && "px-4 lg:px-6")}>
      {isBusyDemo(error) ? (
        <Notice tone="info" title="La demo está muy ocupada">
          Hay muchas visitas a la vez. Espera un momento y vuelve a intentarlo.
          <span lang="en" className="mt-1 block text-ink-muted">
            The demo is very busy. Wait a moment, then try again.
          </span>
        </Notice>
      ) : (
        <Notice tone={tone} title={title}>
          {message}
        </Notice>
      )}
      <div className="flex flex-col gap-3 sm:flex-row">
        {retry && (
          <Button variant="primary" size="lg" icon={<RefreshCw className="size-6" aria-hidden />} onClick={() => retry()}>
            {retryLabel}
          </Button>
        )}
        {homeHref && (
          <ButtonLink href={homeHref} variant={retry ? "secondary" : "primary"} size="lg" icon={<House className="size-6" aria-hidden />}>
            Volver al inicio
          </ButtonLink>
        )}
      </div>
    </div>
  );
  return fullPage ? <main className="flex min-h-dvh flex-col pt-6 pb-10 lg:pt-8">{body}</main> : body;
}
