import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";
import { useT } from "@/lib/useT";
import { cn } from "./cn";

export interface ComboboxItem {
  value: string;
  /** Primary copy (one of the things the filter matches on). */
  label: string;
  /** Extra filter keywords (user_id, ref, …). */
  keywords?: string;
  disabled?: boolean;
  /** Group name (e.g. "recent" / "all"); consecutive items sharing one form a section. */
  group?: string;
  /** Custom row renderer; falls back to rendering `label`. */
  render?: () => ReactNode;
}

export interface ComboboxProps {
  /** Current value (null = nothing selected). */
  value: string | null;
  onChange: (value: string) => void;
  items: ComboboxItem[];
  /** Trigger content, drawn by the caller (e.g. avatar + name). */
  trigger: ReactNode;
  triggerAriaLabel: string;
  filterPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  /** Note shown beside the trigger while disabled (e.g. "no versions yet"). */
  disabledNote?: string;
  /** Footer action area; receives the live filter text and `close` (e.g. "new profile …"). */
  footer?: (query: string, close: () => void) => ReactNode;
  /** Whether the surface matches the trigger width or is fixed. Defaults to 280px. */
  contentClassName?: string;
}

/**
 * Combobox = Radix Popover + a filter input + a hand-drawn listbox (arrows move, Enter
 * selects, Esc closes). Shared by UserPicker / SnapshotPicker.
 */
export function Combobox({
  value,
  onChange,
  items,
  trigger,
  triggerAriaLabel,
  filterPlaceholder,
  emptyText,
  disabled,
  disabledNote,
  footer,
  contentClassName,
}: ComboboxProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) || (it.keywords ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  const selectable = filtered.filter((item) => !item.disabled);
  const active = selectable.find((item) => item.value === highlight)
    ?? selectable.find((item) => item.value === value)
    ?? selectable[0];

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setQuery("");
      setHighlight(null);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (open) activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active?.value, open]);

  const choose = (item: ComboboxItem) => {
    if (item.disabled) return;
    onChange(item.value);
    setOpen(false);
  };

  const onListKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || !active) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = (selectable.indexOf(active) + step + selectable.length) % selectable.length;
      setHighlight(selectable[index].value);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    }
  };
  const footerContent = footer?.(query, () => setOpen(false));

  // group heading: insert the group name before its first item
  let lastGroup: string | undefined;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <div className="inline-flex min-w-0 items-center gap-1.5">
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-describedby={disabled && disabledNote ? `${baseId}-disabled-note` : undefined}
            className={cn(
              "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-2 border border-line-2 bg-surface px-2 text-13 sm:px-2.5 text-ink",
              "data-[state=open]:border-accent-line data-[state=open]:bg-accent-soft",
              "transition-colors duration-120 ease-out hover:not-disabled:bg-hover",
              "disabled:cursor-not-allowed disabled:opacity-45",
            )}
          >
            {trigger}
            <span className="sr-only">{triggerAriaLabel}</span>
            <ChevronDown size={13} aria-hidden className="shrink-0 text-ink-3" />
          </button>
        </PopoverPrimitive.Trigger>
        {disabled && disabledNote && <span id={`${baseId}-disabled-note`} className="sr-only text-12 text-ink-3 sm:not-sr-only">{disabledNote}</span>}
      </div>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(event) => {
            if (!inputRef.current) return;
            event.preventDefault();
            inputRef.current.focus();
          }}
          className={cn(
            "z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[280px] max-w-[var(--radix-popover-content-available-width)] flex-col rounded-3 border border-line bg-raised shadow-overlay",
            contentClassName,
          )}
        >
          <div className="field-surface flex h-9 shrink-0 items-center gap-2 rounded-t-3 border-b border-line bg-surface px-3">
            <Search size={14} aria-hidden className="shrink-0 text-ink-3" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label={filterPlaceholder ?? t("common.filterPlaceholder")}
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={active ? `${listboxId}-opt-${filtered.indexOf(active)}` : undefined}
              value={query}
              placeholder={filterPlaceholder ?? t("common.filterPlaceholder")}
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlight(null);
              }}
              onKeyDown={onListKeyDown}
              className="h-full min-w-0 flex-1 text-13 text-ink"
            />
          </div>
          <ul
            id={listboxId}
            role="listbox"
            aria-label={triggerAriaLabel}
            className="min-h-0 max-h-64 overflow-y-auto overscroll-y-contain p-1"
          >
            {filtered.length === 0 && (
              <li className="px-2.5 py-3 text-center text-13 text-ink-3">
                {emptyText ?? t("common.noMatches")}
              </li>
            )}
            {filtered.map((item, index) => {
              const highlighted = active?.value === item.value;
              const selected = item.value === value;
              const header =
                item.group !== lastGroup && item.group ? (
                  <li
                    key={`g-${item.group}`}
                    aria-hidden
                    className="px-2.5 pt-2 pb-1 text-12 text-ink-3 first:pt-1"
                  >
                    {item.group}
                  </li>
                ) : null;
              lastGroup = item.group;
              return [
                header,
                <li
                  key={item.value}
                  ref={highlighted ? activeRef : undefined}
                  id={`${listboxId}-opt-${index}`}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={item.disabled || undefined}
                  onMouseEnter={() => {
                    if (!item.disabled) setHighlight(item.value);
                  }}
                  onClick={() => choose(item)}
                  className={cn(
                    "flex min-h-8 cursor-pointer items-center gap-2 rounded-1 px-2.5 py-1.5 text-13 text-ink",
                    highlighted && "bg-accent-soft",
                    selected && "font-medium",
                    item.disabled && "cursor-not-allowed opacity-45",
                  )}
                >
                  <div className="min-w-0 flex-1">{item.render ? item.render() : item.label}</div>
                  {selected && <Check size={14} aria-hidden className="shrink-0 text-accent" />}
                </li>,
              ];
            })}
          </ul>
          {footerContent != null && (
            <div className="shrink-0 border-t border-line p-1">{footerContent}</div>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
