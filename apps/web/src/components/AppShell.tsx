import { useRef, useState, type ReactNode } from "react";
import { PanelLeft } from "lucide-react";
import { useApp } from "@/lib/store";
import { LENS_HOME, showsShellChrome } from "@/lib/lenses";
import type { ViewName } from "@/lib/types";
import { useT } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Drawer } from "@/ui/Drawer";
import { IconButton } from "@/ui/IconButton";
import { Mono } from "@/ui/Mono";
import { Stamp } from "@/ui/Stamp";
import { cn } from "@/ui/cn";
import { TocNav } from "./TocNav";
import { StewardEntry } from "./StewardEntry";
import { UserPicker } from "./UserPicker";
import { SnapshotPicker } from "./SnapshotPicker";
import { ThemeToggle } from "./ThemeToggle";
import { LocaleToggle } from "./LocaleToggle";

/**
 * Views that own their scrolling (the scroll charter): their content column is bounded to
 * the viewport on wide screens so the view can pin its controls and let each content area
 * scroll on its own. Every other view keeps the ordinary page scroll, unchanged — the list
 * grows one view at a time as the charter rolls out.
 */
const VIEWPORT_PANE_VIEWS: ReadonlySet<ViewName> = new Set<ViewName>([
  "library",
  "recall",
  "sources",
  "engine_console",
  // The listing and the record it opens are read together; either scrolling the page out
  // from under the other is the failure the charter exists to prevent.
  "consultations",
  // Live Context watches a conversation and a suggestion at the same time, in two panes side
  // by side. Either of them scrolling the page out from under the other is the failure that
  // layout exists to prevent, so the page takes the viewport and the panes scroll inside it.
  "live_context",
  // The conversation and the steps it produces are watched together, and the composer must
  // stay reachable while the transcript grows under it.
  "steward",
]);

/**
 * Views that take the full content column instead of the article measure.
 *
 * `max-w-content` is a READING width — it exists so prose does not run to 200 characters a
 * line. A view whose content is two live panes side by side is not prose, and holding it to a
 * reading measure spends a third of a wide screen on margin while the conversation it is
 * showing wraps every eight words. The Engine Console already sits outside the measure for
 * the same reason; this is that rule named rather than special-cased twice.
 */
const WIDE_PANE_VIEWS: ReadonlySet<ViewName> = new Set<ViewName>(["live_context", "attention"]);

/**
 * The app shell: top bar (wordmark + mobile contents button + StewardEntry / UserPicker /
 * SnapshotPicker / LocaleToggle / ThemeToggle) + the desktop contents rail (232px) + the
 * content column (max-w-content). The notice strip, the offline warning and the
 * historical-snapshot archive stamp banner all live here.
 *
 * The top bar is the console's GLOBAL administration, and identity is not an administrative
 * control — it decides what the whole app is. So the lens switcher is not here: it sits at
 * the foot of the contents rail, under the chapters it decides the length of.
 *
 * What the visitor lenses lose from this bar is the snapshot pin, and only that, because the
 * reading room draws no pin banner: a pin taken there would answer from a frozen copy while
 * the page said nothing about it. The library picker stays under every lens — this console
 * is a demo and operator bench, and which library is on the bench is the first thing anyone
 * sitting down at one needs. `SHELL_CHROME_LENSES` in lib/lenses.ts is where that is
 * declared; nothing here keeps a second opinion.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const view = useApp((s) => s.view);
  const lens = useApp((s) => s.lens);
  const notice = useApp((s) => s.notice);
  const dismissNotice = useApp((s) => s.dismissNotice);
  const usersError = useApp((s) => s.usersError);
  const loadUsers = useApp((s) => s.loadUsers);
  const currentSnapshot = useApp((s) => s.currentSnapshot);
  const currentKbSnapshot = useApp((s) => s.currentKbSnapshot);
  const setKbSnapshot = useApp((s) => s.setKbSnapshot);
  const setSnapshot = useApp((s) => s.setSnapshot);
  const [tocOpen, setTocOpen] = useState(false);
  const activeChapter = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const t = useT();

  return (
    <div className="min-h-screen bg-bg text-ink">
      <button
        type="button"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-2 focus:bg-raised focus:px-3 focus:py-2"
        onClick={() => mainRef.current?.focus()}
      >
        {t("nav.skipToContent")}
      </button>
      <header className="sticky top-0 z-40 grid h-[var(--masthead-height)] grid-cols-[minmax(0,1fr)_auto] grid-rows-2 items-center border-b border-line bg-surface sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:grid-rows-1 sm:gap-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 px-2 sm:px-0">
          <Drawer
            open={tocOpen}
            onOpenChange={setTocOpen}
            side="left"
            title={t("nav.toc.aria")}
            initialFocusRef={activeChapter}
            contentClassName="w-80 max-w-[calc(100%-2rem)]"
            trigger={
              <IconButton aria-label={t("nav.toc.open")} className="size-10 sm:size-8 lg:hidden">
                <PanelLeft size={17} aria-hidden />
              </IconButton>
            }
          >
            <TocNav activeItemRef={activeChapter} onNavigate={() => setTocOpen(false)} />
          </Drawer>
          <button
            type="button"
            onClick={() => useApp.getState().setView(LENS_HOME[lens])}
            className="min-w-0 truncate rounded-1 font-serif text-16 font-medium text-ink"
          >
            Pneuma
            <span className="hidden min-[420px]:max-sm:inline min-[900px]:inline">
              {" "}
              <span className="text-ink-3">·</span> Knowledge Compiler
            </span>
          </button>
        </div>
        <div className="pr-2 sm:pr-0">
          <StewardEntry />
        </div>
        <div className="col-span-2 flex h-full min-w-0 items-center gap-1 border-t border-line bg-bg px-2 sm:col-span-1 sm:gap-1.5 sm:border-0 sm:bg-transparent sm:px-0">
          {showsShellChrome("userPicker", lens) && <UserPicker />}
          {showsShellChrome("snapshotPin", lens) && <SnapshotPicker />}
          <div className="ml-auto flex shrink-0 items-center gap-1 border-l border-line pl-1 sm:pl-1.5">
            <LocaleToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>

      {usersError && (
        <Callout tone="warn" variant="inline" className="border-b border-line">
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t("nav.offline")}</span>
            <Mono className="text-12 text-ink-2">{usersError}</Mono>
            <Button size="sm" variant="ghost" onClick={() => void loadUsers()}>
              {t("common.retry")}
            </Button>
          </span>
        </Callout>
      )}
      {notice && (
        <Callout tone="notice" variant="inline" onDismiss={dismissNotice} className="border-b border-line">
          {t(notice.key, notice.params)}
        </Callout>
      )}

      <div className="flex items-start">
        <aside className="sticky top-[var(--masthead-height)] hidden h-[calc(100dvh-var(--masthead-height))] w-[232px] shrink-0 border-r border-line bg-surface lg:block">
          <TocNav />
        </aside>
        <main ref={mainRef} tabIndex={-1} className="min-w-0 flex-1 focus-visible:shadow-none focus-visible:outline-none">
          <div
            className={cn(
              "w-full",
              view === "engine_console"
                ? "flex min-h-0 flex-col lg:h-[calc(100dvh-var(--masthead-height))] lg:overflow-hidden"
                : WIDE_PANE_VIEWS.has(view)
                  ? "px-4 py-4 sm:px-6"
                  : "mx-auto max-w-content px-4 py-6 sm:px-8",
              // The snapshot banner is inside the box, so the panes below it shrink by
              // exactly its height instead of guessing at it.
              VIEWPORT_PANE_VIEWS.has(view) && view !== "engine_console" &&
                "flex flex-col lg:h-[calc(100dvh-var(--masthead-height))] lg:min-h-0",
            )}
          >
            {currentSnapshot && (
              // Same visual language for both read planes, different words: a frozen snapshot
              // is named by its label (it answers questions), a bare commit by its ref (it is
              // canonical-only browsing).
              <div
                className={cn(
                  "flex shrink-0 flex-wrap items-center gap-3 border-b border-line",
                  view === "engine_console" ? "px-4 py-3" : "mb-6 pb-4",
                )}
              >
                <Stamp tone="warn">
                  {t(currentKbSnapshot ? "nav.snapshot.kbBanner" : "nav.snapshotBanner")}
                </Stamp>
                <Mono
                  className="min-w-0 max-w-full truncate text-13 text-ink-2"
                  title={currentKbSnapshot ? currentKbSnapshot.label : currentSnapshot}
                >
                  {currentKbSnapshot ? currentKbSnapshot.label : currentSnapshot}
                </Mono>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setKbSnapshot(null);
                    setSnapshot(null);
                  }}
                >
                  {t("nav.backToHead")}
                </Button>
              </div>
            )}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
