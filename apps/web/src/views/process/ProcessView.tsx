import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PackageOpen, UserRound } from "lucide-react";
import {
  ApiError,
  compile,
  getJobsSummary,
  listJobs,
  resumeJobs,
  type CompileResult,
  type JobSummary,
} from "@/lib/api";
import { fmtClock, fmtDayClock, fmtTime } from "@/lib/format";
import {
  countWaitingForSteward,
  detailLines,
  isWaitingDetail,
  type JobsSummary,
} from "@/lib/jobDetail";
import { locateStep, type LocateWalk } from "@/lib/jobLocate";
import {
  firstPage,
  nextPage,
  previousPage,
  type CursorPageState,
  type Page,
} from "@/lib/pagination";
import { useApp } from "@/lib/store";
import { useT, type TFunction } from "@/lib/useT";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { DefinitionList } from "@/ui/DefinitionList";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { UsageLine } from "@/views/_shared/UsageLine";
import { SkeletonText } from "@/ui/Skeleton";
import { PageHeader } from "@/components/PageHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { useSourceTitles } from "../_shared/useSourceTitles";
import { cn } from "@/ui/cn";

/** The statuses still in the pipeline (what keeps the poll going). */
const ACTIVE_STATUSES = new Set(["queued", "running", "claimed"]);
const PAGE_SIZE = 25;

function needsAttention(job: JobSummary): boolean {
  return job.status === "paused" || job.status === "failed" || (job.status === "done" && job.ok === false);
}
// Keep the read-only labels aligned with the worker table in job_lanes.py.
const DERIVED_JOB_KINDS = new Set(["index", "episodes", "recall_projection", "recall_rebuild"]);

type ResumeFeedback = { target: string } & ({ count: number } | { error: string });

/**
 * How far a deep link will page forward looking for its job before saying it cannot find it.
 * A bound rather than a full crawl: a queue runs to five figures, and a link into one is
 * always into recent work — walking two hundred pages to prove a negative is not a search,
 * it is a denial of service against one's own API. There is no `GET /jobs/{id}` route to ask
 * directly (see the report's API gaps), which is the only reason this pages at all.
 */
const LOCATE_PAGE_LIMIT = 8;

/**
 * Status as words + an ink step, `failed` in danger text; no coloured lamps. An unknown
 * status renders as its raw machine name rather than as a blank.
 */
function statusText(
  t: TFunction,
  job: JobSummary,
): { label: string; className: string } {
  switch (job.status) {
    case "done":
      if (job.ok === false) return { label: t("process.status.failed"), className: "text-danger" };
      // A successful compile with no canonical change has no edition to open.
      return {
        label: t(job.kind === "compile" && job.snapshot_ref ? "process.status.compiled" : "process.status.completed"),
        className: "text-ink",
      };
    case "compiled":
      return { label: t("process.status.compiled"), className: "text-ink" };
    case "succeeded":
      return { label: t("process.status.completed"), className: "text-ink" };
    case "failed":
      return { label: t("process.status.failed"), className: "text-danger" };
    case "running":
    case "claimed":
      return { label: t("process.status.running"), className: "text-ink-2" };
    case "queued":
      if (isWaitingDetail(job.detail)) {
        return { label: t("process.row.waiting"), className: "text-ink-2" };
      }
      return {
        label: t(job.waiting_for === "steward" ? "process.row.steward" : "process.status.queued"),
        className: "text-ink-2",
      };
    case "paused":
      return { label: t("process.status.paused"), className: "text-ink-2" };
    default:
      return { label: job.status, className: "text-ink-2" };
  }
}

export default function ProcessView() {
  const currentUser = useApp((s) => s.currentUser);
  const t = useT();
  return currentUser ? (
    <ProcessLedger key={currentUser} userId={currentUser} />
  ) : (
    <EmptyState
      icon={UserRound}
      title={t("process.noUser.title")}
      description={t("process.noUser.description")}
    />
  );
}

function ProcessLedger({ userId }: { userId: string }) {
  const readOnly = useApp((s) => s.currentSnapshot != null || s.currentKbSnapshot != null);
  const selection = useApp((s) => s.selection);
  const select = useApp((s) => s.select);
  const setView = useApp((s) => s.setView);
  const jump = useApp((s) => s.jump);
  // A Steward step that committed moves this ledger without a reload (story 2.5f).
  const libraryRevision = useApp((s) => s.libraryRevision);
  const t = useT();

  const [jobPage, setJobPage] = useState<Page<JobSummary> | null>(null);
  /**
   * The whole queue in counts, beside the one page of it this ledger reads. Null until the
   * first answer, and null forever on an engine that has no such route.
   */
  const [summary, setSummary] = useState<JobsSummary | null>(null);
  /** An engine without the route is asked once, not every three seconds. */
  const summaryAbsent = useRef(false);
  /** The cursor `jobPage` was loaded with — the walk below must know which page it is reading. */
  const [jobPageCursor, setJobPageCursor] = useState<string | null>(null);
  const [pageState, setPageState] = useState<CursorPageState>(firstPage);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [compiling, setCompiling] = useState(false);
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  /** Which resume is in flight: `all`, or the job id of a single row. */
  const [resuming, setResuming] = useState<string | null>(null);
  const [resumeFeedback, setResumeFeedback] = useState<ResumeFeedback | null>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const bulkResume = useRef<HTMLButtonElement>(null);
  const ledgerHeading = useRef<HTMLHeadingElement>(null);

  const jobs = jobPage?.items ?? null;
  const visibleJobs = useMemo(() => jobs && [
    ...jobs.filter(needsAttention),
    ...jobs.filter((job) => !needsAttention(job)),
  ], [jobs]);
  const attentionCount = jobs?.filter(needsAttention).length ?? 0;
  const selectedJobId = selection?.kind === "job" ? selection.id : null;
  /**
   * Jobs the worker will not touch. Under an agent executor a compile job is the Steward's
   * to open, so the queue holding still ones is not a stall — it is work addressed to a
   * person's coding agent, and the ledger has to say so or it reads as a broken worker
   * (docs/design/coding-agent-mode.md story 2.24).
   */
  const waitingForSteward = useMemo(() => countWaitingForSteward(jobs), [jobs]);

  /**
   * L4 — a deep link into the ledger lands on whichever page the job is on.
   *
   * `#/process/job/<id>` used to do nothing at all when the job was not in the 25 rows
   * already loaded: the row it wanted to expand was not in the DOM. The page now walks
   * forward from the first page until it finds it, and says so plainly when it does not.
   */
  const [locating, setLocating] = useState(false);
  const [locateFailed, setLocateFailed] = useState<string | null>(null);
  const locateRef = useRef<LocateWalk | null>(null);

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  // The job ledger: loaded once; polled every 3s while a running/queued (or claimed) job is
  // present, and cleaned up on unmount.
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    let loaded = false;
    const tick = async () => {
      try {
        // The summary never fails the ledger: a queue the engine cannot summarize is still
        // a queue whose rows this page can read.
        const [page, counts] = await Promise.all([
          listJobs(userId, { limit: PAGE_SIZE, cursor: pageState.cursor }),
          summaryAbsent.current
            ? Promise.resolve(null)
            : getJobsSummary(userId).catch((e: unknown) => {
                if (e instanceof ApiError && e.status === 404) summaryAbsent.current = true;
                return null;
              }),
        ]);
        if (!live) return;
        const rows = page.items;
        loaded = true;
        setJobPage(page);
        setJobPageCursor(pageState.cursor);
        // A transient summary failure keeps the last counts rather than blanking the line
        // mid-poll; only a route that is not there clears it.
        if (counts) setSummary(counts);
        else if (summaryAbsent.current) setSummary(null);
        setLoadError(null);
        // A job parked on another page is still outstanding work, so the counts keep the
        // poll alive even when nothing on THIS page is moving.
        const outstanding =
          (counts?.queued ?? 0) + (counts?.waiting.count ?? 0) + (counts?.claimed ?? 0) > 0;
        if (outstanding || rows.some((j) => ACTIVE_STATUSES.has(j.status))) {
          timer = window.setTimeout(tick, 3000);
        }
      } catch (e) {
        if (!live) return;
        // A first-round failure becomes an ErrorState; a failure mid-poll keeps the old list
        // and retries shortly.
        if (!loaded) setLoadError((e as Error).message);
        timer = window.setTimeout(tick, 3000);
      }
    };
    void tick();
    return () => {
      live = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [userId, pageState.cursor, reloadKey, libraryRevision]);

  useEffect(() => {
    if (!selectedJobId) {
      locateRef.current = null;
      setLocating(false);
      setLocateFailed(null);
      return;
    }
    if (!jobPage || jobPageCursor !== pageState.cursor) return;
    const step = locateStep(
      locateRef.current,
      selectedJobId,
      {
        ids: jobPage.items.map((j) => j.job_id),
        loadedCursor: jobPageCursor,
        nextCursor: jobPage.page.next_cursor,
      },
      LOCATE_PAGE_LIMIT,
    );
    switch (step.kind) {
      case "settled":
        return;
      case "found": {
        const row = selectedRow.current;
        if (row && document.activeElement !== row && (
          locateRef.current?.id !== selectedJobId || locateRef.current.pagesWalked >= 0
        )) {
          row.focus({ preventScroll: true });
          row.scrollIntoView({ block: "start" });
        }
        locateRef.current = step.walk;
        setLocating(false);
        setLocateFailed(null);
        return;
      }
      case "restart":
        // Start from the top — the job may be on a page BEHIND the one being read.
        locateRef.current = step.walk;
        setLocateFailed(null);
        setLocating(true);
        setPageState(firstPage());
        return;
      case "give-up":
        locateRef.current = step.walk;
        setLocating(false);
        setLocateFailed(selectedJobId);
        return;
      case "advance":
        locateRef.current = step.walk;
        setLocateFailed(null);
        setLocating(true);
        setPageState((state) => nextPage(state, step.cursor));
        return;
    }
  }, [jobPage, jobPageCursor, pageState.cursor, selectedJobId]);

  function canMutate() {
    const state = useApp.getState();
    return state.currentUser === userId && state.lens === "owner" &&
      state.currentSnapshot == null && state.currentKbSnapshot == null;
  }

  async function onCompile() {
    if (!canMutate() || compiling) return;
    setCompiling(true);
    setCompileResult(null);
    setCompileError(null);
    try {
      const result = await compile(userId);
      if (canMutate()) {
        setCompileResult(result);
        reload();
      }
    } catch (e) {
      if (canMutate()) setCompileError((e as Error).message);
    } finally {
      setCompiling(false);
    }
  }

  /**
   * Put paused work back on the queue. No confirmation: a resume is reversible — a job that
   * finds its dependency still away parks itself again — and a dialog in front of a
   * reversible act only teaches people to dismiss dialogs.
   */
  async function onResume(body: { job_id?: string; all?: boolean }, target: string) {
    if (!canMutate() || resuming) return;
    if (body.job_id && body.job_id !== selectedJobId) {
      // Opening here leaves focus on the mutation trigger until its result is known.
      locateRef.current = { id: body.job_id, pagesWalked: -1 };
      select({ kind: "job", id: body.job_id });
    }
    setResuming(target);
    setResumeFeedback(null);
    try {
      const { resumed } = await resumeJobs(userId, body);
      if (!canMutate()) return;
      setResumeFeedback({ target, count: resumed });
      if (resumed > 0 && (document.activeElement === document.body || document.activeElement === bulkResume.current)) {
        const focusTarget = body.all ? ledgerHeading.current : selectedRow.current;
        focusTarget?.focus({ preventScroll: true });
      }
      reload();
    } catch (e) {
      if (canMutate()) setResumeFeedback({ target, error: (e as Error).message });
    } finally {
      setResuming(null);
    }
  }

  function feedbackFor(target: string) {
    if (readOnly || resumeFeedback?.target !== target) return null;
    if ("error" in resumeFeedback) {
      return (
        <Callout tone="danger" onDismiss={() => setResumeFeedback(null)}>
          <p className="font-medium">{t("process.paused.resumeFailed")}</p>
          <Mono className="break-all">{resumeFeedback.error}</Mono>
        </Callout>
      );
    }
    return (
      <p className="text-13 text-ink-2" role="status">
        {resumeFeedback.count > 0
          ? t("process.paused.resumed", { count: resumeFeedback.count })
          : t("process.paused.alreadyResumed")}
      </p>
    );
  }

  const patchSel = selection?.kind === "patch" ? selection : null;

  return (
    <div className="flex max-w-measure flex-col gap-6">
      <PageHeader
        title={t("nav.view.process")}
        description={t("process.description")}
        actions={
          <Button
            variant="default"
            loading={compiling}
            disabled={readOnly || compiling}
            title={
              readOnly ? t("process.compile.readOnlyHint") : t("process.compile.hint")
            }
            onClick={() => void onCompile()}
          >
            {t("process.compile.action")}
          </Button>
        }
      />

      {readOnly && (
        <Callout tone="info" title={t("nav.snapshotBanner")}>
          {t("process.readOnly.body")}
        </Callout>
      )}

      {/* patch deep-link: patches belong to History, so this only offers the jump — no error. */}
      {patchSel && (
        <Callout tone="info">
          <span className="flex flex-wrap items-center gap-2">
            <span>
              {t("process.patch.prefix")} <Mono>{patchSel.id}</Mono>{" "}
              {t("process.patch.suffix")}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => jump({ kind: "patch", id: patchSel.id }, "history")}
            >
              {t("process.patch.goHistory")}
            </Button>
          </span>
        </Callout>
      )}

      {compileResult && (
        <Callout
          tone="notice"
          title={t("process.enqueued.title")}
          onDismiss={() => setCompileResult(null)}
        >
          {compileResult.enqueued.length > 0 ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {compileResult.enqueued.map((id) => (
                <Button key={id} size="sm" variant="ghost" onClick={() => select({ kind: "job", id })}
                  className="h-auto min-h-8 max-w-full whitespace-normal px-1 text-left text-accent">
                  <Mono className="break-all">{id}</Mono>
                </Button>
              ))}
            </span>
          ) : (
            t("process.enqueued.none")
          )}
        </Callout>
      )}
      {compileError && (
        <Callout
          tone="danger"
          title={t("process.compile.failed")}
          onDismiss={() => setCompileError(null)}
        >
          <Mono className="break-all">{compileError}</Mono>
        </Callout>
      )}

      {waitingForSteward > 0 && (
        <Callout tone="info">
          {t("process.steward.waiting", { count: waitingForSteward })}
        </Callout>
      )}

      {/* Parked jobs, as a line of prose rather than an alarm: nothing here failed, the
          queue is holding work whose dependency was away. No waiting job, no line — "0
          waiting" is a state nobody is in. */}
      {summary && summary.waiting.count > 0 && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-13 text-ink-2">
          <span>{t("process.waiting.line", { count: summary.waiting.count })}</span>
          {summary.waiting.reasons.map((reason) => (
            <span key={reason.reason} className="text-ink-3">
              <span aria-hidden>· </span>
              {reason.next_retry_at
                ? t("process.waiting.reasonNext", {
                    reason: reason.reason,
                    count: reason.count,
                    time: fmtClock(reason.next_retry_at),
                  })
                : t("process.waiting.reason", {
                    reason: reason.reason,
                    count: reason.count,
                  })}
            </span>
          ))}
        </p>
      )}

      {/* Under it, the work that stopped trying. Same line, one act on the end: nothing was
          judged wrong here, so there is no error ink and no confirmation in front of it. */}
      {summary && summary.paused.count > 0 && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-13 text-ink-2">
          <span>{t("process.paused.line", { count: summary.paused.count })}</span>
          {summary.paused.reasons.map((reason) => (
            <span key={reason.reason} className="text-ink-3">
              <span aria-hidden>· </span>
              {reason.since
                ? t("process.paused.reasonSince", {
                    reason: reason.reason,
                    count: reason.count,
                    time: fmtDayClock(reason.since),
                  })
                : t("process.paused.reason", {
                    reason: reason.reason,
                    count: reason.count,
                  })}
            </span>
          ))}
          <Button
            ref={bulkResume}
            size="sm"
            variant="ghost"
            loading={resuming === "all"}
            disabled={readOnly || resuming != null}
            title={readOnly ? t("process.compile.readOnlyHint") : undefined}
            onClick={() => void onResume({ all: true }, "all")}
          >
            {t("process.paused.resumeAll")}
          </Button>
        </p>
      )}
      {feedbackFor("all")}

      {locating && (
        <Callout tone="info">
          {t("process.locate.searching", { job: selectedJobId ?? "" })}
        </Callout>
      )}
      {locateFailed && (
        <Callout tone="warn" onDismiss={() => setLocateFailed(null)}>
          {t("process.locate.notFound", {
            job: locateFailed,
            count: (LOCATE_PAGE_LIMIT + 1) * PAGE_SIZE,
          })}
        </Callout>
      )}

      {loadError ? (
        <ErrorState title={t("process.loadFailed")} error={loadError} onRetry={reload} />
      ) : jobs == null || visibleJobs == null ? (
        <SkeletonText lines={8} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={PackageOpen}
          title={t("process.empty.title")}
          description={t("process.empty.description")}
          action={
            <Button size="sm" onClick={() => setView("ingest")}>
              {t("process.empty.action")}
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          <h2 ref={ledgerHeading} tabIndex={-1} className="font-serif text-20 text-ink focus-visible:shadow-none">
            {t("process.ledger")}
          </h2>
          {attentionCount > 0 && (
            <p className="text-13 text-ink-2" role="status">
              {t("process.attentionOnPage", { count: attentionCount })}
            </p>
          )}
          <ul className="flex flex-col border-y border-line">
            {visibleJobs.map((j) => {
              const expanded = j.job_id === selectedJobId;
              const st = statusText(t, j);
              const derived = DERIVED_JOB_KINDS.has(j.kind);
              return (
                <li key={j.job_id} className="border-b border-line last:border-b-0">
                  {/* The row expands; the resume act sits BESIDE it rather than inside it —
                      a button nested in a button is not a row with two acts, it is invalid
                      markup with one unreachable one. */}
                  <div
                    className={cn(
                      "relative flex items-start gap-2 pr-3",
                      "transition-colors duration-120 ease-out",
                      expanded ? "bg-accent-soft" : "hover:bg-hover",
                    )}
                  >
                    {expanded && (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-accent" />
                    )}
                    <button
                      ref={expanded ? selectedRow : undefined}
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        select(expanded ? null : { kind: "job", id: j.job_id })
                      }
                      className="flex min-w-0 flex-1 flex-col gap-1.5 px-3 py-2.5 text-left"
                    >
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className={cn("text-14 font-semibold", st.className)}>{st.label}</span>
                        <Badge>{j.kind}</Badge>
                        <span className="text-12 text-ink-3">
                          {t(derived ? "process.lane.derived" : "process.lane.canonical")}
                        </span>
                      </span>
                      <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-12 text-ink-3">
                        <Mono className="min-w-0 break-all">{j.job_id}</Mono>
                        <span>
                          {t("process.row.created")} <Mono>{fmtTime(j.created_at)}</Mono>
                        </span>
                        {j.completed_at && (
                          <span>
                            {t("process.row.completed")} <Mono>{fmtTime(j.completed_at)}</Mono>
                          </span>
                        )}
                      </span>
                    </button>
                    {j.status === "paused" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="my-2 h-10"
                        loading={resuming === j.job_id}
                        disabled={readOnly || resuming != null}
                        title={readOnly ? t("process.compile.readOnlyHint") : undefined}
                        onClick={() => void onResume({ job_id: j.job_id }, j.job_id)}
                      >
                        {t("process.paused.resume")}
                      </Button>
                    )}
                  </div>
                  {expanded && (
                    <>
                      {!readOnly && resumeFeedback?.target === j.job_id && (
                        <div className="border-t border-line bg-surface px-3 py-3">
                          {feedbackFor(j.job_id)}
                        </div>
                      )}
                      <JobDetail job={j} userId={userId} />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <PaginationBar
            pageIndex={pageState.previous.length}
            limit={PAGE_SIZE}
            itemCount={jobs.length}
            total={jobPage?.page.total ?? jobs.length}
            hasNext={jobPage?.page.next_cursor != null}
            noun={t("process.jobNoun")}
            onPrevious={() => {
              select(null);
              setPageState((state) => previousPage(state));
              ledgerHeading.current?.scrollIntoView({ block: "start" });
            }}
            onNext={() => {
              const cursor = jobPage?.page.next_cursor;
              if (!cursor) return;
              select(null);
              setPageState((state) => nextPage(state, cursor));
              ledgerHeading.current?.scrollIntoView({ block: "start" });
            }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The selected job, expanded: its sources, `detail` and where it landed.
 *
 * Two things a bare ledger row could not say. A job's sources are named — the titles are
 * fetched on demand through the shared cache, and a row that opens the galley is the shortest
 * path from "this compile failed" to "on what material". And a gate rejection is shown as the
 * findings it is: the gate joins its reasons with `; `, and one paragraph of five refusals is
 * a paragraph nobody counts.
 */
function JobDetail({ job, userId }: { job: JobSummary; userId: string }) {
  const t = useT();
  const jump = useApp((s) => s.jump);
  const focusSource = useApp((s) => s.focusSource);
  const edition = job.kind === "compile" && job.ok === true ? job.snapshot_ref : null;
  const { titles } = useSourceTitles(userId, job.source_ids);
  const reasons = useMemo(() => detailLines(job.detail), [job.detail]);
  const hasUsage = Object.keys(job.token_usage ?? {}).length > 0 || job.cost != null;
  return (
    <div className="border-t border-line bg-surface px-3 py-3">
      <DefinitionList
        termClassName="sm:w-32"
        items={[
          ...(reasons.length === 0 ? [] : [{
            term: t(job.status === "paused" || isWaitingDetail(job.detail) ? "process.job.retry" : "process.job.detail"),
            definition:
              reasons.length === 1 ? (
                <span className="break-words text-13">{reasons[0]}</span>
              ) : (
                <ol className="flex flex-col gap-1">
                  {reasons.map((reason, i) => (
                    <li key={i} className="flex gap-2 text-13">
                      <Mono className="shrink-0 text-12 text-ink-3">{i + 1}</Mono>
                      <span className="min-w-0 break-words">{reason}</span>
                    </li>
                  ))}
                </ol>
              ),
          }]),
          {
            term: t("process.job.sources"),
            definition:
              job.source_ids.length > 0 ? (
                <span className="flex flex-col gap-1">
                  {job.source_ids.map((id) => (
                    <button
                      key={id}
                      type="button"
                      title={t("process.job.openSource")}
                      onClick={() => focusSource(id)}
                      className="flex min-w-0 flex-col items-start gap-0.5 rounded-1 px-1 py-0.5 text-left transition-colors duration-120 hover:bg-hover"
                    >
                      <span className="min-w-0 break-words text-13 text-accent">
                        {titles[id] ?? t("process.job.sourceUntitled")}
                      </span>
                      <Mono className="break-all text-12 text-ink-3">{id}</Mono>
                    </button>
                  ))}
                </span>
              ) : (
                "—"
              ),
          },
          ...(job.snapshot_ref ? [{
            term: t("process.job.ref"),
            definition: edition ? (
              <button
                type="button"
                onClick={() => jump({ kind: "patch", id: edition }, "history")}
                className="flex flex-wrap gap-x-2 text-left text-accent underline-offset-2 hover:underline"
              >
                {t("process.job.openEdition")} <Mono className="break-all">{edition}</Mono>
              </button>
            ) : <Mono className="break-all">{job.snapshot_ref}</Mono>,
          }] : []),
        ]}
      />
      {(job.executor || hasUsage) && (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="cursor-pointer text-13 text-ink-3">{t("process.job.technical")}</summary>
          <DefinitionList
            className="mt-2"
            termClassName="sm:w-32"
            items={[
              ...(job.executor ? [{
                term: t("process.job.executor"),
                definition: <Mono className="break-all">{job.executor}</Mono>,
              }] : []),
              ...(hasUsage ? [{
                term: t("process.job.usage"),
                definition: <UsageLine usage={job.token_usage} cost={job.cost} className="mt-0" />,
              }] : []),
            ]}
          />
        </details>
      )}
    </div>
  );
}
