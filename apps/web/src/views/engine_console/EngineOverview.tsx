import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, type ReactNode, type Ref } from "react";
import type { EngineSchema, EngineStage, EngineState } from "@/engine/types";
import { useLocale, useT, type TFunction } from "@/lib/useT";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { settingValueLabel, stageSettingLabel } from "./settingLabels";

interface EngineOverviewProps {
  schema: EngineSchema | null;
  state: EngineState | null;
  stateError: string | null;
  headingRef: Ref<HTMLHeadingElement>;
  pipeline: ReactNode;
  versions: ReactNode;
  onRepair: () => void;
  onInspect: (stage: string, opener: HTMLButtonElement) => void;
}

const taskGroups = [
  { title: "engineSettings.task.answers", stages: ["recall", "persona"] },
  { title: "engineSettings.task.knowledge", stages: ["intake", "compile", "challenge", "evolve"] },
  { title: "engineSettings.task.tools", stages: ["models", "prompts"] },
] as const;

export function EngineOverview({
  schema,
  state,
  stateError,
  headingRef,
  pipeline,
  versions,
  onRepair,
  onInspect,
}: EngineOverviewProps) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const byId = new Map(schema?.stages.map((stage) => [stage.id, stage]));
  const groups = taskGroups.map(({ title, stages }) => ({
    title,
    stages: stages.flatMap((id) => {
      const stage = byId.get(id);
      byId.delete(id);
      return stage ? [stage] : [];
    }),
  }));
  const sections = [...groups, { title: "engineSettings.task.other" as const, stages: [...byId.values()] }]
    .filter((group) => group.stages.length > 0);

  return (
    <div className="engine-workbench__overview">
      {stateError && (
        <Callout tone="danger" variant="inline">
          <div className="flex flex-col items-start gap-2">
            <p>{t("engineConsole.state.error")}</p>
            <code className="break-all text-12">{stateError}</code>
            <Button size="sm" variant="default" onClick={onRepair}>
              {t("engineConsole.repair.open")}
            </Button>
          </div>
        </Callout>
      )}

      {schema && schema.stages.length > 0 && (
        <div>
          <div className="engine-workbench__task-groups">
            {sections.map((group, index) => (
              <section key={group.title} aria-labelledby={`${headingId}-${index}`}>
                <h2 id={`${headingId}-${index}`} ref={index === 0 ? headingRef : undefined} tabIndex={-1}
                  className="engine-workbench__section-title">{t(group.title)}</h2>
                <ul className="engine-workbench__values">
                  {group.stages.map((stage) => {
                    const summary = stageSummary(stage, state, t);
                    return (
                      <li key={stage.id}>
                        <button type="button" onClick={(event) => onInspect(stage.id, event.currentTarget)} data-stage={stage.id}>
                          <span className="engine-workbench__stage-name">{stageSettingLabel(stage, locale, t)}</span>
                          <span className="engine-workbench__stage-summary">
                            {summary.label && <span>{summary.label}</span>}
                            {summary.literal ? <code>{summary.value}</code> : <span>{summary.value}</span>}
                          </span>
                          <ChevronRight size={16} aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          {state?.keyless && (
            <p className="engine-workbench__keyless-note" role="status">
              {t("engineConsole.overview.keyless")}
            </p>
          )}
        </div>
      )}

      <div className="engine-workbench__references">
        {pipeline}
        <details className="engine-workbench__disclosure">
          <summary>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {t("engineConsole.history.title")}
              {state?.version.dirty && <Badge tone="warn">{t("engineConsole.version.dirtyShort")}</Badge>}
            </span>
            <ChevronDown size={15} aria-hidden />
          </summary>
          {versions}
        </details>
      </div>
    </div>
  );
}

interface StageSummary {
  label?: string;
  value: string;
  literal?: boolean;
}

function stageSummary(stage: EngineStage, state: EngineState | null, t: TFunction): StageSummary {
  const values = state?.values ?? {};
  const unavailable = t("engineConsole.value.unavailable");

  switch (stage.id) {
    case "intake": {
      const strategy = values["intake.chunk_strategy"];
      return {
        label: t("engineConsole.overview.chunking"),
        value: typeof strategy === "string" ? settingValueLabel(stage.id, "chunk_strategy", strategy, t) : unavailable,
      };
    }
    case "challenge": {
      const enabled = values["challenge.enabled"];
      const rounds = values["challenge.max_rounds"];
      if (enabled === true && typeof rounds === "number") {
        return { value: t("engineConsole.overview.challengeOn", { rounds }) };
      }
      return { value: typeof enabled === "boolean" ? t(enabled ? "engineConsole.value.on" : "engineConsole.value.off") : unavailable };
    }
    case "evolve": {
      const automatic = values["evolve.auto_trigger"];
      const docs = values["evolve.trigger_topic_docs"];
      const claims = values["evolve.trigger_new_claims"];
      if (automatic === true && typeof docs === "number" && typeof claims === "number") {
        return { value: t("engineConsole.overview.evolveAuto", { docs, claims }) };
      }
      return {
        value: typeof automatic === "boolean"
          ? t(automatic ? "engineConsole.overview.evolveAutomatic" : "engineConsole.overview.evolveManual")
          : unavailable,
      };
    }
    case "recall": {
      const style = values["recall.answer_style"];
      const format = values["recall.answer_format"];
      const display = [typeof style === "string" && settingValueLabel(stage.id, "answer_style", style, t),
        typeof format === "string" && settingValueLabel(stage.id, "answer_format", format, t)].filter(Boolean);
      return { value: display.join(" · ") || unavailable };
    }
    case "models": {
      const model = values["models.compile"];
      return {
        label: t("engineConsole.overview.compileModel"),
        literal: typeof model === "string" && model.length > 0,
        value: model === "" ? t("engineConsole.value.inherit") : typeof model === "string" ? model : unavailable,
      };
    }
    case "prompts": {
      const knob = stage.knobs.find((candidate) => candidate.type === "overlay_map");
      const overrides = knob && values[`${stage.id}.${knob.key}`];
      const active = overrides && typeof overrides === "object" ? Object.keys(overrides).length : 0;
      if (state && knob?.enum) {
        return { value: t("engineConsole.overview.overlayCoverage", { active, total: knob.enum.length }) };
      }
      return { value: unavailable };
    }
    case "compile":
      return { value: t("engineSettings.task.contractDetail") };
    case "persona":
      return { value: t("engineSettings.task.personaDetail") };
    default:
      return { value: stage.file, literal: true };
  }
}
