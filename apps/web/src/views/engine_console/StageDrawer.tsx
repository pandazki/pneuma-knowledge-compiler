import { useEffect, useId, useState, type Ref } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import type {
  EngineHistoryEntry,
  EngineKnob,
  EngineStage,
  EngineState,
} from "@/engine/types";
import { useEngineDraft } from "@/engine/draft";
import {
  knobRef,
  knobResolution,
  knobValue,
  pickLocalized,
  type ScalarValue,
} from "@/lib/engineConsole";
import { useLocale, useT } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Select } from "@/ui/Select";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { Switch } from "@/ui/Switch";
import { TextField } from "@/ui/TextField";
import { settingValueLabel, stageSettingLabel } from "./settingLabels";
import { DocumentEditor } from "./ContractEditor";
import { OverlaysPicker } from "./OverlaysPicker";
import { EffectBadge, OriginBadge, statesI2 } from "./badges";

export interface StageInspectorProps {
  stage: EngineStage;
  state: EngineState | null;
  history: EngineHistoryEntry[];
  stateError: string | null;
  headingRef: Ref<HTMLHeadingElement>;
  onClose: () => void;
  onRepair: () => void;
  onOpenPromptStudio: (opener: HTMLButtonElement) => void;
}

const primarySettings: Partial<Record<string, readonly string[]>> = {
  recall: ["answer_style", "answer_format"],
  models: ["compile", "recall", "answer", "deep", "embedding"],
};

export function StageInspector({
  stage,
  state,
  history,
  stateError,
  headingRef,
  onClose,
  onRepair,
  onOpenPromptStudio,
}: StageInspectorProps) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const document = stage.knobs.some((knob) => knob.type === "document");
  const overlays = stage.knobs.some((knob) => knob.type === "overlay_map");
  const settings = stage.knobs.filter((knob) => knob.type !== "document" && knob.type !== "overlay_map");
  const primaryKeys = primarySettings[stage.id];
  const common = settings.filter((knob) => !primaryKeys || primaryKeys.includes(knob.key));
  const advanced = common.length ? settings.filter((knob) => !common.includes(knob)) : [];
  const envPinnedCount = state
    ? stage.knobs.filter(
        (knob) => Boolean(knob.env) && knobResolution(state, stage.id, knob) === "env",
      ).length
    : 0;

  return (
    <section className="engine-stage" aria-labelledby={headingId}>
      <header className="engine-inspector__header">
        <div className="engine-inspector__header-copy">
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>{stageSettingLabel(stage, locale, t)}</h2>
          <p className="engine-stage__summary">{pickLocalized(stage.summary, locale)}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <ArrowLeft size={15} aria-hidden />
          {t("engineConsole.overview.back")}
        </Button>
      </header>

      <div className="engine-inspector__body">
        {state?.keyless && stage.id === "models" && (
          <section className="engine-inspector__section engine-inspector__keyless-note" role="status">
            <span aria-hidden>◇</span>
            <p>{t("engineConsole.models.keylessNotice")}</p>
          </section>
        )}

        {!state && (
          <section className="engine-inspector__section">
            <Callout tone="danger" variant="inline">
              <span className="flex flex-col items-start gap-2">
                <span className="text-13">{t("engineConsole.stage.valuesUnavailable")}</span>
                {stateError && <code className="break-all text-12">{stateError}</code>}
                <Button size="sm" variant="default" onClick={onRepair}>
                  {t("engineConsole.repair.open")}
                </Button>
              </span>
            </Callout>
          </section>
        )}

        {state && envPinnedCount > 0 && (
          <section className="engine-inspector__section">
            <Callout tone="notice" variant="inline">
              <span className="text-12">
                {t("engineConsole.envOverrideSummary", { count: envPinnedCount })}
              </span>
            </Callout>
          </section>
        )}

        {state && document && (
          <DocumentEditor stage={stage} state={state} history={history} />
        )}

        {state && overlays && (
          <>
            <section className="engine-inspector__section">
              <h3>{t("engineConsole.stage.overlayHeading")}</h3>
              <p className="engine-inspector__prose">
                {t("engineConsole.stage.overlayIntro")}
              </p>
            </section>
            <OverlaysPicker
              knob={stage.knobs.find((knob) => knob.type === "overlay_map")!}
              stage={stage}
              state={state}
              onOpen={onOpenPromptStudio}
            />
          </>
        )}

        {state && settings.length > 0 && (
          <section className="engine-knob-group" aria-label={t("engineSettings.section.primary")}>
            {(common.length ? common : settings).map((knob) => (
              <KnobRow key={knob.key} stage={stage} knob={knob} state={state} />
            ))}
          </section>
        )}

        {state && advanced.length > 0 && (
          <details className="engine-stage__disclosure">
            <summary>{t("engineSettings.section.advanced")} <ChevronDown size={15} aria-hidden /></summary>
            {advanced.map((knob) => (
              <KnobRow key={knob.key} stage={stage} knob={knob} state={state} />
            ))}
          </details>
        )}

        <details className="engine-stage__disclosure">
          <summary>{t("engineSettings.section.source")} <ChevronDown size={15} aria-hidden /></summary>
          <dl className="engine-stage__sources">
            <dt>{t("engineConsole.stage.file")}</dt><dd><code>{stage.file}</code></dd>
            <dt>{t("engineConsole.stage.doc")}</dt><dd><code>{stage.doc}</code></dd>
            {settings.filter((knob) => knob.env).map((knob) => (
              <div key={knob.key}>
                <dt>{pickLocalized(knob.label, locale)}</dt><dd><code>{knob.env}</code></dd>
              </div>
            ))}
          </dl>
        </details>

        {state && statesI2(stage.knobs.map((knob) => knob.apply)) && (
          <p className="engine-inspector__i2-note">{t("engineConsole.i2")}</p>
        )}
      </div>
    </section>
  );
}

function KnobRow({
  stage,
  knob,
  state,
}: {
  stage: EngineStage;
  knob: EngineKnob;
  state: EngineState;
}) {
  const locale = useLocale();
  const draft = useEngineDraft();
  const ref = knobRef(stage.id, knob.key);
  const origin = knobResolution(state, stage.id, knob);
  const envPinned = origin === "env";
  const value = knobValue(state, draft, stage.id, knob);
  const t = useT();
  const shortHelp = ref === "recall.answer_style" ? t("engineSettings.answerStyleHint")
    : ref === "recall.answer_format" ? t("engineSettings.answerFormatHint") : null;

  return (
    <div className="engine-knob-row">
      <div className="engine-knob-row__copy">
        <div className="engine-knob-row__title">
          <h3>{pickLocalized(knob.label, locale)}</h3>
          <OriginBadge origin={origin} />
        </div>
        <p className="engine-knob-row__description">{shortHelp ?? pickLocalized(knob.description, locale)}</p>
        {envPinned && <code className="engine-knob-row__env">{knob.env}</code>}
      </div>
      <div className="engine-knob-row__control">
        <KnobControl stageId={stage.id} knob={knob} value={value} disabled={envPinned}
          onChange={(next) => draft.setValue(ref, next)} />
        <EffectBadge apply={knob.apply} showLabel />
      </div>
    </div>
  );
}

function KnobControl({
  stageId,
  knob,
  value,
  disabled,
  onChange,
}: {
  stageId: string;
  knob: EngineKnob;
  value: unknown;
  disabled: boolean;
  onChange: (value: ScalarValue) => void;
}) {
  const locale = useLocale();
  const t = useT();
  const label = pickLocalized(knob.label, locale);
  if (knob.type === "bool") {
    return (
      <Switch
        checked={Boolean(value)}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={label}
      />
    );
  }
  if (knob.type === "enum") {
    const selected = String(value ?? knob.default ?? "");
    const options = (knob.enum ?? []).map((option) => ({
      value: option,
      label: settingValueLabel(stageId, knob.key, option, t),
      disabled,
    }));
    if (options.length > 3) {
      // Radix reserves the empty string for its placeholder. The schema uses it for model defaults.
      return (
        <Select
          aria-label={label}
          value={`=${selected}`}
          options={options.map((option) => ({ ...option, value: `=${option.value}` }))}
          onChange={(encoded) => onChange(encoded.slice(1))}
          disabled={disabled}
          wrapperClassName="w-full"
        />
      );
    }
    return <SegmentedControl value={selected} onChange={onChange} options={options} aria-label={label} />;
  }
  if (knob.type === "int") {
    return (
      <ValidatedNumberKnob
        value={typeof value === "number" ? value : null}
        onChange={onChange}
        aria-label={label}
        disabled={disabled}
      />
    );
  }
  return (
    <TextField
      value={String(value ?? "")}
      onChange={(event) => onChange(event.target.value)}
      aria-label={label}
      disabled={disabled}
      wrapperClassName="w-full"
    />
  );
}

function ValidatedNumberKnob({
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel,
}: {
  value: number | null;
  onChange: (value: number) => void;
  disabled: boolean;
  "aria-label": string;
}) {
  const t = useT();
  const [raw, setRaw] = useState(value == null ? "" : String(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRaw(value == null ? "" : String(value));
    setError(null);
  }, [value]);

  const restore = () => setRaw(value == null ? "" : String(value));
  const commit = () => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed))) {
      restore();
      setError(t("engineConsole.number.invalid"));
      return;
    }
    const next = Number(trimmed);
    setRaw(String(next));
    setError(null);
    if (next !== value) onChange(next);
  };

  return (
    <TextField
      type="text"
      inputMode="numeric"
      value={raw}
      onChange={(event) => {
        setRaw(event.target.value);
        setError(null);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          restore();
          setError(null);
          event.currentTarget.blur();
        }
      }}
      error={error}
      aria-label={ariaLabel}
      disabled={disabled}
      wrapperClassName="w-32"
      className="tabular-nums"
    />
  );
}
