"use client";

import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** Also the dialog's accessible name. */
  title: ReactNode;
  children: ReactNode;
  /** Sticky action row at the bottom (put large Buttons here). */
  footer?: ReactNode;
  /** Width from the sm breakpoint up; phones always get a full-width bottom sheet. */
  size?: "md" | "lg" | "xl";
  /** When false, Escape / backdrop tap do not close (use while a mutation is running). */
  dismissible?: boolean;
}

const SIZES = { md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" } as const;

/**
 * Accessible modal built on the native <dialog> element (focus trap, Escape, inert background).
 * Full-width bottom sheet on phones, centered card on tablets/desktops.
 */
export function Modal({ open, onClose, title, children, footer, size = "md", dismissible = true }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // A layout effect's cleanup runs before React removes the <dialog> from the DOM, so
  // close() hands focus back to the button that opened the modal, even when the parent
  // closes it by unmounting (`{x && <Modal open …>}`).
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(e) => {
        if (dismissible && e.target === ref.current) onClose();
      }}
      className={cn(
        "m-0 mt-auto max-h-[100dvh] w-full rounded-t-sheet border border-line bg-surface p-0 text-ink shadow-sheet max-sm:max-w-none",
        "sm:m-auto sm:max-h-[90dvh] sm:w-[calc(100%-2rem)] sm:rounded-sheet",
        SIZES[size],
      )}
    >
      {open && (
        <div className="flex max-h-[100dvh] flex-col sm:max-h-[90dvh]">
          <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
            <h2 id={titleId} className="text-xl font-bold">
              {title}
            </h2>
            {dismissible && <IconButton label="Cerrar diálogo" icon={<X aria-hidden />} onClick={onClose} />}
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="border-t border-line px-5 py-4">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
