import type { ConsultationSummary } from "@/lib/api";
import { consultationOutcome } from "@/lib/consultations";
import { useT } from "@/lib/useT";
import { Badge } from "@/ui/Badge";

export function RecordLabels({
  record,
}: {
  record: Pick<ConsultationSummary, "lane" | "visitor_class" | "state" | "miss">;
}) {
  const t = useT();
  const outcome = consultationOutcome(record);
  const lane = record.lane;
  const visitor = record.visitor_class;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <Badge tone={outcome === "miss" ? "warn" : outcome === "answered" ? "accent" : "neutral"}>
        {t(`consultations.${outcome}.badge`)}
      </Badge>
      <span className="text-12 text-ink-3">
        {lane === "fast" || lane === "deep" || lane === "briefing_ask" || lane === "direct"
          ? t(`consultations.lane.${lane}`)
          : lane}
        {" · "}
        {visitor === "business" || visitor === "audit" ? t(`consultations.class.${visitor}`) : visitor}
      </span>
    </span>
  );
}
