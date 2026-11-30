import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronDown, MessagesSquare, Plus } from "lucide-react";
import { deriveVisitorClass } from "@/lib/lenses";
import { useApp, type AskTurn } from "@/lib/store";
import {
  askBriefingStream,
  buildBriefingStream,
  getBriefing,
  listBriefings,
  listSources,
  type BriefingBuilt,
  type BriefingDetail,
  type BriefingSummary,
  type SourceSummary,
} from "@/lib/api";
import { briefingTextLines } from "@/lib/ask";
import { fmtCount, fmtTime } from "@/lib/format";
import {
  firstPage,
  nextPage,
  previousPage,
  type CursorPageState,
  type Page,
} from "@/lib/pagination";
import { useT, useTOr } from "@/lib/useT";
import { PageHeader } from "@/components/PageHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { CitationList, type CitationEntry } from "@/components/CitationList";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Checkbox } from "@/ui/Checkbox";
import { DefinitionList } from "@/ui/DefinitionList";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { NumberField } from "@/ui/NumberField";
import { SearchField } from "@/ui/SearchField";
import "./briefings.css";
import { Select } from "@/ui/Select";
import { SkeletonText } from "@/ui/Skeleton";
import { TextField } from "@/ui/TextField";
import { TextArea } from "@/ui/TextArea";
import { CitedAnswer } from "../_shared/CitedAnswer";
import { StageStrip } from "../_shared/StageStrip";
import { UsageLine } from "../_shared/UsageLine";
import { useLiveLane } from "../_shared/useLiveLane";
import { useSourceTitles } from "../_shared/useSourceTitles";

const SOURCE_PAGE_SIZE = 12;

/**
 * Ask: first build a briefing — a frozen knowledge pack, anchored to sources or gathered by a
 * query — then keep questioning it. Both the build inputs and the question thread live in
 * `store.askCache`, so jumping to Sources to read a citation and coming Back loses nothing.
 */
export default function AskView() {
  const currentUser = useApp((s) => s.currentUser);
  return <BriefingAskView key={currentUser} currentUser={currentUser} />;
}

function BriefingAskView({ currentUser }: { currentUser: string | null }) {
  const t = useT();
  const tOr = useTOr();
  const currentSnapshot = useApp((s) => s.currentSnapshot);
  const frozen = useApp((s) => s.currentKbSnapshot);
  const missingCommit = frozen !== null && !frozen.canonical_ref;
  const focusSource = useApp((s) => s.focusSource);
  const askCache = useApp((s) => s.askCache);
  const setAskCache = useApp((s) => s.setAskCache);
  const selectBriefing = useApp((s) => s.selectBriefing);
  const { composing, budget, scopeQuery, selected: selectedIds, briefing, question, turns } = askCache;
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  const [sourcePage, setSourcePage] = useState<Page<SourceSummary> | null>(null);
  const [sourcePageState, setSourcePageState] = useState<CursorPageState>(firstPage);
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourceKind, setSourceKind] = useState("all");
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const sourceRequestVersion = useRef(0);
  const [history, setHistory] = useState<BriefingSummary[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [choosingSources, setChoosingSources] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // The same stance the Recall lanes carry: a briefing ask is an answering lane too, and
  // the stance is derived from who is at the console rather than picked beside the question.
  const visitorClass = useApp((s) => deriveVisitorClass(s.lens));
  const [askError, setAskError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => () => activeRequest.current?.abort(), []);
  // Both halves of this page cost real seconds, and both are now watched the same way as
  // Recall's lanes: the build's retrieval/expansion/assembly, and each question's loop.
  const liveBuild = useLiveLane(building);
  const liveAsk = useLiveLane(asking);

  const sources = sourcePage?.items ?? null;

  // A footnote names its source by title. The picker page only knows the titles of the rows
  // it has shown, and an answer cites whatever the briefing holds — so every cited source the
  // page has not met is looked up once, through the same cache Recall and Process use.
  const cited = useMemo(
    () => [
      ...new Set([
        ...turns.flatMap((turn) => turn.citations.map((c) => c.source_id)),
        ...(history ?? []).flatMap((entry) =>
          entry.scope?.query?.trim() ? [] : (entry.scope?.source_ids ?? []).slice(0, 1),
        ),
      ]),
    ],
    [turns, history],
  );
  const { titles, remember } = useSourceTitles(currentUser, cited);

  const loadSources = useCallback(() => {
    if (!currentUser) return;
    const requestVersion = ++sourceRequestVersion.current;
    setSourcesError(null);
    setSourcesLoading(true);
    listSources(currentUser, {
      limit: SOURCE_PAGE_SIZE,
      cursor: sourcePageState.cursor,
      query: sourceQuery.trim() || null,
      kind: sourceKind === "all" ? null : sourceKind,
    })
      .then((page) => {
        if (requestVersion !== sourceRequestVersion.current) return;
        setSourcePage(page);
        // The rows this page listed are titles the cache now knows for free.
        remember(page.items);
      })
      .catch((e) => {
        if (requestVersion !== sourceRequestVersion.current) return;
        setSourcePage(null);
        setSourcesError((e as Error).message);
      })
      .finally(() => {
        if (requestVersion === sourceRequestVersion.current) {
          setSourcesLoading(false);
        }
      });
  }, [currentUser, remember, sourceKind, sourcePageState.cursor, sourceQuery]);

  const loadHistory = useCallback(() => {
    if (!currentUser) return;
    setHistoryError(null);
    listBriefings(currentUser)
      .then(setHistory)
      .catch((e) => {
        setHistory([]);
        setHistoryError((e as Error).message);
      });
  }, [currentUser]);

  useEffect(() => {
    if (composing && choosingSources) loadSources();
  }, [composing, choosingSources, loadSources]);
  useEffect(loadHistory, [loadHistory]);

  const jumpToCitation = useCallback(
    (c: CitationEntry) =>
      focusSource(
        c.sourceId,
        c.blockStart != null ? { start: c.blockStart, end: c.blockEnd ?? c.blockStart } : null,
      ),
    [focusSource],
  );

  if (!currentUser) {
    return (
      <>
        <PageHeader title={t("ask.title")} description={t("ask.descriptionShort")} />
        <EmptyState
          icon={MessagesSquare}
          title={t("ask.noUser.title")}
          description={t("ask.noUser.description")}
        />
      </>
    );
  }

  /** Every briefing change goes through here: the store resets the thread and the draft
   * question, and the one piece of thread state that is local — the last ask error — is
   * cleared beside it. Nothing about the previous pack survives the switch. */
  function pickBriefing(next: BriefingBuilt | null) {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setBuilding(false);
    setAsking(false);
    selectBriefing(next);
    setAskError(null);
  }

  function showShelf() {
    pickBriefing(null);
    setAskCache({ composing: false });
    setChoosingSources(false);
    setBuildError(null);
  }

  function scopeTitle(entry: BriefingSummary) {
    const topic = entry.scope?.query?.trim();
    if (topic) return topic;
    const ids = entry.scope?.source_ids ?? [];
    if (ids.length)
      return (titles[ids[0]] || ids[0]) + (ids.length > 1 ? ` +${ids.length - 1}` : "");
    return t("ask.shelf.untitled", { id: entry.briefing_id.slice(-8) });
  }

  function toggleSource(id: string) {
    const next = selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
    setAskCache({ selected: next });
  }

  const canBuild = !missingCommit && (scopeQuery.trim() !== "" || selected.size > 0);

  async function onBuild() {
    if (!currentUser || !canBuild || activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    setBuilding(true);
    setBuildError(null);
    liveBuild.reset();
    const isCurrent = () => {
      const state = useApp.getState();
      return (
        !request.signal.aborted &&
        state.currentUser === currentUser &&
        state.currentSnapshot === currentSnapshot &&
        state.currentKbSnapshot?.snapshot_id === frozen?.snapshot_id
      );
    };

    try {
      await buildBriefingStream(
        currentUser,
        {
          query: scopeQuery.trim() || null,
          source_ids: [...selected],
          budget_chars: budget ?? undefined,
          snapshot: currentSnapshot,
        },
        {
          onStage: liveBuild.onStage,
          onDone: (built) => {
            if (!isCurrent()) return;
            selectBriefing(built);
            setAskError(null);
            void loadHistory();
          },
          onError: (error) => {
            if (isCurrent()) setBuildError(error);
          },
        },
        request.signal,
      );
    } catch (error) {
      if (isCurrent()) setBuildError((error as Error).message);
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setBuilding(false);
      }
    }
  }

  async function onAsk() {
    const q = question.trim();
    if (!currentUser || !briefing || !q || activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    setAsking(true);
    setAskError(null);
    liveAsk.reset();
    const isCurrent = () => {
      const state = useApp.getState();
      return (
        !request.signal.aborted &&
        state.currentUser === currentUser &&
        state.askCache.briefing?.briefing_id === briefing.briefing_id
      );
    };

    try {
      await askBriefingStream(
        currentUser,
        briefing.briefing_id,
        q,
        {
          onStage: liveAsk.onStage,
          onToken: liveAsk.onToken,
          onDone: (res) => {
            if (!isCurrent()) return;
            const turn: AskTurn = {
              question: q,
              mode: "briefing",
              answer: res.answer,
              citations: res.citations,
              handles: res.citation_handles ?? {},
              usage: res.token_usage,
              cost: res.cost ?? null,
              verbatim: res.verbatim_fetches.length > 0 ? res.verbatim_fetches : undefined,
              stages: res.stages,
            };
            setAskCache({ turns: [...turns, turn], question: "" });
          },
          onError: (error) => {
            if (isCurrent()) setAskError(error);
          },
        },
        request.signal,
        visitorClass,
      );
    } catch (error) {
      if (isCurrent()) setAskError((error as Error).message);
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setAsking(false);
      }
    }
  }

  const current = history?.find((entry) => entry.briefing_id === briefing?.briefing_id);
  const shelf = !briefing && !composing;

  return (
    <div className="briefing-room flex flex-col gap-6">
      <PageHeader title={t("ask.title")} description={shelf ? t("ask.description") : undefined} />
      {!shelf && (
        <Button className="self-start" size="sm" variant="ghost" onClick={showShelf}>
          <ArrowLeft size={14} aria-hidden /> {t("ask.shelf.back")}
        </Button>
      )}
      {briefing == null ? (
        <>
          {composing && (
            <section className="briefing-builder">
              <h2>{t("ask.build.title")}</h2>
              <div className="mt-4 flex flex-col gap-4">
                <TextField
                  autoFocus
                  label={t("ask.build.queryLabel")}
                  value={scopeQuery}
                  onChange={(e) => setAskCache({ scopeQuery: e.target.value })}
                  placeholder={t("ask.build.queryPlaceholder")}
                  hint={t("ask.build.queryHint")}
                />
                <div className="briefing-picker">
                  <button
                    type="button"
                    aria-expanded={choosingSources}
                    className="flex w-full items-center justify-between gap-3 py-2 text-left text-14"
                    onClick={() => setChoosingSources((open) => !open)}
                  >
                    <span>
                      {t("ask.build.sourcesLabel")}
                      {selected.size > 0 && ` · ${selected.size}`}
                    </span>
                    <ChevronDown
                      size={15}
                      aria-hidden
                      className={choosingSources ? "rotate-180" : ""}
                    />
                  </button>
                  {choosingSources && (
                    <>
                      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
                        <SearchField
                          id="ask-source-search"
                          name="source-query"
                          aria-label={t("ask.build.searchAria")}
                          placeholder={t("ask.build.searchPlaceholder")}
                          value={sourceQuery}
                          onChange={(value) => {
                            setSourceQuery(value);
                            setSourcePageState(firstPage());
                          }}
                        />
                        <Select
                          aria-label={t("ask.build.kindAria")}
                          value={sourceKind}
                          onChange={(value) => {
                            setSourceKind(value);
                            setSourcePageState(firstPage());
                          }}
                          options={[
                            { value: "all", label: t("ask.build.kind.all") },
                            { value: "meeting", label: t("ask.build.kind.meeting") },
                            {
                              value: "document_library",
                              label: t("ask.build.kind.documentLibrary"),
                            },
                            { value: "im", label: t("ask.build.kind.im") },
                            { value: "email", label: t("ask.build.kind.email") },
                          ]}
                        />
                      </div>
                      {selectedIds.length > 0 && (
                        <details className="mt-2 rounded-2 border border-line bg-surface px-3 py-2">
                          <summary className="cursor-pointer text-13 text-ink-2">
                            {t("ask.build.selectedSummary")} <Mono>{selectedIds.length}</Mono>
                          </summary>
                          <ol className="mt-2 border-t border-line pt-1">
                            {selectedIds.map((sourceId) => (
                              <li
                                key={sourceId}
                                className="flex items-baseline justify-between gap-3 py-1 text-12"
                              >
                                <span className="min-w-0 truncate text-ink-2">
                                  {titles[sourceId] ?? sourceId}
                                </span>
                                <button
                                  type="button"
                                  className="shrink-0 rounded-1 px-1.5 py-0.5 text-ink-3 hover:bg-hover hover:text-ink"
                                  onClick={() => toggleSource(sourceId)}
                                >
                                  {t("ask.build.remove")}
                                </button>
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}
                      {sourcesError ? (
                        <div className="mt-2">
                          <ErrorState
                            title={t("ask.build.sourcesError")}
                            error={sourcesError}
                            onRetry={loadSources}
                          />
                        </div>
                      ) : sources == null ? (
                        <SkeletonText lines={3} className="mt-2" />
                      ) : sources.length === 0 ? (
                        <p className="mt-2 text-13 text-ink-3">
                          {sourceQuery.trim() || sourceKind !== "all"
                            ? t("ask.build.noMatch")
                            : t("ask.build.noSources")}
                        </p>
                      ) : (
                        <>
                          <ol className="mt-2 border-t border-line">
                            {sources.map((s) => (
                              <li key={s.source_id} className="border-b border-line py-2">
                                <Checkbox
                                  checked={selected.has(s.source_id)}
                                  onCheckedChange={() => toggleSource(s.source_id)}
                                  label={s.title}
                                  hint={
                                    <Mono>
                                      {s.source_id} · {tOr(`enum.sourceKind.${s.kind}`, s.kind)} ·{" "}
                                      {t("sources.blockCount", { count: s.block_count })}
                                    </Mono>
                                  }
                                />
                              </li>
                            ))}
                          </ol>
                          <PaginationBar
                            pageIndex={sourcePageState.previous.length}
                            limit={SOURCE_PAGE_SIZE}
                            itemCount={sources.length}
                            total={sourcePage?.page.total ?? sources.length}
                            hasNext={sourcePage?.page.next_cursor != null}
                            loading={sourcesLoading}
                            noun={t("ask.build.sourceNoun")}
                            onPrevious={() => setSourcePageState((state) => previousPage(state))}
                            onNext={() => {
                              const cursor = sourcePage?.page.next_cursor;
                              if (cursor) {
                                setSourcePageState((state) => nextPage(state, cursor));
                              }
                            }}
                          />
                        </>
                      )}
                    </>
                  )}
                </div>
                <details className="briefing-options">
                  <summary>{t("ask.shelf.size")}</summary>
                  <NumberField
                    label={t("ask.build.budgetLabel")}
                    value={budget}
                    onChange={(value) => setAskCache({ budget: value })}
                    min={500}
                    max={20000}
                    step={500}
                  />
                </details>
                <p className="text-12 text-ink-3">
                  {t("ask.build.snapshotLabel")}
                  {missingCommit ? (
                    <span>{frozen.label}</span>
                  ) : currentSnapshot ? (
                    <>
                      <Mono>{currentSnapshot}</Mono>
                      {t("ask.build.snapshotReadOnly")}
                    </>
                  ) : (
                    t("ask.build.snapshotHead")
                  )}
                </p>
                {buildError && (
                  <ErrorState
                    title={t("ask.build.error")}
                    error={buildError}
                    onRetry={() => void onBuild()}
                  />
                )}
                {/* A build runs no model at all — retrieval, expansion, assembly — which is
                  exactly why watching it is worth something: when it takes nine seconds the
                  whole question is which of the three it spent them in. */}
                {building && (
                  <StageStrip
                    live={liveBuild.stages}
                    description={t("ask.stages.buildDescription")}
                  />
                )}
                <div className="flex flex-col gap-1.5">
                  <Button
                    variant="primary"
                    loading={building}
                    disabled={!canBuild}
                    onClick={() => void onBuild()}
                  >
                    {t("ask.build.action")}
                  </Button>
                  {/* A disabled control with no reason beside it reads as a broken one: the
                    hint states the one condition a pack needs, and disappears once it holds. */}
                  {!canBuild && (
                    <p className="text-12 text-ink-3">
                      {t(missingCommit ? "ask.build.missingCommit" : "ask.build.disabledHint")}
                    </p>
                  )}
                </div>
              </div>
            </section>
          )}

          {shelf && (
            <section>
              <div className="briefing-shelf-heading">
                <h2>{t("ask.history.title")}</h2>
                <Button variant="primary" onClick={() => setAskCache({ composing: true })}>
                  <Plus size={15} aria-hidden />
                  {t("ask.build.title")}
                </Button>
              </div>
              {history == null ? (
                <SkeletonText lines={3} className="mt-4 max-w-measure" />
              ) : historyError ? (
                <div className="mt-4">
                  <ErrorState
                    title={t("ask.history.error")}
                    error={historyError}
                    onRetry={loadHistory}
                  />
                </div>
              ) : history.length === 0 ? (
                <p className="mt-4 text-13 text-ink-3">{t("ask.history.empty")}</p>
              ) : (
                <ol className="briefing-shelf">
                  {history.map((b) => (
                    <li key={b.briefing_id} className="border-b border-line py-2">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <button
                          type="button"
                          onClick={() =>
                            pickBriefing({
                              briefing_id: b.briefing_id,
                              snapshot_ref: b.snapshot_ref,
                              // A history row carries no claims / source counts; show what it has.
                              claims_count: 0,
                              source_count: 0,
                              char_count: b.char_count,
                            })
                          }
                          className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 rounded-1 px-1 py-0.5 text-left transition-colors duration-120 hover:bg-hover"
                        >
                          <BookOpen size={17} aria-hidden className="shrink-0 text-accent" />
                          <span className="min-w-0 flex-1">
                            <strong className="block break-words font-serif text-18 font-medium">
                              {scopeTitle(b)}
                            </strong>
                            <span className="mt-1 block text-12 text-ink-2">
                              {b.created_at ? fmtTime(b.created_at) : t("ask.history.noTime")} ·{" "}
                              {t("ask.history.chars", { count: b.char_count })}
                            </span>
                          </span>
                          <ArrowUpRight size={14} aria-hidden />
                        </button>
                        <BriefingText userId={currentUser} briefingId={b.briefing_id} />
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          <section aria-labelledby="ask-briefing-heading" className="border-y border-line py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="ask-briefing-heading" className="break-words font-serif text-24 leading-snug">
                {current ? scopeTitle(current) : t("ask.current.title")}
              </h2>
            </div>
            <div className="mt-1 max-w-measure">
              <BriefingText
                key={briefing.briefing_id}
                userId={currentUser}
                briefingId={briefing.briefing_id}
                showStages={!briefing.stages?.length}
                summary={
                  <>
                    <DefinitionList
                      className="mt-2"
                      items={[
                        {
                          term: t("ask.shelf.record"),
                          definition: <Mono>{briefing.briefing_id}</Mono>,
                        },
                        {
                          term: t("ask.build.snapshotLabel"),
                          definition: <Mono>{briefing.snapshot_ref || t("ask.blank")}</Mono>,
                        },
                        ...(briefing.claims_count > 0 || briefing.source_count > 0
                          ? [
                              {
                                term: t("ask.shelf.claims"),
                                definition: <Mono>{fmtCount(briefing.claims_count)}</Mono>,
                              },
                              {
                                term: t("ask.current.anchoredSources"),
                                definition: <Mono>{fmtCount(briefing.source_count)}</Mono>,
                              },
                            ]
                          : []),
                        {
                          term: t("ask.current.chars"),
                          definition: <Mono>{fmtCount(briefing.char_count)}</Mono>,
                        },
                      ]}
                    />
                    <StageStrip
                      stages={briefing.stages}
                      description={t("ask.stages.buildDescription")}
                    />
                  </>
                }
              />
            </div>
          </section>

          <section aria-labelledby="ask-thread-heading" className="max-w-measure">
            <h2 id="ask-thread-heading" className="font-serif text-20 text-ink">
              {t("ask.thread.title")}
            </h2>
            {turns.length > 0 && (
              <div className="mt-4 flex flex-col divide-y divide-line border-y border-line">
                {turns.map((turn, i) => (
                  <article key={i} className="py-5">
                    <h3 className="whitespace-pre-wrap break-words text-14 font-medium text-ink">
                      {turn.question}
                    </h3>
                    <div className="prose mt-2 max-w-measure">
                      {turn.answer ? (
                        <CitedAnswer titles={titles} text={turn.answer} handles={turn.handles} />
                      ) : (
                        t("ask.blank")
                      )}
                    </div>
                    {turn.citations.length > 0 ? (
                      <CitationList
                        className="mt-3 max-w-measure"
                        citations={turn.citations.map((c) => ({
                          sourceId: c.source_id,
                          blockStart: c.block_start,
                          blockEnd: c.block_end,
                          title: titles[c.source_id],
                        }))}
                        onJump={jumpToCitation}
                      />
                    ) : (
                      <Callout tone="warn" className="mt-3 max-w-measure">
                        {t("ask.thread.noCitations")}
                      </Callout>
                    )}
                    <UsageLine usage={turn.usage} cost={turn.cost} className="mt-2" />
                    {(Boolean(turn.stages?.length) || Boolean(turn.verbatim?.length)) && (
                      <details className="group/run mt-2">
                        <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-1 px-1 text-13 text-ink-2 hover:bg-hover [&::-webkit-details-marker]:hidden">
                          <ChevronDown
                            size={14}
                            aria-hidden
                            className="transition-transform duration-120 group-open/run:rotate-180"
                          />
                          {t("ask.thread.runDetails")}
                        </summary>
                        <StageStrip
                          stages={turn.stages}
                          description={t("ask.stages.askDescription")}
                        />
                        {turn.verbatim && turn.verbatim.length > 0 && (
                          <>
                            <p className="mt-3 text-12 text-ink-2">
                              {t("ask.thread.verbatim", { count: turn.verbatim.length })}
                            </p>
                            <pre className="mt-1 max-h-64 overflow-auto rounded-2 border border-line bg-surface p-3 font-mono text-12 whitespace-pre-wrap text-ink-2">
                              {JSON.stringify(turn.verbatim, null, 2)}
                            </pre>
                          </>
                        )}
                      </details>
                    )}
                  </article>
                ))}
              </div>
            )}

            {asking && (
              <div className="mt-4 flex flex-col gap-3">
                <p role="status" className="text-13 font-medium text-ink-2">
                  {t("ask.thread.answering")}
                </p>
                {liveAsk.text && (
                  <p className="prose text-14 whitespace-pre-wrap break-words">{liveAsk.text}</p>
                )}
                <StageStrip live={liveAsk.stages} description={t("ask.stages.askDescription")} />
              </div>
            )}
            {askError && (
              <Callout tone="danger" className="mt-3">
                <strong>{t("ask.thread.error")}</strong>
                <p className="mt-1 break-words">{askError}</p>
              </Callout>
            )}
            <form
              className="mt-4 flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void onAsk();
              }}
            >
              <TextArea
                id="ask-question"
                autoFocus={turns.length === 0}
                name="question"
                rows={2}
                autoRows
                maxRows={6}
                value={question}
                onChange={(event) => setAskCache({ question: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }}
                placeholder={t("ask.thread.placeholder")}
                aria-label={t("ask.thread.aria")}
                aria-keyshortcuts="Enter"
                className="text-16 sm:text-14"
                readOnly={asking}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-12 text-ink-2">{t("ask.thread.keyboard")}</p>
                <Button
                  type="submit"
                  variant="primary"
                  loading={asking}
                  disabled={!question.trim()}
                >
                  {t(askError ? "common.retry" : "ask.thread.action")}
                </Button>
              </div>
            </form>
          </section>
        </>
      )}
    </div>
  );
}

/**
 * The briefing pack, read back on demand.
 *
 * A briefing is plain text and the answers above are grounded in exactly it, so being able to
 * open it is the difference between trusting the pack and inspecting it. Fetched on first
 * open only (a pack runs to tens of thousands of characters), kept for the session, and
 * rendered verbatim — no markdown, because what the model was handed is the literal string.
 */
function BriefingText({
  userId,
  briefingId,
  showStages = true,
  summary,
}: {
  userId: string;
  briefingId: string;
  /** The current briefing may already carry its build stages. */
  showStages?: boolean;
  summary?: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const [detail, setDetail] = useState<BriefingDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    getBriefing(userId, briefingId)
      .then(setDetail)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [userId, briefingId]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && detail == null && !loading) load();
  }

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        className="flex min-h-8 shrink-0 items-center gap-1.5 rounded-1 px-1 text-13 text-ink-2 transition-colors duration-120 hover:bg-hover hover:text-ink"
      >
        <ChevronDown size={14} aria-hidden className={open ? "rotate-180" : undefined} />
        {open ? t("ask.text.hide") : t("ask.text.show")}
      </button>
      <div id={panelId} hidden={!open} className="w-full">
        {open && (
          <>
            {summary}
            {loading ? (
              <SkeletonText lines={4} className="mt-2" />
            ) : error ? (
              <div className="mt-2">
                <ErrorState title={t("ask.text.error")} error={error} onRetry={load} />
              </div>
            ) : detail == null ? null : detail.text === "" ? (
              <p className="mt-2 text-12 text-ink-3">{t("ask.text.empty")}</p>
            ) : (
              <>
                <p className="mt-2 text-12 text-ink-3">
                  {t("ask.text.metrics", {
                    chars: detail.char_count,
                    lines: briefingTextLines(detail.text),
                  })}
                </p>
                {/* A pack stored before builds were measured carries no stages and shows none:
                    "not recorded" is not "took no time", so nothing is drawn as zeros. */}
                {showStages && (
                  <StageStrip
                    stages={detail.stages}
                    description={t("ask.stages.buildDescription")}
                  />
                )}
                <pre className="mt-1 max-h-96 overflow-auto rounded-2 border border-line bg-surface p-3 font-mono text-12 whitespace-pre-wrap text-ink-2">
                  {detail.text}
                </pre>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
