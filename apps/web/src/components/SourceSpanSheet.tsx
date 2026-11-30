import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Crosshair } from "lucide-react";
import { fetchLocator, getSource, type SourceDetail } from "@/lib/api";
import { citationRangeLabel } from "@/lib/citations";
import { fmtMoment } from "@/lib/format";
import { useApp } from "@/lib/store";
import { useT, useTOr } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { Drawer } from "@/ui/Drawer";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { SkeletonText } from "@/ui/Skeleton";
import { cn } from "@/ui/cn";
import { SourceImageGallery } from "@/views/sources/SourceReaders";
import { SourceCollectionProvenance } from "@/views/sources/SourceCollectionProvenance";

export interface SourceSpanSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceId: string | null;
  /** The highlighted target block range (inclusive). */
  blockStart?: number | null;
  blockEnd?: number | null;
}

type SourceMetadataKey =
  | "occurredOn"
  | "author"
  | "createdAt"
  | "updatedAt"
  | "timezone"
  | "participants";

interface SourceMetadataItem {
  key: SourceMetadataKey;
  value: string;
}

type ExactResult = {
  start: number;
  end: number;
  text: string;
  status: "ready" | "error";
};

function recordValue(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function displayValue(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    const values = value.map(displayValue).filter((item): item is string => item != null);
    return values.length > 0 ? values.join(" · ") : null;
  }
  return null;
}

function nestedDisplayValue(meta: Record<string, unknown>, key: string): string | null {
  return (
    displayValue(meta[key]) ??
    displayValue(recordValue(meta.frontmatter)[key]) ??
    displayValue(recordValue(meta.metadata)[key])
  );
}

function participantNames(meta: Record<string, unknown>): string | null {
  const participants = Array.isArray(meta.participants) ? meta.participants : [];
  const names = participants
    .map((participant) => {
      const value = recordValue(participant);
      return displayValue(value.display_name) ?? displayValue(value.name);
    })
    .filter((name): name is string => name != null);
  return names.length > 0 ? names.join(" · ") : null;
}

/** The metadata keys whose values are moments, and are shown as the page shows moments. */
const MOMENT_KEYS: ReadonlySet<SourceMetadataKey> = new Set([
  "occurredOn",
  "createdAt",
  "updatedAt",
]);

/** Credibility metadata only: render values the source actually carries, never placeholders. */
function sourceMetadata(detail: SourceDetail): SourceMetadataItem[] {
  const meta = detail.meta ?? {};
  const candidates: Array<[SourceMetadataKey, string | null]> = [
    ["occurredOn", nestedDisplayValue(meta, "occurred_on")],
    [
      "author",
      nestedDisplayValue(meta, "author") ?? nestedDisplayValue(meta, "authors"),
    ],
    ["createdAt", nestedDisplayValue(meta, "created_at")],
    [
      "updatedAt",
      nestedDisplayValue(meta, "updated_at") ?? nestedDisplayValue(meta, "modified_at"),
    ],
    ["timezone", nestedDisplayValue(meta, "timezone")],
    ["participants", participantNames(meta)],
  ];
  return candidates.flatMap(([key, value]) => (value == null ? [] : [{ key, value }]));
}

/**
 * The citation landing rail: a source's original text (mono block numbers + serif prose) with
 * the target range highlighted accent-soft, plus a fetch-locator exact-span button. Shared by
 * recall / ask / suggestion / library.
 */
export function SourceSpanSheet(props: SourceSpanSheetProps) {
  const currentUser = useApp((state) => state.currentUser);
  // A different source or tenant owns a different set of original text and observations.
  return <SourceSpanContent key={`${currentUser}\0${props.sourceId}`} {...props} />;
}

function SourceSpanContent({
  open,
  onOpenChange,
  sourceId,
  blockStart = null,
  blockEnd = null,
}: SourceSpanSheetProps) {
  const currentUser = useApp((s) => s.currentUser);
  const jump = useApp((s) => s.jump);
  // The sheet itself is a footnote lookup and every lens gets it; the corner action out of
  // it opens the Sources catalogue, which is the owner's.
  const lens = useApp((s) => s.lens);
  const t = useT();
  const tOr = useTOr();
  const [detail, setDetail] = useState<SourceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exact, setExact] = useState<ExactResult | null>(null);
  const [fetching, setFetching] = useState(false);
  const detailRequest = useRef<AbortController | null>(null);
  const spanRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!currentUser || !sourceId) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const next = await getSource(currentUser, sourceId, controller.signal);
      if (!controller.signal.aborted) setDetail(next);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [currentUser, sourceId]);

  useEffect(() => {
    if (open) {
      setDetail(null);
      void load();
    }
    return () => detailRequest.current?.abort();
  }, [open, load]);

  useEffect(() => {
    setExact(null);
    setFetching(false);
    return () => spanRequest.current?.abort();
  }, [open, blockStart, blockEnd]);

  const fetchExact = async () => {
    if (!currentUser || !sourceId || blockStart == null) return;
    spanRequest.current?.abort();
    const controller = new AbortController();
    spanRequest.current = controller;
    const end = blockEnd ?? blockStart;
    setExact(null);
    setFetching(true);
    try {
      const res = await fetchLocator(currentUser, sourceId, {
        blocks: [blockStart, end],
      }, controller.signal);
      if (!controller.signal.aborted) setExact({ start: blockStart, end, text: res.text, status: "ready" });
    } catch (e) {
      if (!controller.signal.aborted) setExact({
        start: blockStart,
        end,
        text: t("common.sourceSpan.fetchFailed", { detail: (e as Error).message }),
        status: "error",
      });
    } finally {
      if (!controller.signal.aborted) setFetching(false);
    }
  };

  const inRange = (index: number) =>
    blockStart != null && index >= blockStart && index <= (blockEnd ?? blockStart);

  const metadata = detail ? sourceMetadata(detail) : [];
  const end = blockEnd ?? blockStart;
  const exactResult = exact?.start === blockStart && exact?.end === end ? exact : null;
  const range = blockStart == null ? null : citationRangeLabel(blockStart, end ?? blockStart);

  const firstHitRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (!open || !detail || blockStart == null) return;
    const frame = requestAnimationFrame(() => firstHitRef.current?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [open, detail, blockStart, blockEnd]);

  const openInSources = () => {
    if (!sourceId) return;
    onOpenChange(false);
    jump({
      kind: "source",
      id: sourceId,
      block: blockStart ?? undefined,
      blockEnd: end ?? undefined,
    }, "sources");
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      title={detail
        ? <span className="block max-w-[min(29.5rem,calc(100vw-4.5rem))] truncate" title={detail.title}>{detail.title}</span>
        : t("common.sourceSpan.title")}
      contentClassName="w-[min(34rem,100vw)]"
    >
      {detail && (
        <div className="sticky top-0 z-10 flex flex-col border-b border-line bg-raised px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {range && (
              <p className="mr-auto text-13 font-medium text-ink">
                {t("common.sourceSpan.citedRange")} <Mono className="text-accent">{range}</Mono>
              </p>
            )}
            {range && (
              <Button size="sm" variant="ghost" className="h-9 sm:h-7" loading={fetching} onClick={() => void fetchExact()}>
                <Crosshair size={14} aria-hidden />
                {t("common.sourceSpan.fetchExact")}
              </Button>
            )}
            {lens === "owner" && (
              <Button size="sm" variant="ghost" className="h-9 text-accent sm:h-7" onClick={openInSources}>
                {t("common.sourceSpan.openInSources")}
                <ArrowUpRight size={14} aria-hidden />
              </Button>
            )}
          </div>
          <div aria-live="polite">
            {exactResult?.status === "ready" && (
              <section className="mt-2 rounded-2 border border-accent-line bg-accent-soft px-3 py-2">
                <h2 className="mb-1 text-13 font-medium text-ink">{t("common.sourceSpan.title")}</h2>
                <p tabIndex={0} className="prose max-h-[min(25dvh,12rem)] overflow-y-auto whitespace-pre-wrap break-words text-14">
                  {exactResult.text}
                </p>
              </section>
            )}
            {exactResult?.status === "error" && <p className="mt-2 text-13 text-danger">{exactResult.text}</p>}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-4 p-4">
        {loading && <SkeletonText lines={8} />}
        {error && <ErrorState error={error} onRetry={() => void load()} />}
        {detail && (
          <>
            <div className="flex flex-wrap items-baseline gap-2 text-12 text-ink-2">
              <span>{tOr(`enum.sourceKind.${detail.kind}`, detail.kind)}</span>
              <Mono className="min-w-0 break-all text-ink-3">{detail.source_id}</Mono>
            </div>
            {metadata.length > 0 && (
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-y border-line py-3 text-12">
                {metadata.map((item) => (
                  <div key={item.key} className="contents">
                    <dt className="text-ink-3">
                      {t(`common.sourceSpan.metadata.${item.key}`)}
                    </dt>
                    {/* A provider writes its own date format; the page has one. `fmtMoment`
                        reads a day as a day and a stamp as a stamp, and leaves anything
                        that is neither exactly as it was written. */}
                    <dd className="min-w-0 break-words text-ink-2" title={item.value}>
                      {MOMENT_KEYS.has(item.key) ? fmtMoment(item.value) : item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {currentUser && <SourceCollectionProvenance userId={currentUser} sourceId={detail.source_id} />}
            <ol className="flex flex-col">
              {detail.blocks.map((b) => (
                <li
                  key={b.index}
                  ref={b.index === blockStart ? firstHitRef : undefined}
                  data-cited-block={inRange(b.index) ? b.index : undefined}
                  className={cn(
                    "flex scroll-mt-32 gap-3 border-b border-line px-1 py-2",
                    inRange(b.index) && "cite-pulse bg-accent-soft",
                  )}
                >
                  <Mono className="w-8 shrink-0 pt-0.5 text-right text-12 text-ink-3">
                    b{b.index}
                  </Mono>
                  <div className="min-w-0 flex-1">
                    <p className="prose text-14 whitespace-pre-wrap">{b.text}</p>
                    <SourceImageGallery images={b.images} />
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Drawer>
  );
}
