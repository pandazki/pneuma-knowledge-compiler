import * as RadixDialog from "@radix-ui/react-dialog";
import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/useT";
import { cn } from "./cn";
import { IconButton } from "./IconButton";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Prevent dismissal while a decision is being submitted. */
  dismissible?: boolean;
  /** Max content width; defaults to max-w-md. */
  contentClassName?: string;
}

/** Radix Dialog: overlay + centred panel, closed by Esc or a click on the overlay. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  dismissible = true,
  contentClassName,
}: DialogProps) {
  const t = useT();
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-(--scrim)" />
        <RadixDialog.Content
          {...(description == null && { "aria-describedby": undefined })}
          onEscapeKeyDown={(event) => { if (!dismissible) event.preventDefault(); }}
          onInteractOutside={(event) => { if (!dismissible) event.preventDefault(); }}
          onOpenAutoFocus={() => {
            openerRef.current = document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          }}
          onCloseAutoFocus={(event) => {
            const opener = openerRef.current;
            if (!opener?.isConnected) return;
            event.preventDefault();
            opener.focus({ preventScroll: true });
          }}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2",
            "rounded-3 border border-line bg-raised shadow-overlay",
            "flex max-h-[85dvh] flex-col",
            contentClassName,
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-4 py-3 sm:px-6">
            <div className="flex min-w-0 flex-col gap-1">
              <RadixDialog.Title className="font-serif text-20 text-ink">
                {title}
              </RadixDialog.Title>
              {description != null && (
                <RadixDialog.Description className="text-13 text-ink-2">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <IconButton aria-label={t("common.close")} size="sm" disabled={!dismissible}>
                <X size={15} aria-hidden />
              </IconButton>
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-y-contain px-4 py-4 sm:px-6">
            {children}
          </div>
          {footer != null && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-3 sm:px-6">
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
