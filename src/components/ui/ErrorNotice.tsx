import { LogIn } from "lucide-react";
import type { ReactNode } from "react";
import { isSessionError, type RequestError } from "@/lib/client/request";
import { ButtonLink } from "./ButtonLink";
import { Notice } from "./Notice";

export interface ErrorNoticeProps {
  /** The failed mutation or request (useMutation `error`, or a failed ApiResult). */
  error: RequestError;
  /**
   * PIN screen to offer when the session expired, e.g. loginHref(`/pos/${shopId}`).
   * Without it a session error shows only its message.
   */
  signInHref?: string;
  title?: string;
  /** Shown instead of the PIN link for other errors (e.g. "Reintentar"). */
  action?: ReactNode;
  /** Extra detail under the message (e.g. per-file reasons). */
  children?: ReactNode;
}

/**
 * The one way to show a failed action or API call. An expired session offers the PIN
 * screen ("Introducir PIN") instead of a pointless retry.
 */
export function ErrorNotice({ error, signInHref, title, action, children }: ErrorNoticeProps) {
  const pinLink =
    signInHref !== undefined && isSessionError(error) ? (
      <ButtonLink href={signInHref} variant="danger" icon={<LogIn className="size-5" aria-hidden />} className="shrink-0">
        Introducir PIN
      </ButtonLink>
    ) : null;
  return (
    <Notice tone="error" title={title} action={pinLink ?? action}>
      {error.message}
      {children}
    </Notice>
  );
}
