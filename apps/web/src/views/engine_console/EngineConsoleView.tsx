import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import type { EngineHistoryEntry, EngineSchema, EngineState, EngineValue } from "@/engine/types";
import { getHistory, getSchema, getState } from "@/engine/api";
import { useEngineDraft } from "@/engine/draft";
import { effectiveValues, knobRef, pathFromError, pendingChanges } from "@/lib/engineConsole";
import { useT } from "@/lib/useT";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { ErrorState } from "@/ui/ErrorState";
import { SkeletonText } from "@/ui/Skeleton";
import { EngineOverview } from "./EngineOverview";
import { PipelineReference } from "./PipelineReference";
import { PromptStudio } from "./PromptStudio";
import { RawFileRepair } from "./RawFileRepair";
import { ReviewSheet } from "./ReviewSheet";
import { StageInspector } from "./StageDrawer";
import { VersionTimeline } from "./VersionTimeline";

function requestError(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

export default function EngineConsoleView() {
  const t = useT();
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const configurationHeading = useRef<HTMLHeadingElement>(null);
  const stageOpener = useRef<HTMLElement | null>(null);
  const studioOpener = useRef<HTMLButtonElement | null>(null);
  const pipelineSummary = useRef<HTMLElement>(null);
  const draft = useEngineDraft();
  const [schema, setSchema] = useState<EngineSchema | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [history, setHistory] = useState<EngineHistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.allSettled([getSchema(), getState(), getHistory()]).then(([nextSchema, nextState, nextHistory]) => {
      if (!live) return;
      if (nextSchema.status === "fulfilled") {
        setSchema(nextSchema.value);
        setSchemaError(null);
      } else {
        setSchemaError(requestError(nextSchema.reason));
      }
      if (nextState.status === "fulfilled") {
        setState(nextState.value);
        setStateError(null);
      } else {
        setState(null);
        setStateError(requestError(nextState.reason));
      }
      if (nextHistory.status === "fulfilled") {
        setHistory(nextHistory.value);
        setHistoryError(null);
      } else {
        setHistoryError(requestError(nextHistory.reason));
      }
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [reload]);

  const changes = useMemo(
    () => (schema && state ? pendingChanges(schema, state, draft) : []),
    [schema, state, draft],
  );
  const editedRefs = useMemo(() => new Set(changes.map((change) => change.key)), [changes]);
  const pendingOverlayKeys = useMemo(
    () => new Set(changes.filter((change) => change.kind === "overlay").map((change) => change.catalogKey)),
    [changes],
  );
  const values = useMemo<Record<string, EngineValue>>(() => {
    if (state) return effectiveValues(state, draft);
    return Object.fromEntries(
      (schema?.stages ?? []).flatMap((stage) =>
        stage.knobs.flatMap((knob) => {
          const value = knob.default;
          return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? [[knobRef(stage.id, knob.key), value]]
            : [];
        }),
      ),
    );
  }, [draft, schema, state]);
  const selectedStage = schema?.stages.find((stage) => stage.id === selectedStageId);
  const promptStage = schema?.stages.find((stage) => stage.id === "prompts");
  const studio = studioOpen && promptStage && state;
  const refresh = useCallback(() => setReload((value) => value + 1), []);
  const initialLoading = loading && !schema && !state && history.length === 0;

  function openStage(id: string, opener: HTMLElement | null) {
    stageOpener.current = opener;
    setSelectedStageId(id);
    requestAnimationFrame(() => stageHeading.current?.focus());
  }

  function closeStage() {
    setSelectedStageId(null);
    requestAnimationFrame(() => {
      const opener = stageOpener.current;
      if (opener?.isConnected) {
        opener.focus();
        if (document.activeElement === opener) return;
      }
      configurationHeading.current?.focus();
    });
  }

  function openStudio(opener: HTMLButtonElement) {
    studioOpener.current = opener;
    setStudioOpen(true);
  }

  function closeStudio() {
    setStudioOpen(false);
    requestAnimationFrame(() => studioOpener.current?.focus());
  }

  return (
    <div className="engine-console engine-console--guided">
      <div className="engine-workbench" hidden={Boolean(studio)}>
        <div className="mx-auto w-full max-w-content px-4 py-6 sm:px-8">
          <PageHeader
            title={t("nav.view.engine_console")}
            description={t("engineConsole.workspace.intro")}
            actions={changes.length > 0 ? (
              <>
                <Badge tone="warn">{t("engineConsole.draft.count", { count: changes.length })}</Badge>
                <Button size="sm" variant="ghost" onClick={draft.clear}>{t("engineConsole.draft.clear")}</Button>
                <Button size="sm" variant="primary" onClick={() => setReviewOpen(true)}>
                  {t("engineConsole.draft.review")}
                </Button>
              </>
            ) : undefined}
          />

          {initialLoading ? (
            <div aria-busy aria-label={t("engineConsole.loading")} role="status">
              <SkeletonText lines={5} className="max-w-measure" />
            </div>
          ) : (
            <>
              {schemaError && !schema && <ErrorState error={schemaError} onRetry={refresh} />}
              {schema?.stages.length === 0 && (
                <EmptyState icon={RotateCcw} title={t("engineConsole.map.empty")} />
              )}

              <div hidden={selectedStage !== undefined}>
                <EngineOverview
                  schema={schema}
                  state={state}
                  stateError={stateError}
                  headingRef={configurationHeading}
                  onInspect={openStage}
                  onRepair={() => setRepairOpen(true)}
                  pipeline={schema && schema.stages.length > 0 && (
                    <details className="engine-workbench__disclosure" onToggle={(event) => setMapOpen(event.currentTarget.open)}>
                      <summary ref={pipelineSummary}>
                        {t("engineConsole.workspace.pipeline")}
                        <ChevronDown size={15} aria-hidden />
                      </summary>
                      {mapOpen && (
                        <PipelineReference
                          schema={schema}
                          values={values}
                          state={state}
                          editedRefs={editedRefs}
                          selectedStageId={selectedStageId}
                          onSelect={(id) => {
                            if (id === null) return;
                            const focused = document.activeElement;
                            const summary = pipelineSummary.current;
                            const opener = focused instanceof HTMLElement && summary?.parentElement?.contains(focused)
                              ? focused
                              : summary;
                            openStage(id, opener);
                          }}
                        />
                      )}
                    </details>
                  )}
                  versions={
                    <VersionTimeline
                      history={history}
                      state={state}
                      pendingCount={changes.length}
                      error={historyError}
                      onRetry={refresh}
                      onLoadDraft={(files) => {
                        draft.replaceWithFiles(files);
                        setReviewOpen(true);
                      }}
                    />
                  }
                />
              </div>
              {selectedStage && (
                <StageInspector
                  key={selectedStage.id}
                  stage={selectedStage}
                  state={state}
                  history={history}
                  stateError={stateError}
                  headingRef={stageHeading}
                  onClose={closeStage}
                  onRepair={() => setRepairOpen(true)}
                  onOpenPromptStudio={openStudio}
                />
              )}
            </>
          )}
        </div>
      </div>

      {studioOpen && promptStage && state && (
        <PromptStudio
          stage={promptStage}
          state={state}
          pendingCount={changes.length}
          pendingOverlayKeys={pendingOverlayKeys}
          onBack={closeStudio}
          onReview={() => setReviewOpen(true)}
        />
      )}

      {schema && state && (
        <ReviewSheet
          schema={schema}
          state={state}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          onApplied={refresh}
        />
      )}
      <RawFileRepair
        schema={schema}
        suggestedPath={pathFromError(schema, stateError)}
        open={repairOpen}
        onOpenChange={setRepairOpen}
        onApplied={refresh}
      />
    </div>
  );
}
