import { useId, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { isEdgeActive, pickLocalized } from "@/lib/engineConsole";
import { useLocale, useT } from "@/lib/useT";
import { PipelineMap, type PipelineMapProps } from "./PipelineMap";
import { accessRouteState, accessRouteStatusKey } from "./pipelinePresentation";
import "./PipelineReference.css";

export function PipelineReference(props: PipelineMapProps) {
  const { schema, values, state, selectedStageId, onSelect } = props;
  const locale = useLocale();
  const t = useT();
  const id = useId();
  const [canvasOpen, setCanvasOpen] = useState(false);
  const stages = new Map(schema.stages.map((stage) => [stage.id, stage]));
  const routes = schema.access_routes ?? [];
  const connected = new Set([...schema.edges, ...routes].flatMap(({ from, to }) => [from, to]));
  const supporting = schema.stages.filter((stage) => !connected.has(stage.id));

  function stageButton(stageId: string) {
    const stage = stages.get(stageId);
    if (!stage) return <span>{stageId}</span>;
    const title = pickLocalized(stage.title, locale);
    return (
      <button
        type="button"
        className="engine-pipeline-reference__stage"
        aria-current={selectedStageId === stageId || undefined}
        aria-label={t("engineConsole.stage.open", { stage: title })}
        onClick={() => onSelect(stageId)}
      >
        {title}
      </button>
    );
  }

  function endpoints(from: string, to: string) {
    return (
      <div className="engine-pipeline-reference__endpoints">
        {stageButton(from)}
        <ArrowRight size={14} role="img" aria-label={t("engineConsole.pipeline.to")} />
        {stageButton(to)}
      </div>
    );
  }

  return (
    <div className="engine-pipeline-reference">
      <div className="engine-pipeline-reference__columns">
        {schema.edges.length > 0 && (
          <section aria-labelledby={`${id}-steps`}>
            <h3 id={`${id}-steps`}>{t("engineConsole.pipeline.steps")}</h3>
            <ul role="list">
              {schema.edges.map((edge, index) => {
                const edgeStatus = !edge.condition
                  ? "engineConsole.pipeline.always"
                  : !state || !(edge.condition in values)
                    ? "engineConsole.node.unavailable"
                    : isEdgeActive(edge, values)
                      ? "engineConsole.pipeline.on"
                      : "engineConsole.pipeline.off";
                return (
                  <li key={`${edge.from}-${edge.to}-${index}`}>
                    {endpoints(edge.from, edge.to)}
                    <p>{pickLocalized(edge.label, locale)}</p>
                    <p className="engine-pipeline-reference__status">
                      <span>{t(edgeStatus)}</span>
                      {edge.condition && <code>{edge.condition}</code>}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {routes.length > 0 && (
          <section aria-labelledby={`${id}-routes`}>
            <h3 id={`${id}-routes`}>{t("engineConsole.pipeline.parallel")}</h3>
            <ul role="list">
              {routes.map((route) => (
                <li key={route.id}>
                  <div className="engine-pipeline-reference__route-heading">
                    <h4>{pickLocalized(route.title, locale)}</h4>
                    <span className="engine-pipeline-reference__status">
                      {t(accessRouteStatusKey(accessRouteState(route, values), Boolean(route.condition)))}
                    </span>
                  </div>
                  <p>{pickLocalized(route.summary, locale)}</p>
                  {endpoints(route.from, route.to)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {supporting.length > 0 && (
        <section className="engine-pipeline-reference__support" aria-labelledby={`${id}-support`}>
          <h3 id={`${id}-support`}>{t("engineConsole.map.supporting")}</h3>
          <ul role="list">
            {supporting.map((stage) => <li key={stage.id}>{stageButton(stage.id)}</li>)}
          </ul>
        </section>
      )}
      <details
        className="engine-pipeline-reference__canvas-disclosure"
        onToggle={(event) => setCanvasOpen(event.currentTarget.open)}
      >
        <summary>
          {t("engineConsole.pipeline.canvas")}
          <ChevronDown size={15} aria-hidden />
        </summary>
        {canvasOpen && (
          <>
            <p className="engine-pipeline-reference__canvas-hint">{t("engineConsole.pipeline.canvasHint")}</p>
            <div className="engine-pipeline-reference__canvas">
              <PipelineMap {...props} />
            </div>
            <div className="engine-console__legend">
              <span><i aria-hidden />{t("engineConsole.map.active")}</span>
              <span><i aria-hidden />{t("engineConsole.pipeline.inactive")}</span>
              <span><i aria-hidden />{t("engineConsole.pipeline.parallel")}</span>
            </div>
          </>
        )}
      </details>
    </div>
  );
}
