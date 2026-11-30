import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  FilePlus2,
  FileText,
  MessageSquareText,
} from "lucide-react";
import {
  getWorkspaceSummary,
  listHistory,
  listSources,
  type SourceSummary,
  type WorkspaceSummary,
} from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { currentLibrary } from "@/lib/home";
import { normalizeHistoryItem, type HistoryTimelineItem } from "@/lib/history";
import { useApp } from "@/lib/store";
import { useT, useTOr } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { SkeletonText } from "@/ui/Skeleton";
import { UserPicker } from "@/components/UserPicker";
import "./overview.css";

type Edition = Extract<HistoryTimelineItem, { kind: "patch" }>;
type Load<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error" };

export default function OverviewView() {
  const user = useApp((s) => s.currentUser);
  const snapshot = useApp((s) => s.currentKbSnapshot?.snapshot_id ?? s.currentSnapshot);
  return (
    <LibraryDesk key={JSON.stringify([user, snapshot])} user={user} frozen={snapshot !== null} />
  );
}

function LibraryDesk({ user, frozen }: { user: string | null; frozen: boolean }) {
  const t = useT();
  const tOr = useTOr();
  const home = useApp((s) => s.home);
  const profile = useApp((s) => s.currentProfile);
  const library = currentLibrary(home);
  const name = library?.tenant === user ? library.name : (profile?.display_name ?? user);
  const setView = useApp((s) => s.setView);
  const jump = useApp((s) => s.jump);
  const setRecallCache = useApp((s) => s.setRecallCache);
  const usersError = useApp((s) => s.usersError);
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [sources, setSources] = useState<Load<SourceSummary[]>>({ status: "loading" });
  const [editions, setEditions] = useState<Load<Edition[]>>({ status: "loading" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!user || frozen) return;
    let active = true;
    setSources({ status: "loading" });
    setEditions({ status: "loading" });
    void getWorkspaceSummary(user).then(
      (s) => {
        if (active) setSummary(s);
      },
      () => {
        if (active) setSummary(null);
      },
    );
    void listSources(user, { limit: 4 })
      .then((page) => {
        if (active) setSources({ status: "ready", value: page.items });
      })
      .catch(() => {
        if (active) setSources({ status: "error" });
      });
    void listHistory(user, { kind: "patch", limit: 4 })
      .then((page) => {
        const patches = page.items
          .map(normalizeHistoryItem)
          .filter((e): e is Edition => e.kind === "patch");
        if (active) setEditions({ status: "ready", value: patches });
      })
      .catch(() => {
        if (active) setEditions({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [user, frozen, retry]);

  const empty = sources.status === "ready" && sources.value.length === 0 && summary?.sources === 0;
  const primary = frozen ? "library" : empty ? "ingest" : home ? "steward" : "recall";
  const PrimaryIcon = frozen ? BookOpen : empty ? FilePlus2 : MessageSquareText;
  function start() {
    if (primary === "recall") {
      const cached = useApp.getState().recallCache;
      if (!cached.answer && !cached.rag && !cached.query) setRecallCache({ mode: "fast" });
    }
    setView(primary);
  }
  function entries<T>(data: Load<T[]>, emptyText: string, render: (item: T) => ReactNode) {
    if (data.status === "loading") return <SkeletonText lines={3} />;
    if (data.status === "error")
      return (
        <div className="desk-empty" role="status">
          {t("overview.desk.unavailable")}{" "}
          <Button size="sm" onClick={() => setRetry((n) => n + 1)}>
            {t("common.retry")}
          </Button>
        </div>
      );
    return data.value.length ? (
      <ul>{data.value.map(render)}</ul>
    ) : (
      <p className="desk-empty">{emptyText}</p>
    );
  }
  return (
    <div className="library-desk">
      {usersError && (
        <Callout tone="warn" title={t("overview.offline.title")}>
          {usersError}
        </Callout>
      )}
      <header className="desk-mast">
        <div className="desk-kind">
          <BookOpen size={15} aria-hidden />
          {t("overview.desk.library")}
        </div>
        <h1>{name ?? t("overview.desk.choose")}</h1>
        {frozen ? (
          <p>{t("overview.desk.frozen")}</p>
        ) : empty ? (
          <p>{t("overview.desk.emptyLead")}</p>
        ) : (
          summary && (
            <p className="desk-inventory">
              <span>{t("overview.desk.sourcesCount", { n: summary.sources })}</span>
              <span>{t("overview.desk.documentsCount", { n: summary.documents })}</span>
              <span>{t("overview.desk.claimsCount", { n: summary.claims })}</span>
            </p>
          )
        )}
        <div className="desk-actions">
          {!user ? (
            <UserPicker />
          ) : (
            <>
              <Button variant="primary" onClick={start}>
                <PrimaryIcon size={15} aria-hidden />
                {t(
                  frozen
                    ? "overview.desk.read"
                    : empty
                      ? "overview.desk.first"
                      : home
                        ? "overview.desk.steward"
                        : "overview.desk.ask",
                )}
              </Button>
              {!frozen && !empty && (
                <Button onClick={() => setView("library")}>
                  <BookOpen size={15} aria-hidden />
                  {t("overview.desk.read")}
                </Button>
              )}
            </>
          )}
        </div>
      </header>
      {user && !frozen && (
        <div className="desk-columns">
          <section>
            <div className="desk-rule">
              <h2>{t("overview.desk.changes")}</h2>
              <button onClick={() => setView("history")}>
                {t("overview.desk.history")}
                <ArrowRight size={14} />
              </button>
            </div>
            {entries(editions, t("overview.desk.noChanges"), ({ patch, ref, ts }) => {
              const path = patch.changed_paths[0] ?? patch.documents?.[0]?.path;
              return (
                <li key={ref}>
                  <button
                    className="desk-entry"
                    onClick={() => jump({ kind: "patch", id: ref }, "history")}
                  >
                    <span className="desk-date">{fmtDate(ts)}</span>
                    <strong>{patch.brief?.trim() || path || t("overview.desk.edition")}</strong>
                    <small>{path && patch.brief ? path : ref.slice(0, 10)}</small>
                    <ArrowUpRight size={15} aria-hidden />
                  </button>
                </li>
              );
            })}
          </section>
          <section>
            <div className="desk-rule">
              <h2>{t("overview.desk.materials")}</h2>
              <button onClick={() => setView("ingest")}>
                <FilePlus2 size={14} />
                {t("overview.desk.add")}
              </button>
            </div>
            {entries(sources, t("overview.desk.noSources"), (source) => (
              <li key={source.source_id}>
                <button
                  className="desk-source"
                  onClick={() => jump({ kind: "source", id: source.source_id }, "sources")}
                >
                  <FileText size={18} aria-hidden />
                  <span>
                    <strong>{source.title || source.source_id}</strong>
                    <small>
                      {tOr(`enum.sourceKind.${source.kind}`, source.kind)} ·{" "}
                      {fmtDate(source.created_at)}
                    </small>
                  </span>
                  <ArrowUpRight size={14} aria-hidden />
                </button>
              </li>
            ))}
            <button className="desk-all" onClick={() => setView("sources")}>
              {t("overview.desk.allSources")}
              <ArrowRight size={14} />
            </button>
          </section>
        </div>
      )}
      {import.meta.env.VITE_PNEUMA_SYNTHETIC_DEMO === "1" && (
        <p className="mt-6 text-12 text-ink-3">{t("overview.synthetic.body")}</p>
      )}
      <details className="desk-help">
        <summary>{t("overview.desk.how")}</summary>
        <dl>
          {(["l0", "l1", "l2", "l3"] as const).map((layer) => (
            <div key={layer}>
              <dt>{layer.toUpperCase()}</dt>
              <dd>{t(`overview.layer.${layer}`)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
