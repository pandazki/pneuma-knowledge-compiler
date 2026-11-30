import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileDiff, Inbox, UserRound } from "lucide-react";
import {
  getHistoryActivity,
  listHistory,
  type ActivityDay,
  type HistoryPage,
} from "@/lib/api";
import {
  normalizeHistoryItem,
  type HistoryTimelineItem,
} from "@/lib/history";
import { locateStep, type LocateWalk } from "@/lib/jobLocate";
import { useApp } from "@/lib/store";
import { useT, type TFunction } from "@/lib/useT";
import type { PatchRecord, SidecarClaimRef } from "@/lib/types";
import { patchChanges, type Model } from "@/lib/model";
import { escalationText } from "@/lib/claim";
import { fmtTime, fmtTokens, shortSha } from "@/lib/format";
import {
  firstPage,
  nextPage,
  previousPage,
  type CursorPageState,
} from "@/lib/pagination";
import { PageHeader } from "@/components/PageHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { ActivityHeatmap } from "@/components/ActivityHeatmap";
import { useSourceTitles } from "../_shared/useSourceTitles";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { DefinitionList } from "@/ui/DefinitionList";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { SectionRule } from "@/ui/SectionRule";
import { SkeletonText } from "@/ui/Skeleton";
import { cn } from "@/ui/cn";

const PAGE_SIZE = 25;
const LOCATE_PAGE_LIMIT = 8;

type PatchTimelineItem = Extract<HistoryTimelineItem, { kind: "patch" }>;

function isPatchItem(item: HistoryTimelineItem): item is PatchTimelineItem {
  return item.kind === "patch";
}

export default function HistoryView() {
  const currentUser = useApp((s) => s.currentUser);
  return <HistoryLedger key={currentUser} currentUser={currentUser} />;
}

function HistoryLedger({ currentUser }: { currentUser: string | null }) {
  const t = useT();
  const model = useApp((s) => s.model);
  const selection = useApp((s) => s.selection);
  const select = useApp((s) => s.select);
  const setView = useApp((s) => s.setView);

  const [historyPage, setHistoryPage] = useState<HistoryPage | null>(null);
  const [loadedCursor, setLoadedCursor] = useState<string | null>(null);
  const [pageState, setPageState] = useState<CursorPageState>(firstPage);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activityDays, setActivityDays] = useState<ActivityDay[]>([]);
  const [missingPatch, setMissingPatch] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returningTo = useRef<HTMLElement | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  const locateRef = useRef<LocateWalk | null>(null);
  const activePatchId = selection?.kind === "patch" ? selection.id : null;

  const reload = useCallback(() => {
    locateRef.current = null;
    setMissingPatch(null);
    setHistoryPage(null);
    setPageState(firstPage());
    setReloadKey((key) => key + 1);
  }, []);

  function returnToEditions() {
    returningTo.current =
      listRef.current?.querySelector<HTMLButtonElement>("[aria-current='true']") ??
      listRef.current;
    select(null);
  }

  useEffect(() => {
    if (!currentUser) {
      setActivityDays([]);
      return;
    }
    let live = true;
    void getHistoryActivity(currentUser, "patch")
      .then((calendar) => {
        if (live) setActivityDays(calendar.days);
      })
      .catch(() => {
        if (live) setActivityDays([]);
      });
    return () => {
      live = false;
    };
  }, [currentUser, reloadKey]);

  useEffect(() => {
    if (!currentUser) {
      setHistoryPage(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void listHistory(currentUser, {
      limit: PAGE_SIZE,
      cursor: pageState.cursor,
      kind: "patch",
    })
      .then((page) => {
        if (!live) return;
        setHistoryPage(page);
        setLoadedCursor(pageState.cursor);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!live) return;
        setLoadError((error as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [currentUser, pageState.cursor, reloadKey]);

  const items = useMemo(
    () =>
      (historyPage?.items.map(normalizeHistoryItem) ?? []).filter(isPatchItem),
    [historyPage],
  );
  const selected = activePatchId
    ? items.find((item) => item.ref === activePatchId)
    : items[0];
  const showDetails = activePatchId != null;
  const located = !!selected && activePatchId != null;
  const notFound = missingPatch != null && missingPatch === activePatchId;

  useEffect(() => {
    if (!activePatchId) {
      locateRef.current = null;
      return;
    }
    if (!historyPage || loadedCursor !== pageState.cursor) return;
    const step = locateStep(
      locateRef.current,
      activePatchId,
      {
        ids: items.map((item) => item.ref),
        loadedCursor,
        nextCursor: historyPage.page.next_cursor,
      },
      LOCATE_PAGE_LIMIT,
    );
    if (step.kind === "settled") return;
    locateRef.current = step.walk;
    if (step.kind === "restart") setPageState(firstPage());
    if (step.kind === "advance") setPageState((state) => nextPage(state, step.cursor));
    setMissingPatch(step.kind === "give-up" ? activePatchId : null);
  }, [activePatchId, historyPage, items, loadedCursor, pageState.cursor]);

  useEffect(() => {
    if (!activePatchId) {
      const row = returningTo.current;
      returningTo.current = null;
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    } else if (located || notFound) {
      const detail = detailRef.current;
      const heading = detail?.querySelector("h2") ?? detail;
      heading?.focus({ preventScroll: true });
      detail?.scrollIntoView({ block: "start" });
    }
  }, [activePatchId, located, notFound]);

  function changePage(cursor: string | null) {
    select(null);
    setPageState((state) => cursor ? nextPage(state, cursor) : previousPage(state));
    listRef.current?.scrollIntoView({ block: "start" });
    listRef.current?.querySelector("ol")?.scrollTo({ top: 0 });
  }

  if (!currentUser) {
    return (
      <>
        <PageHeader title={t("history.title")} description={t("history.description")} />
        <EmptyState
          icon={UserRound}
          title={t("history.noUser.title")}
          description={t("history.noUser.description")}
        />
      </>
    );
  }

  const patchCount = historyPage?.counts.patches;
  const headerDescription =
    patchCount == null
      ? t("history.description")
      : t("history.descriptionCount", { count: patchCount });

  return (
    <>
      <div className="mb-6 grid gap-5 border-b border-line pb-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <PageHeader
          className="mb-0 lg:pt-1"
          title={t("history.title")}
          description={headerDescription}
        />
        <ActivityHeatmap
          compact
          className="max-w-full lg:w-96"
          days={activityDays}
          title={t("history.heatmap.title")}
          kindLabels={{ patch: t("history.heatmap.patch") }}
        />
      </div>
      {loadError ? (
        <ErrorState
          title={t("history.loadFailed")}
          error={loadError}
          onRetry={reload}
        />
      ) : historyPage == null ? (
        <SkeletonText lines={9} />
      ) : items.length === 0 && !showDetails ? (
        <EmptyState
          icon={Inbox}
          title={t("history.empty.title")}
          description={t("history.empty.description")}
          action={
            <Button size="sm" onClick={() => setView("ingest")}>
              {t("history.empty.action")}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start">
          <div
            ref={listRef}
            tabIndex={-1}
            aria-label={t("history.editions")}
            role="region"
            aria-busy={loading}
            className={cn(
              "min-w-0 flex-col gap-3 lg:sticky lg:top-[calc(var(--masthead-height)+1rem)] lg:flex",
              showDetails ? "hidden" : "flex",
            )}
          >
            <ol className="border-y border-line lg:max-h-[max(10rem,calc(100dvh-var(--masthead-height)-8rem))] lg:overflow-y-auto">
              {items.map((item) => (
                <TimelineRow
                  key={item.ref}
                  item={item}
                  model={model}
                  selected={activePatchId === item.ref}
                  onSelect={() => select({ kind: "patch", id: item.ref })}
                />
              ))}
            </ol>
            <PaginationBar
              pageIndex={pageState.previous.length}
              limit={PAGE_SIZE}
              itemCount={items.length}
              total={historyPage.page.total}
              hasNext={historyPage.page.next_cursor != null}
              loading={loading}
              noun={t("history.updateNoun")}
              onPrevious={() => changePage(null)}
              onNext={() => {
                const cursor = historyPage.page.next_cursor;
                if (cursor) changePage(cursor);
              }}
            />
          </div>

          <section
            ref={detailRef}
            id="history-edition-detail"
            tabIndex={-1}
            aria-label={t("history.details")}
            className={cn(
              "min-w-0 focus-visible:shadow-none lg:block lg:border-l lg:border-line lg:pl-6",
              showDetails ? "block" : "hidden",
            )}
          >
            {showDetails && (
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 mb-4 h-10 lg:hidden"
                onClick={returnToEditions}
              >
                <ArrowLeft size={16} aria-hidden />
                {t("history.backToEditions")}
              </Button>
            )}
            {selected ? (
              <PatchDetail patch={selected.patch} model={model} />
            ) : notFound ? (
              <Callout tone="warn">
                <p className="break-words">{t("history.locate.notFound", { edition: activePatchId ?? "" })}</p>
                <Button variant="ghost" size="sm" onClick={returnToEditions} className="mt-2 hidden lg:inline-flex">
                  {t("history.backToEditions")}
                </Button>
              </Callout>
            ) : (
              <p role="status" className="text-13 text-ink-3">{t("history.locate.searching")}</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function readableDocumentName(path: string, model: Model | null): string {
  const document = model?.docByPath.get(path);
  if (document?.title) return document.title;
  const parts = path.split("/");
  const filename = parts[parts.length - 1] ?? path;
  return filename.replace(/\.md$/i, "").replaceAll("-", " ");
}

function cleanClaimText(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/\s*\[cite:[^\]]+\]/g, "")
    // Every machinery comment, not just the anchor: a claim that replaces another carries a
    // second `<!-- supersedes: c:… -->` marker, and no marker is prose.
    .replace(/\s*<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength
    ? `${value.slice(0, maxLength).trimEnd()}…`
    : value;
}

/**
 * The patch's one-line summary: its derived brief when one was generated, else the first
 * readable claim. Brief and claim prose are DATA and are never translated — only the
 * "nothing readable here" fallback is copy.
 */
function patchSummary(patch: PatchRecord, t: TFunction): string {
  const brief = (patch.brief ?? "").trim();
  if (brief) return truncateText(brief, 52);
  const firstChange = patch.claims.find(
    (claim) => cleanClaimText(claim.after ?? claim.before).length > 0,
  );
  const text = cleanClaimText(firstChange?.after ?? firstChange?.before);
  if (!text) return t("history.summary.empty");
  return truncateText(text, 52);
}

function patchTitle(patch: PatchRecord, t: TFunction): string {
  const added = patch.claims.filter(
    (claim) => claimKind(claim) === "added",
  ).length;
  const revised = patch.claims.filter(
    (claim) => claimKind(claim) === "revised",
  ).length;
  if (added > 0 && revised > 0) {
    return t("history.patchTitle.addedRevised", { added, revised });
  }
  if (revised > 0) return t("history.patchTitle.revised", { revised });
  if (added > 0) return t("history.patchTitle.added", { added });
  return t("history.patchTitle.generic");
}

function TimelineRow({
  item,
  model,
  selected,
  onSelect,
}: {
  item: PatchTimelineItem;
  model: Model | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  const documentCount = patchChanges(model, item.patch).length;
  const claimCount = item.patch.claims.length;
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected || undefined}
        aria-controls="history-edition-detail"
        className={cn(
          "flex w-full flex-col gap-1 px-3 py-2.5 text-left transition-colors duration-120",
          selected ? "bg-accent-soft" : "hover:bg-hover",
        )}
      >
        <span className="line-clamp-2 font-medium text-13 text-ink">
          {patchSummary(item.patch, t)}
        </span>
        <span className="flex items-baseline justify-between gap-3 text-12 text-ink-3">
          <span>{fmtTime(item.ts)}</span>
          <span className="shrink-0">
            {t("history.row.counts", { documents: documentCount, claims: claimCount })}
          </span>
        </span>
      </button>
    </li>
  );
}

function claimKind(
  claim: SidecarClaimRef,
): "added" | "revised" | "superseded" | "overview" | "unknown" {
  if (claim.type === "claim_added") return "added";
  if (claim.type === "claim_revised") return "revised";
  if (claim.type === "claim_superseded") return "superseded";
  // Not a claim change: the document's head was re-read off the ledger. One event per
  // document, so it carries no anchor and no chain.
  if (claim.type === "overview_rewritten") return "overview";
  if (claim.before != null && claim.after != null) return "revised";
  if (claim.after != null) return "added";
  return "unknown";
}

interface DocumentClaimGroup {
  path: string;
  claims: SidecarClaimRef[];
}

function groupClaimsByDocument(
  patch: PatchRecord,
  model: Model | null,
  unlocatedLabel: string,
): DocumentClaimGroup[] {
  const fallbackPath = patchChanges(model, patch)[0]?.path ?? unlocatedLabel;
  const groups = new Map<string, SidecarClaimRef[]>();
  for (const claim of patch.claims) {
    const path = claim.path ?? fallbackPath;
    const claims = groups.get(path) ?? [];
    claims.push(claim);
    groups.set(path, claims);
  }
  return [...groups].map(([path, claims]) => ({ path, claims }));
}

function PatchDetail({
  patch,
  model,
}: {
  patch: PatchRecord;
  model: Model | null;
}) {
  const t = useT();
  const jump = useApp((s) => s.jump);
  const focusSource = useApp((s) => s.focusSource);
  const currentUser = useApp((s) => s.currentUser);
  // The sources an edition consumed are addressed by id; their titles come on demand (L5).
  const { titles: sourceTitles } = useSourceTitles(currentUser, patch.sources_consumed);

  const jobId = patch.job_id;
  const changes = patchChanges(model, patch);
  const groups = groupClaimsByDocument(patch, model, t("history.unlocatedDocument"));
  const addedCount = patch.claims.filter(
    (claim) => claimKind(claim) === "added",
  ).length;
  const revisedCount = patch.claims.filter(
    (claim) => claimKind(claim) === "revised",
  ).length;
  const flagEntries = Object.entries(patch.flag_counts ?? {});
  const lineage = patch.lineage ?? {};
  const technicalItems = [
    {
      term: t("history.tech.patch"),
      definition: <Mono className="break-all">{patch.patch_id}</Mono>,
    },
    ...(patch.job_id
      ? [
          {
            term: t("history.tech.job"),
            definition: <Mono className="break-all">{patch.job_id}</Mono>,
          },
        ]
      : []),
    ...(patch.base_commit
      ? [
          {
            term: t("history.tech.baseCommit"),
            definition: <Mono>{shortSha(patch.base_commit)}</Mono>,
          },
        ]
      : []),
    ...(lineage.model
      ? [{ term: "model", definition: <Mono>{lineage.model}</Mono> }]
      : []),
    ...(lineage.provider
      ? [{ term: "provider", definition: <Mono>{lineage.provider}</Mono> }]
      : []),
    ...(lineage.tokens != null
      ? [{ term: "tokens", definition: <Mono>{fmtTokens(lineage.tokens)}</Mono> }]
      : []),
    ...(lineage.driver
      ? [{ term: "driver", definition: <Mono>{lineage.driver}</Mono> }]
      : []),
    ...(lineage.producer
      ? [{ term: "producer", definition: <Mono>{lineage.producer}</Mono> }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-8">
      <header>
        <div className="flex items-start gap-3">
          <FileDiff className="mt-1 shrink-0 text-accent" size={18} aria-hidden />
          <div className="min-w-0">
            <h2 tabIndex={-1} className="font-serif text-24 text-ink text-balance focus-visible:shadow-none">
              {patchTitle(patch, t)}
            </h2>
            <p className="mt-1 text-13 text-ink-3">
              {fmtTime(patch.ts)} · {t("history.tech.patch")}{" "}
              <Mono title={patch.patch_id}>{shortSha(patch.patch_id)}</Mono>
            </p>
            {jobId && (
              <button
                type="button"
                onClick={() => jump({ kind: "job", id: jobId }, "process")}
                className="mt-1 min-h-8 text-left text-13 text-accent underline-offset-2 hover:underline"
              >
                {t("history.openJob")}
              </button>
            )}
            {patch.brief?.trim() ? (
              <div className="mt-3 max-w-measure">
                <span className="text-12 text-ink-3">
                  {t("history.brief.label")}
                </span>
                <p className="mt-1 font-serif text-14 leading-relaxed text-ink-2">
                  {patch.brief.trim()}
                </p>
              </div>
            ) : (
              <p className="mt-3 max-w-measure font-serif text-14 leading-relaxed text-ink-2">
                {patchSummary(patch, t)}
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-line py-2 text-13 text-ink-2">
          <span>{t("history.stats.documents", { count: changes.length })}</span>
          <span className="text-ok">{t("history.stats.added", { count: addedCount })}</span>
          <span className="text-accent">
            {t("history.stats.revised", { count: revisedCount })}
          </span>
          <span>
            {t("history.stats.sources", { count: patch.sources_consumed.length })}
          </span>
        </div>
      </header>

      <section>
        <SectionRule no={1} title={t("history.section.diff")} />
        {groups.length > 0 ? (
          <div className="mt-4 flex flex-col gap-6">
            {groups.map((group) => {
              const document = model?.docByPath.get(group.path);
              const docId = document?.document_id ?? null;
              return (
                <article key={group.path}>
                  <header className="flex min-w-0 items-baseline justify-between gap-3 border-b border-line pb-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-medium text-14 text-ink">
                        {readableDocumentName(group.path, model)}
                      </h3>
                      <Mono className="block truncate text-12 text-ink-3">
                        {group.path}
                      </Mono>
                    </div>
                    <Badge tone="neutral">
                      {t("history.group.changes", { count: group.claims.length })}
                    </Badge>
                  </header>
                  <ol>
                    {group.claims.map((claim, index) => {
                      const anchor = claim.anchor?.anchor;
                      const kind = claimKind(claim);
                      const jumpable = !!docId && !!anchor;
                      return (
                        <li
                          key={`${anchor ?? "claim"}-${index}`}
                          className="border-b border-line py-4 last:border-b-0"
                        >
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <Badge tone={kind === "added" ? "ok" : "accent"}>
                              {kind === "added"
                                ? t("history.claim.added")
                                : kind === "revised"
                                  ? t("history.claim.revised")
                                  : kind === "superseded"
                                    ? t("history.claim.superseded")
                                    : kind === "overview"
                                      ? t("history.claim.overview")
                                      : t("history.claim.changed")}
                            </Badge>
                            {anchor && (
                              <Mono className="text-12 text-ink-3">
                                ⚓ {anchor}
                              </Mono>
                            )}
                            {/* A state change names what it replaced: the old claim stays in
                                the document as history, so the reader can go and read it. */}
                            {claim.supersedes && (
                              <Mono className="text-12 text-ink-3">
                                {t("history.claim.supersedesAnchor", {
                                  anchor: claim.supersedes,
                                })}
                              </Mono>
                            )}
                            {jumpable && (
                              <button
                                type="button"
                                className="ml-auto text-12 text-accent underline-offset-2 hover:underline"
                                onClick={() =>
                                  jump(
                                    {
                                      kind: "claim",
                                      documentId: docId,
                                      anchor,
                                    },
                                    "library",
                                  )
                                }
                              >
                                {t("history.claim.viewCurrent")}
                              </button>
                            )}
                          </div>

                          {kind === "revised" && claim.before != null ? (
                            <div className="grid gap-2 md:grid-cols-2">
                              <div className="min-w-0 rounded-2 bg-danger-soft px-3 py-2.5">
                                <span className="text-12 font-medium text-danger">
                                  {t("history.claim.before")}
                                </span>
                                <p className="mt-1 whitespace-pre-wrap break-words font-serif text-14 leading-relaxed text-ink-2">
                                  {cleanClaimText(claim.before)}
                                </p>
                              </div>
                              <div className="min-w-0 rounded-2 bg-ok-soft px-3 py-2.5">
                                <span className="text-12 font-medium text-ok">
                                  {t("history.claim.after")}
                                </span>
                                <p className="mt-1 whitespace-pre-wrap break-words font-serif text-14 leading-relaxed text-ink">
                                  {cleanClaimText(claim.after) || "—"}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="min-w-0 rounded-2 bg-ok-soft px-3 py-2.5">
                              <span className="text-12 font-medium text-ok">
                                +
                              </span>
                              <p className="mt-1 whitespace-pre-wrap break-words font-serif text-14 leading-relaxed text-ink">
                                {cleanClaimText(claim.after ?? claim.note) ||
                                  t("history.claim.noText")}
                              </p>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </article>
              );
            })}
          </div>
        ) : (
          <Callout className="mt-4" tone="info" title={t("history.noPerClaim.title")}>
            {t("history.noPerClaim.body")}
          </Callout>
        )}
      </section>

      <section>
        <SectionRule no={2} title={t("history.section.sources")} />
        <div className="mt-3 flex flex-col border-y border-line">
          {patch.sources_consumed.map((sourceId, index) => (
            <button
              key={sourceId}
              type="button"
              onClick={() => focusSource(sourceId)}
              className="flex min-w-0 items-baseline gap-3 border-b border-line px-1 py-2 text-left transition-colors duration-120 last:border-b-0 hover:bg-hover"
            >
              <span className="shrink-0 text-13 text-ink-2">
                {t("history.source.index", { index: index + 1 })}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                {sourceTitles[sourceId] && (
                  <span className="min-w-0 truncate text-13 text-ink">
                    {sourceTitles[sourceId]}
                  </span>
                )}
                <Mono className="min-w-0 truncate text-12 text-ink-3" title={sourceId}>
                  {sourceId}
                </Mono>
              </span>
              <span className="shrink-0 text-12 text-accent">
                {t("history.source.view")}
              </span>
            </button>
          ))}
          {patch.sources_consumed.length === 0 && (
            <p className="py-2 text-13 text-ink-3">{t("history.source.empty")}</p>
          )}
        </div>
      </section>

      {(patch.escalations.length > 0 || flagEntries.length > 0) && (
        <section>
          <SectionRule no={3} title={t("history.section.review")} />
          <div className="mt-3 flex flex-col gap-2">
            {patch.escalations.map((escalation, index) => {
              const { label, body } = escalationText(escalation);
              return (
                <Callout key={index} tone="notice" title={label}>
                  {body || t("history.escalation.fallbackBody")}
                </Callout>
              );
            })}
            {flagEntries.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {flagEntries.map(([flag, count]) => (
                  <Badge key={flag} tone="warn">
                    {flag} · {count}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer text-13 text-ink-2 marker:text-ink-3">
          {t("history.tech.summary")}
        </summary>
        <DefinitionList className="mt-2" items={technicalItems} />
      </details>
    </div>
  );
}
