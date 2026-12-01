import { useEffect, useState } from "react";
import { getAccessTop, getConsultationSpend, type AccessTop, type Spend } from "@/lib/api";
import { fmtCount, fmtDay, fmtMoney } from "@/lib/format";
import { useT } from "@/lib/useT";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { SkeletonText } from "@/ui/Skeleton";
import { spendNote, unmeasuredCount } from "./spendNote";

const WINDOWS = [7, 30, 90] as const;
const ROWS = 6;

export function UsagePanel({
  userId,
  onOpenTarget,
}: {
  userId: string;
  onOpenTarget: (path: string) => void;
}) {
  const t = useT();
  const [days, setDays] = useState(30);

  return (
    <section className="flex max-w-5xl flex-col gap-5">
      <SegmentedControl
        className="self-start"
        size="sm"
        aria-label={t("usage.daysAria")}
        value={String(days)}
        onChange={(value) => setDays(Number(value))}
        options={WINDOWS.map((window) => ({
          value: String(window),
          label: t(`usage.days${window}`),
        }))}
      />
      <UsageWindow key={days} userId={userId} days={days} onOpenTarget={onOpenTarget} />
    </section>
  );
}

function UsageWindow({
  userId,
  days,
  onOpenTarget,
}: {
  userId: string;
  days: number;
  onOpenTarget: (path: string) => void;
}) {
  const t = useT();
  const top = useWindowReport(loadTop, userId, days);
  const spend = useWindowReport(getConsultationSpend, userId, days);
  return (
    <>
      <section>
        <h2 className="mb-1 text-14 font-semibold text-ink">{t("usage.spendTitle")}</h2>
        {spend.data ? <SpendSummary spend={spend.data} />
          : spend.error ? (
            <ErrorState title={t("usage.spendError")} error={spend.error} onRetry={spend.retry} />
          ) : <SkeletonText lines={1} />}
      </section>
      {top.data ? (
        <UsageRanking top={top.data} onOpenTarget={onOpenTarget} />
      ) : top.error ? (
        <ErrorState title={t("usage.error")} error={top.error} onRetry={top.retry} />
      ) : <SkeletonText lines={4} />}
    </>
  );
}

function loadTop(userId: string, days: number, signal: AbortSignal) {
  return getAccessTop(userId, { days, limit: ROWS }, signal);
}

function useWindowReport<T>(
  load: (userId: string, days: number, signal: AbortSignal) => Promise<T>,
  userId: string,
  days: number,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(userId, days, signal)
      .then((report) => { if (!signal.aborted) setData(report); })
      .catch((caught: unknown) => {
        if (!signal.aborted) setError(caught instanceof Error ? caught.message : String(caught));
      });
    return () => controller.abort();
  }, [load, userId, days, attempt]);

  function retry() {
    setError(null);
    setAttempt((n) => n + 1);
  }

  return { data, error, retry };
}

function SpendSummary({ spend }: { spend: Spend }) {
  const t = useT();
  const note = spendNote(spend);
  const total = spend.token_usage.total_tokens;
  return (
    <p className="max-w-measure text-13 leading-relaxed text-ink-2">
      {t("usage.spend", { count: spend.consultations })}
      {spend.consultations > 0 && (
        <>
          {" · "}
          {spend.with_usage > 0 && total != null ? (
            <Mono>
              {t("usage.tokens", { count: fmtCount(total) })}
              {spend.cost ? ` · ${fmtMoney(spend.cost)}` : ""}
            </Mono>
          ) : t("usage.noTokens")}
          {note === "incomplete" && spend.with_usage > 0 && (
            <> {t("usage.spendIncomplete", { missing: unmeasuredCount(spend) })}</>
          )}
          {note === "unpriced" && <> {t("usage.spendUnpriced")}</>}
        </>
      )}
    </p>
  );
}

function UsageRanking({
  top,
  onOpenTarget,
}: {
  top: AccessTop;
  onOpenTarget: (path: string) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <p className="text-12 text-ink-3">
        {t("usage.window", {
          since: fmtDay(top.since),
          until: fmtDay(top.until),
          halfLife: top.half_life_days,
        })}
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="min-w-0">
          <h2 className="text-14 font-semibold text-ink">{t("usage.hotDocuments")}</h2>
          {top.documents.length ? (
            <ul className="mt-1 flex flex-col">
              {top.documents.map((doc) => (
                <li key={doc.path} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpenTarget(doc.path)}
                    className="flex w-full min-w-0 flex-col gap-0.5 py-2 text-left transition-colors duration-120 hover:bg-hover"
                  >
                    <span className="min-w-0 break-all text-13 text-accent">{doc.path}</span>
                    <span className="flex flex-wrap gap-x-2 text-12 text-ink-3">
                      <Mono>{t("access.heat")} {Math.round(doc.heat)}</Mono>
                      <span>{t("access.hits7d")} {t("access.hits", { count: doc.hits_7d })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-13 text-ink-3">{t("usage.emptyHot")}</p>
          )}
        </section>
        <section className="min-w-0">
          <h2 className="text-14 font-semibold text-ink">{t("usage.topMisses")}</h2>
          {top.misses.length ? (
            <ul className="mt-1 flex flex-col">
              {top.misses.map((miss) => (
                <li
                  key={miss.question}
                  className="flex min-w-0 flex-col gap-0.5 border-b border-line py-2 last:border-b-0"
                >
                  <span className="min-w-0 break-words text-13 text-ink">{miss.question}</span>
                  <span className="text-12 text-ink-3">
                    {t("usage.missCount", { count: miss.count })} ·{" "}
                    {t("usage.missLastDay", { day: fmtDay(miss.last_day) })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-13 text-ink-3">{t("usage.emptyMisses")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
