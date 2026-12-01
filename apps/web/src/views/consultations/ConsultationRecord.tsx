import { useEffect, useRef } from "react";
import type { Consultation } from "@/lib/api";
import { addressLabel, citedFirst, evidenceRows } from "@/lib/consultations";
import { fmtTime } from "@/lib/format";
import { useApp } from "@/lib/store";
import { useT } from "@/lib/useT";
import { Badge } from "@/ui/Badge";
import { Mono } from "@/ui/Mono";
import { UsageLine } from "@/views/_shared/UsageLine";
import { RecordLabels } from "./RecordLabels";

export function ConsultationRecord({ record, userId }: { record: Consultation; userId: string }) {
  const t = useT();
  const jump = useApp((s) => s.jump);
  const focusSource = useApp((s) => s.focusSource);
  const identityEpoch = useApp((s) => s.identityEpoch);
  const content = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const rows = citedFirst(evidenceRows(record.evidence_handed, record.citations));
  const hasUsage = Object.keys(record.token_usage).length > 0 || record.cost != null;
  const hasDetails = !!(record.library_ref || record.as_of || record.answer_kind || hasUsage);

  useEffect(() => {
    const saved: unknown = window.history.state?.consultationReturn;
    const frame = requestAnimationFrame(() => {
      const matchingReturn =
        typeof saved === "object" && saved !== null &&
        "identityEpoch" in saved && saved.identityEpoch === identityEpoch &&
        "userId" in saved && saved.userId === userId &&
        "id" in saved && saved.id === record.consultation_id &&
        "index" in saved && typeof saved.index === "number" && Number.isSafeInteger(saved.index);
      const trigger = matchingReturn
        ? content.current?.querySelector<HTMLButtonElement>(`[data-evidence-index="${saved.index}"]`)
        : null;
      (trigger ?? heading.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [identityEpoch, record.consultation_id, userId]);

  return (
    <article ref={content} className="flex flex-col gap-5">
      <header className="flex flex-col gap-2 border-b border-line pb-4">
        <h2
          ref={heading}
          tabIndex={-1}
          className="max-w-measure font-serif text-24 leading-snug break-words text-ink outline-none"
        >
          {record.question}
        </h2>
        <RecordLabels record={record} />
        <time className="text-12 text-ink-3" dateTime={record.created_at}>
          {fmtTime(record.created_at)}
        </time>
      </header>

      <section>
        <h3 className="text-13 font-medium text-ink-2">{t("consultations.detail.answer")}</h3>
        <p className="mt-1 max-w-measure whitespace-pre-wrap text-14 leading-relaxed break-words text-ink">
          {record.state === "unanswered"
            ? t("consultations.detail.unanswered")
            : record.answer || t("consultations.detail.noAnswer")}
        </p>
        {record.degraded.length > 0 && (
          <p className="mt-2 text-13 text-warn">
            {t("consultations.detail.degraded")} {record.degraded.map((pair) => pair.join(" · ")).join(" · ")}
          </p>
        )}
      </section>

      <section>
        <h3 className="text-13 font-medium text-ink-2">{t("consultations.detail.evidence")}</h3>
        {rows.length === 0 ? (
          <p className="mt-1 text-13 text-ink-3">{t("consultations.detail.noEvidence")}</p>
        ) : (
          <ul className="mt-1 flex flex-col">
            {rows.map(({ parsed, ref, path, cited, direct }, index) => {
              const label = addressLabel(parsed);
              const reachable = parsed.shape === "span" || !!parsed.path;
              function open() {
                // Back from either library surface restores the evidence trigger.
                window.history.replaceState({
                  ...window.history.state,
                  consultationReturn: { identityEpoch, userId, id: record.consultation_id, index },
                }, "");
                if (parsed.shape === "span") {
                  focusSource(parsed.sourceId, { start: parsed.start, end: parsed.end });
                  return;
                }
                jump(
                  parsed.shape === "claim"
                    ? { kind: "claim", documentId: parsed.path, anchor: parsed.anchor }
                    : { kind: "document", id: parsed.path },
                  "library",
                );
              }
              const pathHint = parsed.shape === "span" ? undefined : parsed.path;
              return (
                <li
                  key={JSON.stringify([ref, path])}
                  className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-line py-2 last:border-b-0 sm:flex-nowrap"
                >
                  <Badge tone={cited ? "accent" : "neutral"}>
                    {t(direct ? "consultations.detail.citedDirect" : cited ? "consultations.detail.cited" : "consultations.detail.handedOnly")}
                  </Badge>
                  {reachable ? (
                    <button
                      type="button"
                      data-evidence-index={index}
                      onClick={open}
                      title={pathHint}
                      className="min-w-0 text-left text-13 leading-relaxed break-all text-accent transition-colors duration-120 hover:underline"
                    >
                      {label}
                    </button>
                  ) : (
                    <span className="min-w-0 text-13 break-all text-ink-2">{label}</span>
                  )}
                  {parsed.shape === "claim" && parsed.path && (
                    <Mono className="min-w-0 break-all text-12 text-ink-3">{parsed.path}</Mono>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {hasDetails && <details className="border-t border-line pt-3">
        <summary className="cursor-pointer text-13 text-ink-3">{t("consultations.detail.technical")}</summary>
        <dl className="mt-2 flex flex-col gap-1 text-12 text-ink-3">
          {record.library_ref && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt>{t("consultations.detail.libraryRef")}</dt>
              <dd><Mono className="break-all text-ink-2">{record.library_ref}</Mono></dd>
            </div>
          )}
          {record.as_of && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt>{t("consultations.detail.asOf")}</dt>
              <dd><time dateTime={record.as_of}>{fmtTime(record.as_of)}</time></dd>
            </div>
          )}
          {record.answer_kind && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt>{t("consultations.detail.answerKind")}</dt>
              <dd><Mono>{record.answer_kind}</Mono></dd>
            </div>
          )}
        </dl>
        {hasUsage && (
          <UsageLine usage={record.token_usage} cost={record.cost} className="mt-2" />
        )}
      </details>}
    </article>
  );
}
