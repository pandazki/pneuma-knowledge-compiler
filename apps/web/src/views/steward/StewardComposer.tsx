/**
 * The Steward's composer: one control, not three things near each other.
 *
 * The frame IS the input surface — thumbnails along its top, the text in the middle, and on
 * one bottom row the attach button, the keyboard hint as quiet text, and the send button in
 * the corner. Focus lands on the frame as a whole (the app's 2px accent ring, DESIGN.md §4.1),
 * because what the Owner is aiming at is the message, not the textarea element.
 *
 * Images are attached by paste, by drop, or by the attach button, and all three roads go
 * through the same two steps: `admitImages` decides on the file descriptor alone (type, size,
 * how many are already held) and only then are the accepted bytes read. A refusal is said in
 * words, in place, naming the file — never a silent drop.
 *
 * The queue note is the one piece of state the Owner needs while a turn runs, and it appears
 * only when it is true: there is something typed AND a turn is in flight. It is the warning
 * whose receipt is the `queued` marker on the sent message.
 */

import { useCallback, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ImagePlus, Send, X } from "lucide-react";
import {
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  admitImages,
  type ImageRefusal,
  type ImageRejection,
  type StewardImage,
} from "@/lib/steward";
import type { MessageKey } from "@/lib/i18n";
import { useT } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";
import { cn } from "@/ui/cn";

/** A refusal is a reason key here and a sentence only in the dictionary (DESIGN.md §4.4). */
const REFUSAL_KEYS: Record<ImageRefusal | "read", MessageKey> = {
  type: "steward.compose.refused.type",
  size: "steward.compose.refused.size",
  count: "steward.compose.refused.count",
  read: "steward.compose.refused.read",
};

const MIN_ROWS = 2;
const MAX_ROWS = 8;

type Attachment =
  | { id: number; name: string; state: "reading"; reader: FileReader }
  | { id: number; name: string; state: "ready"; image: StewardImage };

type AttachmentRejection = ImageRejection | { name: string; reason: "read" };

export function useStewardAttachments() {
  const t = useT();
  const [entries, setEntries] = useState<Attachment[]>([]);
  const [rejected, setRejected] = useState<AttachmentRejection[]>([]);
  // Reserve before starting I/O so overlapping picker, paste and drop events share a limit.
  const current = useRef<Attachment[]>([]);
  const nextId = useRef(0);

  const replace = useCallback((entries: Attachment[]) => {
    current.current = entries;
    setEntries(entries);
  }, []);

  const cancelReads = useCallback(() => {
    const entries = current.current;
    current.current = [];
    for (const entry of entries) {
      if (entry.state === "reading") entry.reader.abort();
    }
  }, []);

  useLayoutEffect(() => cancelReads, [cancelReads]);

  function attach(files: readonly File[]) {
    if (files.length === 0) return;
    const admission = admitImages(
      current.current.length,
      files.map((file) => ({ name: file.name, mime: file.type, size: file.size })),
    );
    setRejected(admission.rejected);
    const batch = admission.accepted.map((index) => ({
      file: files[index],
      entry: {
        id: ++nextId.current,
        name: files[index].name || t("steward.compose.pastedImage"),
        state: "reading",
        reader: new FileReader(),
      } satisfies Attachment,
    }));
    if (!batch.length) return;
    replace([...current.current, ...batch.map(({ entry }) => entry)]);

    for (const { file, entry } of batch) {
      const { id, name, reader } = entry;
      function finish(dataUrl: string | null) {
        if (!current.current.some((item) => item.id === id)) return;
        if (dataUrl) {
          const ready = { id, name, state: "ready", image: { name, mime: file.type, dataUrl } } satisfies Attachment;
          replace(current.current.map((item) => item.id === id ? ready : item));
        } else {
          replace(current.current.filter((item) => item.id !== id));
          setRejected((rejected) => [...rejected, { name, reason: "read" }]);
        }
      }
      reader.onload = () => finish(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = reader.onabort = () => finish(null);
      try {
        reader.readAsDataURL(file);
      } catch {
        finish(null);
      }
    }
  }

  function remove(id: number) {
    const entry = current.current.find((item) => item.id === id);
    replace(current.current.filter((item) => item.id !== id));
    if (entry?.state === "reading") entry.reader.abort();
  }

  const clear = useCallback(() => {
    cancelReads();
    setEntries([]);
    setRejected([]);
  }, [cancelReads]);

  function readyImages(): StewardImage[] | null {
    const images: StewardImage[] = [];
    for (const entry of current.current) {
      if (entry.state === "reading") return null;
      images.push(entry.image);
    }
    return images;
  }

  return { entries, rejected, attach, remove, clear, readyImages };
}

export interface StewardComposerProps {
  draft: string;
  onDraftChange: (text: string) => void;
  attachments: ReturnType<typeof useStewardAttachments>;
  onSend: (images: StewardImage[]) => boolean;
  disabled: boolean;
  connected: boolean;
  /** A turn is in flight and something is typed: what is sent now waits for it to end. */
  queueing: boolean;
  working: boolean;
}

export function StewardComposer({
  draft,
  onDraftChange,
  attachments,
  onSend,
  disabled,
  connected,
  queueing,
  working,
}: StewardComposerProps) {
  const t = useT();
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dropping, setDropping] = useState(false);
  const { entries, rejected, attach, remove, clear, readyImages } = attachments;
  const reading = entries.some((entry) => entry.state === "reading");

  // Grow with the content, between two and eight rows: a chat turn is a sentence, and a
  // pasted paragraph should not take the transcript's place.
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 21;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, MIN_ROWS * line), MAX_ROWS * line)}px`;
  }, [draft, entries.length]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    event.preventDefault();
    if (!disabled) attach(files);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    setDropping(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    if (!disabled) attach(files);
  }

  function send() {
    const images = readyImages();
    if (disabled || !connected || !images || (!draft.trim() && images.length === 0)) return;
    if (onSend(images)) clear();
  }

  const empty = draft.trim() === "" && entries.length === 0;

  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!disabled) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDropping(false);
      }}
      onDrop={onDrop}
      className={cn(
        "rounded-2 border bg-surface transition-colors duration-120 ease-out",
        "field-surface",
        dropping ? "border-accent-line bg-accent-soft" : "border-line-2",
        disabled && "opacity-45",
      )}
    >
      {entries.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-2 pt-2.5">
          {entries.map((entry) => (
            <li key={entry.id} className="relative">
              {entry.state === "ready" ? (
                <img
                  src={entry.image.dataUrl}
                  alt={entry.name}
                  title={entry.name}
                  className="size-14 rounded-2 border border-line object-cover"
                />
              ) : (
                <span
                  title={entry.name}
                  className="flex size-14 items-end overflow-hidden rounded-2 border border-line bg-raised p-1 text-12 text-ink-3"
                >
                  <span className="truncate">{entry.name}</span>
                </span>
              )}
              <IconButton
                size="sm"
                aria-label={t("steward.compose.removeImage", { name: entry.name })}
                className="absolute top-0 right-0 size-7 border border-line bg-raised text-ink-2"
                onClick={() => remove(entry.id)}
              >
                <X size={12} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}

      <textarea
        ref={areaRef}
        rows={MIN_ROWS}
        value={draft}
        disabled={disabled}
        placeholder={t("steward.compose.placeholder")}
        aria-label={t("steward.compose.label")}
        onChange={(e) => onDraftChange(e.target.value)}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        className="block w-full resize-none overflow-y-auto bg-transparent px-3 pt-2.5 pb-1 text-14 leading-[1.75] text-ink placeholder:text-ink-3"
      />

      <div aria-live="polite">
        {rejected.length > 0 && (
          <ul className="px-3 pb-1">
            {rejected.map((refusal, index) => (
              <li key={`${refusal.name}:${index}`} className="text-12 text-danger [overflow-wrap:anywhere]">
                {t(REFUSAL_KEYS[refusal.reason], {
                  name: refusal.name || t("steward.compose.pastedImage"),
                  max: String(MAX_IMAGES),
                  size: String(Math.round(MAX_IMAGE_BYTES / (1024 * 1024))),
                })}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center gap-2 px-2 pb-2">
        <IconButton
          size="sm"
          aria-label={t("steward.compose.attach")}
          title={t("steward.compose.attach")}
          disabled={disabled || entries.length >= MAX_IMAGES}
          onClick={() => fileRef.current?.click()}
        >
          <ImagePlus size={15} aria-hidden />
        </IconButton>
        {/* Quiet, and gone rather than cut in half on a narrow screen (DESIGN.md hard rule 8). */}
        <span className="hidden min-w-0 truncate text-12 text-ink-3 sm:block">
          {t("steward.compose.hint")}
        </span>
        <span className="flex-1" />
        {(reading || queueing) && (
          <span className="min-w-0 text-12 text-ink-2" role="status">
            {t(reading ? "steward.compose.reading" : "steward.compose.queueing")}
          </span>
        )}
        <Button
          size="sm"
          variant="primary"
          disabled={disabled || !connected || empty || reading}
          onClick={send}
          aria-busy={working || undefined}
        >
          <Send size={13} aria-hidden />
          {t("steward.compose.send")}
        </Button>
      </div>

      {/* The native picker stays as the file-selection backing only (DESIGN.md hard rule 2). */}
      <input
        ref={fileRef}
        type="file"
        aria-label={t("steward.compose.attach")}
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        disabled={disabled}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void attach(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}
