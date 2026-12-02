/**
 * Review sheet: every pending draft edit as one honest row — file, knob, old → new, blast
 * radius — then a label and the apply call. Applying writes the engine files and lands as
 * a version; the returned effects are shown back verbatim.
 */
import { useMemo, useState } from "react";
import type { EngineApplyResult, EngineSchema, EngineState } from "@/engine/types";
import { applyChanges } from "@/engine/api";
import { ApiError } from "@/lib/api";
import { useEngineDraft } from "@/engine/draft";
import {
  buildApplyPayload,
  pendingChanges,
  pickLocalized,
  knobRef,
  type PendingChange,
} from "@/lib/engineConsole";
import { useLocale, useT } from "@/lib/useT";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Drawer } from "@/ui/Drawer";
import { Mono } from "@/ui/Mono";
import { TextField } from "@/ui/TextField";
import { EffectBadge, statesI2 } from "./badges";
import { settingValueLabel } from "./settingLabels";
import { DiffBlock } from "./DiffBlock";

const LABEL_MAX = 60;

export interface ReviewSheetProps {
  schema: EngineSchema;
  state: EngineState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful apply so the view refetches state + history. */
  onApplied: () => void;
}

export function ReviewSheet({
  schema,
  state,
  open,
  onOpenChange,
  onApplied,
}: ReviewSheetProps) {
  const t = useT();
  const draft = useEngineDraft();
  const [label, setLabel] = useState("");
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A 409 is not a bad request: the read this draft was composed against went stale. */
  const [stale, setStale] = useState<string | null>(null);
  const [result, setResult] = useState<EngineApplyResult | null>(null);

  const changes = useMemo(
    () => pendingChanges(schema, state, draft),
    [schema, state, draft],
  );
  const payload = useMemo(
    () => buildApplyPayload(schema, state, draft),
    [schema, state, draft],
  );

  const canApply =
    changes.length > 0 && label.trim().length > 0 && label.length <= LABEL_MAX && !applying;

  const apply = async () => {
    setApplying(true);
    setError(null);
    setStale(null);
    try {
      // The HEAD this draft was composed against travels with it: the payload is whole
      // files, so applying it onto a version somebody else moved would revert their edit.
      const res = await applyChanges(payload, label.trim(), state.version.head);
      draft.clear();
      setResult(res);
      onApplied();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // The draft is kept: the edits are still what the person wanted, they just have to
        // be re-composed against the version that landed. Reloading brings it in.
        setStale(e.message);
        onApplied();
      } else {
        setError((e as Error).message);
      }
    } finally {
      setApplying(false);
    }
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setResult(null);
      setError(null);
      setStale(null);
      setLabel("");
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={close}
      side="bottom"
      title={t("engineConsole.review.title")}
      actions={
        changes.length > 0 && !result ? (
          <Badge>{t("engineConsole.review.files", { count: payload.length })}</Badge>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 px-4 py-4">
        {result ? (
          <div className="flex flex-col gap-3">
            <Callout tone="notice" variant="inline">
              {t("engineConsole.review.applied", { sha: result.sha })}
            </Callout>
            <div className="flex flex-col gap-1.5">
              <p className="text-12 text-ink-3">{t("engineConsole.review.effects")}</p>
              <ul className="flex flex-col gap-1">
                {result.effects.map((e) => (
                  <li key={e.key} className="flex items-center gap-2">
                    <Mono className="text-12 text-ink">{e.key}</Mono>
                    <EffectBadge apply={e.apply} showLabel />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : changes.length === 0 ? (
          <p className="text-13 text-ink-3">{t("engineConsole.review.empty")}</p>
        ) : (
          <>
            {stale && (
              <div role="status">
                <Callout tone="notice" variant="inline">
                  <span className="flex flex-col gap-1">
                    <span className="text-13">{t("engineConsole.review.stale")}</span>
                    <Mono className="text-12 text-ink-3">{stale}</Mono>
                  </span>
                </Callout>
              </div>
            )}
            <ul className="flex flex-col divide-y divide-line rounded-2 border border-line">
              {changes.map((change) => (
                <ChangeRow
                  key={change.kind === "overlay" ? change.catalogKey : change.key}
                  schema={schema}
                  change={change}
                  currentContent={state.files[change.path] ?? ""}
                  proposedContent={payload.find((file) => file.path === change.path)?.content}
                />
              ))}
            </ul>
            {statesI2(
              changes
                .map((change) => change.apply)
                .filter((apply): apply is NonNullable<typeof apply> => apply != null),
            ) && (
              <p className="text-12 leading-5 text-ink-3">{t("engineConsole.i2")}</p>
            )}
            <TextField
              label={t("engineConsole.review.label")}
              value={label}
              onChange={(e) => setLabel(e.target.value.slice(0, LABEL_MAX))}
              placeholder={t("engineConsole.review.labelPlaceholder")}
              hint={t("engineConsole.review.labelHint")}
              maxLength={LABEL_MAX}
            />
            {error && (
              <Callout tone="danger" variant="inline">
                <Mono className="text-12">{error}</Mono>
              </Callout>
            )}
            <div>
              <Button variant="primary" disabled={!canApply} loading={applying} onClick={apply}>
                {t("engineConsole.review.apply")}
              </Button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

function ChangeRow({
  schema,
  change,
  currentContent,
  proposedContent,
}: {
  schema: EngineSchema;
  change: PendingChange;
  currentContent: string;
  proposedContent?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const [showDiff, setShowDiff] = useState(false);
  const stage = schema.stages.find((item) => item.file === change.path);
  const knob = stage?.knobs.find((item) => knobRef(stage.id, item.key) === change.key);
  const title = knob ? pickLocalized(knob.label, locale) : stage ? pickLocalized(stage.title, locale) : change.key;
  function formatValue(value: unknown): string {
    if (value == null) return "—";
    if (typeof value === "boolean") return t(value ? "engineConsole.value.on" : "engineConsole.value.off");
    if (typeof value === "object") return JSON.stringify(value);
    if (knob?.type === "enum" && stage) return settingValueLabel(stage.id, knob.key, String(value), t);
    return String(value);
  }

  return (
    <li className="flex min-w-0 flex-col items-start gap-1.5 px-3 py-3">
      <strong className="text-14 font-medium text-ink">{title}</strong>
      <span className="max-w-full break-words text-14 text-ink-2">
        {change.kind === "knob" && (
          <>
            {formatValue(change.oldValue)} <span aria-hidden>→</span>{" "}
            <span className="font-medium text-ink">{formatValue(change.newValue)}</span>
          </>
        )}
        {change.kind === "document" && t("engineConsole.review.document")}
        {change.kind === "file" && t("engineConsole.review.fileRestore")}
        {change.kind === "overlay" && (
          <>
            <Mono className="text-12">{change.catalogKey}</Mono>
            {" · "}
            {change.clause == null
              ? t("engineConsole.review.overlayRemove")
              : t("engineConsole.review.overlaySet")}
          </>
        )}
      </span>
      <div className="flex max-w-full flex-wrap items-center gap-x-2 text-12 text-ink-3">
        {change.apply && <EffectBadge apply={change.apply} showLabel />}
        <code className="break-all">{change.path}</code>
      </div>
      {(change.kind === "file" || change.kind === "document") && proposedContent != null && (
        <details
          className="min-w-0 w-full"
          onToggle={(event) => setShowDiff(event.currentTarget.open)}
        >
          <summary className="cursor-pointer text-12 text-accent">
            {t("engineConsole.review.fileDiff")}
          </summary>
          {showDiff && (
            <div className="mt-2">
              <DiffBlock oldBody={currentContent} newBody={proposedContent} />
            </div>
          )}
        </details>
      )}
    </li>
  );
}
