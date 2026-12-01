import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, MessageCircleQuestion, UserRound, X } from "lucide-react";
import {
  getConsultation,
  listConsultations,
  type Consultation,
  type ConsultationFilters,
  type ConsultationSummary,
} from "@/lib/api";
import { fmtTime } from "@/lib/format";
import { useApp } from "@/lib/store";
import { useT } from "@/lib/useT";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { ScrollRegion } from "@/ui/ScrollRegion";
import { Select } from "@/ui/Select";
import { SkeletonText } from "@/ui/Skeleton";
import { Tabs } from "@/ui/Tabs";
import { cn } from "@/ui/cn";
import { UsagePanel } from "./UsagePanel";
import { ConsultationRecord } from "./ConsultationRecord";
import { RecordLabels } from "./RecordLabels";
import { createQueryOwner, loadFirstPage, loadNextPage, type ListSink } from "./listLoading";

const PAGE = 25;
const ANY = "__any__";

export default function ConsultationsView() {
  const t = useT();
  const currentUser = useApp((s) => s.currentUser);
  const openConsultations = useApp((s) => s.openConsultations);
  const [tab, setTab] = useState("records");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <PageHeader
        className="shrink-0"
        title={t("consultations.title")}
        description={t("consultations.description")}
      />
      {currentUser ? (
        <Tabs
          aria-label={t("consultations.title")}
          value={tab}
          onChange={setTab}
          className="flex min-h-0 flex-1 flex-col"
          contentClassName="min-h-0 flex-1 pt-4 data-[state=active]:flex data-[state=active]:flex-col"
          tabs={[
            {
              value: "records",
              label: t("consultations.ledger"),
              panel: <Records key={currentUser} userId={currentUser} />,
            },
            {
              value: "usage",
              label: t("usage.title"),
              panel: (
                <ScrollRegion>
                  <UsagePanel
                    key={currentUser}
                    userId={currentUser}
                    onOpenTarget={(path) => {
                      openConsultations(path);
                      setTab("records");
                    }}
                  />
                </ScrollRegion>
              ),
            },
          ]}
        />
      ) : (
        <EmptyState
          icon={UserRound}
          title={t("consultations.noUser.title")}
          description={t("consultations.noUser.description")}
        />
      )}
    </div>
  );
}

function Records({ userId }: { userId: string }) {
  const t = useT();
  const filters = useApp((s) => s.consultationFilters);
  const setFilters = useApp((s) => s.setConsultationFilters);
  const select = useApp((s) => s.select);
  const selection = useApp((s) => s.selection);
  const selected = selection?.kind === "consultation" ? selection.id : null;
  const listRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const { lane, visitor_class: visitorClass, miss, target } = filters;
  const filtered = lane != null || visitorClass != null || miss != null || target != null;

  function backToRecords(id: string) {
    select(null);
    requestAnimationFrame(() => {
      const row = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-consultation-id="${CSS.escape(id)}"]`,
      );
      (row ?? filtersRef.current?.querySelector("button"))?.focus();
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div ref={filtersRef} className={cn("shrink-0", selected && "hidden lg:block")}>
        <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
          <Select
            wrapperClassName="min-w-0"
            label={t("consultations.filter.lane")}
            value={lane ?? ANY}
            onChange={(value) => setFilters({ ...filters, lane: value === ANY ? null : value })}
            options={[
              { value: ANY, label: t("consultations.filter.all") },
              { value: "fast", label: t("consultations.lane.fast") },
              { value: "deep", label: t("consultations.lane.deep") },
              { value: "briefing_ask", label: t("consultations.lane.briefing_ask") },
              { value: "direct", label: t("consultations.lane.direct") },
            ]}
          />
          <Select
            wrapperClassName="min-w-0"
            label={t("consultations.filter.visitorClass")}
            value={visitorClass ?? ANY}
            onChange={(value) =>
              setFilters({ ...filters, visitor_class: value === ANY ? null : value })
            }
            options={[
              { value: ANY, label: t("consultations.filter.all") },
              { value: "business", label: t("visitor.business") },
              { value: "audit", label: t("visitor.audit") },
            ]}
          />
          <Select
            wrapperClassName="min-w-0"
            label={t("consultations.filter.miss")}
            value={miss == null ? ANY : String(miss)}
            onChange={(value) => setFilters({ ...filters, miss: value === ANY ? null : value === "true" })}
            options={[
              { value: ANY, label: t("consultations.filter.all") },
              { value: "true", label: t("consultations.filter.missOnly") },
              { value: "false", label: t("consultations.filter.answeredOnly") },
            ]}
          />
          {filtered && (
            <Button variant="ghost" size="sm" onClick={() => setFilters({})}>
              {t("consultations.filter.clear")}
            </Button>
          )}
        </div>
        {target && (
          <div className="mt-2 flex min-w-0 items-center gap-2 text-12 text-ink-3">
            <span>{t("consultations.filter.target")}</span>
            <Mono className="min-w-0 break-all text-ink-2">{target}</Mono>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("consultations.filter.targetClear")}
              onClick={() => setFilters({ ...filters, target: null })}
            >
              <X size={14} aria-hidden />
            </Button>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:divide-x lg:divide-line">
        <ScrollRegion
          ref={listRef}
          as="nav"
          aria-label={t("consultations.ledger")}
          className={cn(
            "min-w-0 lg:w-2/5 lg:shrink-0 lg:pr-4",
            selected && "hidden lg:flex",
          )}
        >
          <RecordList
            key={JSON.stringify([lane, visitorClass, miss, target])}
            userId={userId}
            filters={filters}
            filtered={filtered}
            selected={selected}
          />
        </ScrollRegion>
        <ScrollRegion
          as="section"
          aria-label={t("consultations.detail.title")}
          className={cn("min-w-0 lg:flex-1 lg:pl-5", !selected && "hidden lg:flex")}
        >
          {selected ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="mb-3 lg:hidden"
                onClick={() => backToRecords(selected)}
              >
                <ArrowLeft size={14} aria-hidden />
                {t("consultations.back")}
              </Button>
              <ConsultationDetail
                key={selected}
                userId={userId}
                consultationId={selected}
              />
            </>
          ) : (
            <EmptyState
              icon={MessageCircleQuestion}
              title={t("consultations.detail.select")}
            />
          )}
        </ScrollRegion>
      </div>
    </div>
  );
}

function RecordList({
  userId,
  filters,
  filtered,
  selected,
}: {
  userId: string;
  filters: ConsultationFilters;
  filtered: boolean;
  selected: string | null;
}) {
  const t = useT();
  const select = useApp((s) => s.select);
  const owner = useRef(createQueryOwner()).current;
  const [attempt, retry] = useState(0);
  const [items, setItems] = useState<ConsultationSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const replace = useCallback<ListSink["replace"]>((next, count, nextCursor) => {
    setItems(next);
    setTotal(count);
    setCursor(nextCursor);
  }, []);
  const append = useCallback<ListSink["append"]>((next, nextCursor) => {
    setItems((prior) => [...prior, ...next]);
    setCursor(nextCursor);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void loadFirstPage(
      owner,
      (params) => listConsultations(userId, params, controller.signal),
      { ...filters, limit: PAGE },
      { setLoading, setError, replace, append },
    );
    return () => {
      owner.claim();
      controller.abort();
    };
  }, [userId, filters, owner, attempt, replace, append]);

  async function loadMore() {
    const signal = request.current?.signal;
    if (!cursor || loadingMore || !signal) return;
    setLoadingMore(true);
    setMoreError(null);
    await loadNextPage(
      owner,
      (params) => listConsultations(userId, params, signal),
      { ...filters, cursor, limit: PAGE },
      { setLoading, setError: setMoreError, replace, append },
    );
    if (!signal.aborted) setLoadingMore(false);
  }

  if (error) {
    return (
      <ErrorState
        title={t("consultations.error.title")}
        error={error}
        onRetry={() => retry((n) => n + 1)}
      />
    );
  }
  if (loading) {
    return <div aria-label={t("consultations.loading")} aria-busy="true"><SkeletonText lines={8} /></div>;
  }

  return (
    <>
      <p role="status" className="mb-1 text-12 text-ink-3">
        {t("consultations.total", { count: total })}
      </p>
      {items.length === 0 ? (
        <EmptyState
          icon={MessageCircleQuestion}
          title={t(filtered ? "consultations.emptyFiltered.title" : "consultations.empty.title")}
          description={t(filtered ? "consultations.emptyFiltered.description" : "consultations.empty.description")}
        />
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.consultation_id}>
              <button
                type="button"
                data-consultation-id={item.consultation_id}
                aria-current={item.consultation_id === selected ? "true" : undefined}
                onClick={() => select({ kind: "consultation", id: item.consultation_id })}
                className={cn(
                  "flex w-full min-w-0 flex-col gap-1 border-b border-line px-2 py-3 text-left",
                  "transition-colors duration-120 ease-out",
                  item.consultation_id === selected ? "bg-accent-soft" : "hover:bg-hover",
                )}
              >
                <span className="min-w-0 text-14 leading-relaxed break-words text-ink">
                  {item.question}
                </span>
                <RecordLabels record={item} />
                <span className="flex flex-wrap gap-x-2 text-12 text-ink-3">
                  <time dateTime={item.created_at}>{fmtTime(item.created_at)}</time>
                  <span>{t("consultations.counts", { handed: item.evidence_count, cited: item.citation_count })}</span>
                  {!!item.citations_direct && <span>{t("consultations.directCount", { count: item.citations_direct })}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {moreError ? (
        <ErrorState
          className="mt-3"
          title={t("consultations.error.more")}
          error={moreError}
          onRetry={() => void loadMore()}
        />
      ) : cursor && (
        <div className="py-3">
          <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void loadMore()}>
            {t(loadingMore ? "consultations.loading" : "consultations.loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}

function ConsultationDetail({ userId, consultationId }: { userId: string; consultationId: string }) {
  const t = useT();
  const [record, setRecord] = useState<Consultation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getConsultation(userId, consultationId, signal)
      .then((next) => { if (!signal.aborted) setRecord(next); })
      .catch((caught: unknown) => {
        if (!signal.aborted) setError(caught instanceof Error ? caught.message : String(caught));
      });
    return () => controller.abort();
  }, [userId, consultationId, attempt]);

  if (error) {
    return (
      <ErrorState
        title={t("consultations.detail.error")}
        error={error}
        onRetry={() => {
          setError(null);
          retry((n) => n + 1);
        }}
      />
    );
  }
  if (!record) {
    return <div aria-label={t("consultations.detail.loading")} aria-busy="true"><SkeletonText lines={6} /></div>;
  }

  return <ConsultationRecord record={record} userId={userId} />;
}
