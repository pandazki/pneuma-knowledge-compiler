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
    ["author", nestedDisplayValue(meta, "author") ?? nestedDisplayValue(meta, "authors")],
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
  const [context, setContext] = useState(false);
  const [fullText, setFullText] = useState(false);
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
    setContext(false);
    setFullText(false);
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
      const res = await fetchLocator(
        currentUser,
        sourceId,
        {
          blocks: [blockStart, end],
        },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setExact({ start: blockStart, end, text: res.text, status: "ready" });
    } catch (e) {
      if (!controller.signal.aborted)
        setExact({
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

  const openInSources = () => {
    if (!sourceId) return;
    onOpenChange(false);
    jump(
      {
        kind: "source",
        id: sourceId,
        block: blockStart ?? undefined,
        blockEnd: end ?? undefined,
      },
      "sources",
    );
  };

  const originals = detail?.blocks ?? [];
  const cited = originals.filter((block) => inRange(block.index));

  const startIndex = originals.findIndex((block) => block.index === blockStart);
  const endIndex = originals.findIndex((block) => block.index === end);
  const before = startIndex > 0 ? originals.slice(Math.max(0, startIndex - 2), startIndex) : [];
  const after = endIndex >= 0 ? originals.slice(endIndex + 1, endIndex + 3) : [];

  function blocks(rows: SourceDetail["blocks"], highlight = false) {
    return (
      <ol className="divide-y divide-line">
        {rows.map((block) => (
          <li
            key={block.index}
            data-cited-block={highlight ? block.index : undefined}
            className="flex items-baseline gap-3 py-3"
          >
            <Mono className="shrink-0 text-12 text-ink-3">¶{block.index}</Mono>
            <div className="min-w-0">
              <p className="prose whitespace-pre-wrap break-words">{block.text}</p>
              <SourceImageGallery images={block.images} />
            </div>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      title={t(range ? "common.sourceSpan.citedRange" : "common.sourceSpan.original")}
      contentClassName="w-[min(34rem,100vw)]"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-7">
        {loading && <SkeletonText lines={6} />}
        {error && <ErrorState error={error} onRetry={() => void load()} />}
        {detail && (
          <>
            <header>
              <p className="mb-2 text-12 text-ink-2">
                {tOr(`enum.sourceKind.${detail.kind}`, detail.kind)}{" "}
                {range && (
                  <>
                    · <Mono>{range}</Mono>
                  </>
                )}
              </p>
              <h2 className="break-words font-serif text-24 leading-snug text-ink">
                {detail.title || detail.source_id}
              </h2>
            </header>
            {range ? (
              <div>
                {context && blocks(before)}
                <section
                  className="border-l-2 border-accent bg-accent-soft px-4"
                  aria-label={t("common.sourceSpan.citedRange")}
                >
                  {cited.length > 0 ? (
                    blocks(cited, true)
                  ) : (
                    <p className="py-3 text-13">{t("common.sourceSpan.missing")}</p>
                  )}
                </section>
                {context && blocks(after)}
                {(before.length > 0 || after.length > 0) && (
                  <button
                    type="button"
                    aria-expanded={context}
                    className="mt-2 min-h-8 text-13 text-accent"
                    onClick={() => setContext((value) => !value)}
                  >
                    {t(context ? "common.sourceSpan.lessContext" : "common.sourceSpan.nearby")}
                  </button>
                )}
              </div>
            ) : (
              blocks(detail.blocks)
            )}
            {range && (
              <details
                open={fullText}
                onToggle={(event) => setFullText(event.currentTarget.open)}
                className="border-y border-line py-3"
              >
                <summary className="cursor-pointer text-14 font-medium">
                  {t("common.sourceSpan.context", { n: detail.blocks.length })}
                </summary>
                {fullText && blocks(detail.blocks)}
              </details>
            )}
            {lens === "owner" && (
              <Button size="sm" className="self-start" onClick={openInSources}>
                {t("common.sourceSpan.openInSources")} <ArrowUpRight size={14} aria-hidden />
              </Button>
            )}
            <details className="border-t border-line py-3 text-13">
              <summary className="cursor-pointer text-ink-2">
                {t("common.sourceSpan.record")}
              </summary>
              <Mono className="my-3 block break-all text-12 text-ink-3">{detail.source_id}</Mono>
              {metadata.length > 0 && (
                <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2">
                  {metadata.map((item) => (
                    <div key={item.key} className="contents">
                      <dt className="text-ink-3">{t(`common.sourceSpan.metadata.${item.key}`)}</dt>
                      <dd className="min-w-0 break-words" title={item.value}>
                        {MOMENT_KEYS.has(item.key) ? fmtMoment(item.value) : item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {currentUser && (
                <SourceCollectionProvenance userId={currentUser} sourceId={detail.source_id} />
              )}
            </details>
            {range && (
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={fetching}
                  onClick={() => void fetchExact()}
                >
                  <Crosshair size={14} aria-hidden />
                  {t("common.sourceSpan.fetchExact")}
                </Button>
                {exactResult && (
                  <p
                    role="status"
                    className="mt-2 whitespace-pre-wrap break-words border-l border-line pl-3 text-14"
                  >
                    {exactResult.text}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
