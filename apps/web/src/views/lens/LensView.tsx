import { useCallback, useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { useApp } from "@/lib/store";
import { useLocale, useT, useTOr } from "@/lib/useT";
import { getLensReading } from "@/lib/api";
import { fmtCount, fmtDateTime, fmtDelta, shortSha } from "@/lib/format";
import {
  catalogText,
  isShareMetric,
  orderDimensions,
  PREVIOUS_AUTO,
  type LensDimension,
  type LensMetric,
  type LensReading,
} from "@/lib/lensReport";
import { legacyNodeTarget } from "@/lib/structureLens";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { Mono } from "@/ui/Mono";
import { SectionRule } from "@/ui/SectionRule";
import { Select } from "@/ui/Select";
import { SkeletonText } from "@/ui/Skeleton";

/**
 * `#/lens` — the structure lens (docs/design/structure-lens.md §4).
 *
 * The Steward works inside the library, one source at a time, and every compile can be right
 * while the sum drifts. Some of that drift a page shows and a checklist catches, which is what
 * `#/review` is for. What is left is what only the WHOLE shows: whether the library is walkable
 * as a body, where knowledge piles up, how much of it is a log of sessions rather than
 * knowledge about subjects, whether it ever corrects itself, whether the structure its
 * accumulating knowledge implies exists yet, and whether what it holds is what people ask it.
 *
 * So this page is six sections and no list of pages. Each dimension says what it sees (a band,
 * as one word), what that means (the statement), what moved since the previous reading (the
 * metrics), and what to reach for (the direction — a contract clause, an evolve, a groom, a
 * review round, never a page). There is no score: the six bands and their movement are the
 * whole summary.
 *
 * Two things this view deliberately does NOT do. It computes nothing — no band, no threshold,
 * not even which commit "previous" means, which the service reads as HEAD's parent so that the
 * console and `pkc lens` can never disagree about it. And it lists no findings: a finding
 * belongs to the lowest tier that can see it, and every tier below this one has its own face.
 *
 * Old `#/graph/node/<id>` links still work: `lib/hash.ts` maps the retired route name onto
 * this one, and the effect below resolves the node selection to the document (or the source)
 * that node stood for.
 */
export default function LensView() {
  const currentUser = useApp((s) => s.currentUser);
  return <LensReadingView key={currentUser} currentUser={currentUser} />;
}

function LensReadingView({ currentUser }: { currentUser: string | null }) {
  const t = useT();
  const currentSnapshot = useApp((s) => s.currentSnapshot);
  const withoutEdition = useApp((s) => s.currentKbSnapshot != null && s.currentSnapshot == null);
  const libraryRevision = useApp((s) => s.libraryRevision);
  const snapshots = useApp((s) => s.snapshots);
  const kbSnapshots = useApp((s) => s.kbSnapshots);
  const selection = useApp((s) => s.selection);
  const setView = useApp((s) => s.setView);
  const jump = useApp((s) => s.jump);

  const [previous, setPrevious] = useState<string>(PREVIOUS_AUTO);
  const [reading, setReading] = useState<LensReading | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // A node deep link is an address for a subject, and subjects are read in Canonical.
  useEffect(() => {
    if (selection?.kind !== "node") return;
    const target = legacyNodeTarget(selection.id);
    // `jump` rather than `focusSource`: it rewrites the address into the destination's own
    // deep-link shape, so a shared old link does not stay spelled as a graph node forever.
    jump(target, target.kind === "source" ? "sources" : "library");
  }, [selection, jump]);

  /**
   * The refs a previous reading can be taken at: the service's own default first, then the
   * frozen snapshots, then the canonical commits. A frozen snapshot is picked by its own id
   * and READ at the commit it pinned, so it stays distinguishable from that same commit picked
   * directly — two options, one destination, two different things the reader meant.
   */
  const options = useMemo(
    () => [
      { value: PREVIOUS_AUTO, label: t("lens.previous.auto"), ref: null },
      ...kbSnapshots
        .flatMap((s) => s.status === "ready" && s.canonical_ref
          ? [{ value: `frozen:${s.snapshot_id}`, label: s.label, ref: s.canonical_ref }]
          : []),
      ...snapshots.map((s) => ({
        // A commit subject can be a paragraph; the ref is the identity and the subject is the
        // hint, so the hint is the part that gets cut.
        value: `commit:${s.ref}`,
        ref: s.ref,
        label: `${s.ref.slice(0, 10)} · ${(s.label ?? "").slice(0, 44)}`.trim(),
      })),
    ],
    [kbSnapshots, snapshots, t],
  );

  const comparison = options.find((option) => option.value === previous) ?? options[0];
  const previousRef = comparison.ref;

  useEffect(() => {
    if (!currentUser || withoutEdition) {
      setReading(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    getLensReading(currentUser, currentSnapshot, previousRef)
      .then((next) => {
        if (!alive) return;
        setReading(next);
        setLoading(false);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setReading(null);
        setError(e.message);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
    // `libraryRevision` is the "the library moved" signal a round raises; the reading is
    // derived from canonical, so it is stale the moment a round commits.
  }, [currentUser, currentSnapshot, withoutEdition, libraryRevision, previousRef, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const dimensions = useMemo(
    () => (reading ? orderDimensions(reading.dimensions) : []),
    [reading],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("nav.view.lens")} description={t("lens.description")} />

      {withoutEdition ? (
        <Callout tone="info">{t("lens.noFrozenEdition")}</Callout>
      ) : (
        <details className="border-y border-line py-2">
          <summary className="cursor-pointer text-13 text-ink-2">{t("lens.comparisonPicker")}</summary>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <Select
              label={t("lens.previous.label")}
              value={comparison.value}
              onChange={setPrevious}
              options={options}
              wrapperClassName="min-w-56"
            />
            <p className="max-w-measure pb-1.5 text-12 text-ink-3">{t("lens.previous.note")}</p>
          </div>
        </details>
      )}

      {loading && !withoutEdition && (
        <div aria-busy>
          <p className="text-12 text-ink-3">{t("lens.loading")}</p>
          <SkeletonText className="mt-3" lines={6} />
        </div>
      )}

      {error && !loading && !withoutEdition && (
        <ErrorState title={t("lens.error.title")} error={error} onRetry={retry} />
      )}

      {reading && !loading && !error && !withoutEdition && (
        <>
          <ReadingHeader reading={reading} />
          {dimensions.length === 0 ? (
            reading.files === 0 ? (
              <EmptyState
                icon={Inbox}
                title={t("lens.empty.title")}
                description={t("lens.empty.description")}
                action={
                  <Button size="sm" onClick={() => setView("ingest")}>
                    {t("lens.empty.action")}
                  </Button>
                }
              />
            ) : (
              <p className="max-w-measure text-14 text-ink-2">{t("lens.noDimensions")}</p>
            )
          ) : (
            <div className="flex flex-col gap-8">
              {dimensions.map((dimension, i) => (
                <DimensionSection key={dimension.id} dimension={dimension} no={i + 1} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What was read, where, and against what. */
function ReadingHeader({ reading }: { reading: LensReading }) {
  const t = useT();
  return (
    <details className="border-b border-line pb-3 text-13 text-ink-3">
      <summary className="cursor-pointer">{t("lens.readingDetails")}</summary>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-13 text-ink-2">
          {t("lens.counts", {
            files: reading.files,
            subjects: reading.subjects,
            claims: reading.claims,
            edges: reading.edges,
          })}
        </span>
        <hr aria-hidden className="hidden min-w-8 flex-1 border-0 border-t border-line sm:block" />
        <span className="flex max-w-full flex-wrap items-baseline gap-2 text-12 text-ink-3">
          <Mono>{shortSha(reading.ref)}</Mono>
          {reading.read_at && <span>{t("lens.readAt", { time: fmtDateTime(reading.read_at) })}</span>}
        </span>
      </div>
      <p className="text-12 text-ink-3">
        {reading.previous_ref ? (
          <>
            {t("lens.against")} <Mono className="text-12">{shortSha(reading.previous_ref)}</Mono>
          </>
        ) : (
          t("lens.againstNone")
        )}
      </p>
    </details>
  );
}

/**
 * One dimension: the band as a word, the statement, the metrics with their movement, the
 * direction, the evidence.
 *
 * The band takes no colour. It is a READING and not a state — a library leaning its knowledge
 * into one subject is not an error, it is a fact its Owner may have meant — and this design
 * spends semantic ink only where a state is real.
 *
 * The title, the question and the band's word are chrome: the console's own small table,
 * looked up by a runtime string, so a dimension or a band this build has never heard of
 * renders under its own name rather than as a blank. The statement and the direction never
 * are: they arrive already rendered in both packs and the console keeps no copy of them.
 */
function DimensionSection({ dimension, no }: { dimension: LensDimension; no: number }) {
  const t = useT();
  const tOr = useTOr();
  const locale = useLocale();

  const title = tOr(`lens.dimension.${dimension.id}`, dimension.id);
  const question = tOr(`lens.dimension.${dimension.id}.question`, "");
  const band = dimension.band ? tOr(`lens.band.${dimension.band}`, dimension.band) : "";
  const statement = catalogText(locale, dimension.statement);
  const direction = catalogText(locale, dimension.direction);

  return (
    <section className="min-w-0">
      <SectionRule
        no={no}
        title={title}
        actions={
          band ? (
            <Badge>
              {/* Visually the word; to a screen reader what the word is saying about the
                  dimension, because a bare "Thin" beside a heading names nothing. */}
              <span className="sr-only">{t("lens.band.aria", { band })}</span>
              <span aria-hidden>{band}</span>
            </Badge>
          ) : null
        }
      />
      {question && <p className="mt-2 max-w-measure text-12 text-ink-3">{question}</p>}

      {statement && (
        <p className="mt-3 max-w-measure text-balance font-serif text-20 leading-[1.35] text-ink">
          {statement}
        </p>
      )}

      {direction && (
        <p className="mt-3 flex items-baseline gap-2 text-13 text-ink-2">
          <Mono aria-hidden className="shrink-0 text-12 text-ink-3">
            →
          </Mono>
          <span className="min-w-0 max-w-measure">{direction}</span>
        </p>
      )}

      {dimension.evidence.length > 0 && (
        <ul
          className="mt-3 flex flex-col gap-0.5"
          aria-label={t("lens.evidence.label", { dimension: title })}
        >
          {dimension.evidence.map((line, i) => (
            <li key={`${line}-${i}`} className="flex min-w-0 items-baseline gap-2">
              <Mono aria-hidden className="shrink-0 text-12 text-ink-3">
                ·
              </Mono>
              <span className="min-w-0 break-words text-12 leading-[1.5] text-ink-3">{line}</span>
            </li>
          ))}
        </ul>
      )}
      {dimension.metrics.length > 0 && (
        <details className="mt-3 text-13 text-ink-3">
          <summary className="cursor-pointer">{t("lens.measurements")}</summary>
          <MetricTable metrics={dimension.metrics} />
        </details>
      )}
    </section>
  );
}

/**
 * How precise a percentage is: none above ten per cent, one decimal below it.
 *
 * A share of 0.5 is a half and reads as "50 %"; a share of 0.004 is four subjects in a
 * thousand and would read as "0 %", which is the wrong lie. The step is where the extra digit
 * starts carrying information.
 */
function percent(value: number): string {
  // An exact zero is a whole answer — "none of them" — and "0.0%" would imply a measurement
  // that landed just short of a fraction of a per cent.
  if (value === 0) return "0%";
  const pct = value * 100;
  return `${Math.abs(pct) >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%`;
}

/**
 * A metric's number.
 *
 * A share is shown as the percentage it is — `0.50` under "dead-end share" reads worse than
 * `50%` — and the console knows it is a share from the NAME (`*_share`, `*_coverage`), never
 * from the magnitude: a lens that sent 14 under a share-shaped name would otherwise read as
 * 1 400 %. Everything else is rendered as it came: a count as a count, anything else to two
 * decimals.
 */
function metricNumber(name: string, value: number | null): string {
  if (value == null) return "—";
  if (isShareMetric(name)) return percent(value);
  return Number.isInteger(value) ? fmtCount(value) : value.toFixed(2);
}

/**
 * A metric's movement, in the unit the two numbers beside it are read in — so a share moves in
 * percentage points and carries the same `%` as the columns it sits next to, rather than an
 * absolute step of 0.09 nobody can place against 22 % and 31 %.
 */
function metricDelta(name: string, delta: number | null): string {
  if (delta == null) return "—";
  const share = isShareMetric(name);
  const value = share ? delta * 100 : delta;
  const decimals = share ? (Math.abs(value) >= 10 ? 0 : 1) : Number.isInteger(value) ? 0 : 2;
  // A movement that rounds away at the precision being shown is no movement to a reader:
  // "−0.0%" beside two identical percentages claims a change and prints a zero to prove it.
  // `fmtDelta(0)` is the en dash that says the reading held still.
  if (Number(value.toFixed(decimals)) === 0) return fmtDelta(0);
  return share ? `${fmtDelta(value, decimals)}%` : fmtDelta(value, decimals);
}

/** The dimension's metrics and their movement: what it is now, what it was, and the step. */
function MetricTable({ metrics }: { metrics: readonly LensMetric[] }) {
  const t = useT();
  const tOr = useTOr();
  const moved = metrics.some((m) => m.previous != null || m.delta != null);
  return (
    // Bounded to the reading measure: a metric name and its three numbers flung to opposite
    // edges of a wide screen stop being one row a reader takes in at a glance.
    <div className="mt-3 max-w-measure">
      <table className="w-full border-collapse text-13">
        <thead>
          <tr className="border-b border-line text-12 text-ink-3">
            <th scope="col" className="py-1.5 pr-2 text-left font-normal">
              {t("lens.metric.name")}
            </th>
            <th scope="col" className="py-1.5 pr-2 text-right font-normal">
              {t("lens.metric.value")}
            </th>
            <th scope="col" className="py-1.5 pr-2 text-right font-normal">
              {t("lens.metric.previous")}
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <span aria-hidden>Δ</span>
              <span className="sr-only">{t("lens.columns.change")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.name} className="border-b border-line last:border-b-0">
              <td className="py-1.5 pr-2 text-ink [overflow-wrap:anywhere]">
                {/* A metric name this build has never heard of reads as itself, spaced out —
                    never as a blank cell beside a number nobody can then interpret. */}
                {tOr(`lens.metric.${metric.name}`, humanize(metric.name))}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right font-mono text-12 text-ink tabular-nums">
                {metricNumber(metric.name, metric.value)}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right font-mono text-12 text-ink-2 tabular-nums">
                {metricNumber(metric.name, metric.previous)}
              </td>
              <td className="whitespace-nowrap py-1.5 text-right font-mono text-12 text-ink-2 tabular-nums">
                {metricDelta(metric.name, metric.delta)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!moved && <p className="mt-2 text-12 text-ink-3">{t("lens.metric.noPrevious")}</p>}
    </div>
  );
}

/** `dead_end_share` → `dead end share`: the last-resort label for an unknown metric name. */
function humanize(name: string): string {
  return name.replace(/[_-]+/g, " ").trim() || name;
}
