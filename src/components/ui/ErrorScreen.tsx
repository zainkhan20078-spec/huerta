import { House, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "./Button";
import { ButtonLink } from "./ButtonLink";
import { Notice } from "./Notice";

export interface ErrorScreenProps {
  title: string;
  message: string;
  /** The value an error.tsx boundary received; only its server digest is shown ("Ref.: …"). */
  error?: unknown;
  /** The boundary's retry(). Shown as the primary 64 px button. */
  retry?: () => void;
  retryLabel?: string;
  /** Way out, shown as "Volver al inicio". */
  homeHref?: string;
  /** Whole-page screens (root, global, till) centre themselves in the viewport. */
  fullPage?: boolean;
  /** "info" for what is not a failure, such as a wrong address. */
  tone?: "error" | "info";
}

/** Server digest of an error forwarded from a Server Component (matches the server logs). */
function errorDigest(error: unknown): string | null {
  return error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
}

/**
 * The one shape of every error / not-found boundary: an error Notice plus the ways
 * out (retry, home). Error details stay in the server logs; only the digest is shown.
 */
export function ErrorScreen({ title, message, error, retry, retryLabel = "Reintentar", homeHref, fullPage, tone = "error" }: ErrorScreenProps) {
  const digest = errorDigest(error);
  const body = (
    <div className={cn("mx-auto flex w-full max-w-xl flex-col gap-4", fullPage && "px-4")}>
      <Notice tone={tone} title={title}>
        {message}
        {digest && <span className="num mt-1 block text-sm">Ref.: {digest}</span>}
      </Notice>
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
  return fullPage ? <main className="flex min-h-dvh flex-col justify-center py-10">{body}</main> : body;
}
