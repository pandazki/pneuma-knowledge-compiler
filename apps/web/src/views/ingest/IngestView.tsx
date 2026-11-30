import { useCallback, useEffect, useRef, useState } from "react";
import { Braces, Plus, Trash2, UserRound } from "lucide-react";
import {
  getIntakeArchetypes,
  ingestDocument,
  importOfficialSource,
  previewDocument,
  type DocumentBody,
  type DocumentPreview,
  type IngestResult,
  type IntakeArchetype,
  type OfficialImportResult,
} from "@/lib/api";
import { useApp } from "@/lib/store";
import { useT, useTOr } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { EmptyState } from "@/ui/EmptyState";
import { FilePicker } from "@/ui/FilePicker";
import { Mono } from "@/ui/Mono";
import { RadioGroup } from "@/ui/RadioGroup";
import { SectionRule } from "@/ui/SectionRule";
import { Select } from "@/ui/Select";
import { Tabs } from "@/ui/Tabs";
import { TextArea } from "@/ui/TextArea";
import { TextField } from "@/ui/TextField";
import { PageHeader } from "@/components/PageHeader";
import {
  buildOwnerStatementPayload,
  emptyOwnerTurn,
  hasOwnerTurn,
  mintDialogueId,
  type OwnerRole,
  type OwnerTurnDraft,
} from "./ownerStatement";
import {
  OFFICIAL_SOURCE_OPTIONS,
  detectOfficialSourceKind,
  officialSourceTemplate,
  parseOfficialSourcePayload,
  summarizeOfficialSourcePayload,
  type OfficialSourceKind,
  type OfficialSourceSummary,
} from "./officialSources";

/** Select / RadioGroup take no empty-string item; this sentinel maps back to null ("auto"). */
const AUTO = "__auto__";

const TREATMENTS = ["full", "distill", "card", "none"];
const SEMANTICS = ["full", "summary", "none"];

export default function IngestView() {
  const t = useT();
  const currentUser = useApp((s) => s.currentUser);
  const readOnly = useApp((s) => s.currentSnapshot != null || s.currentKbSnapshot != null);
  const [tab, setTab] = useState("official");

  if (!currentUser) {
    return (
      <EmptyState
        icon={UserRound}
        title={t("ingest.noUser.title")}
        description={t("ingest.noUser.description")}
      />
    );
  }

  return (
    <div className="flex max-w-measure flex-col gap-6">
      <PageHeader title={t("ingest.pageTitle")} description={t("ingest.pageDescription")} />
      {readOnly && (
        <Callout tone="info" title={t("ingest.readOnly.title")}>
          {t("ingest.readOnly.body")}
        </Callout>
      )}
      <Tabs
        aria-label={t("ingest.tabs.aria")}
        value={tab}
        onChange={setTab}
        tabs={[
          {
            value: "official",
            label: t("ingest.tabs.official"),
            panel: <OfficialSourceTab key={currentUser} readOnly={readOnly} />,
          },
          {
            value: "document",
            label: t("ingest.tabs.document"),
            panel: <DocumentTab key={currentUser} currentUser={currentUser} readOnly={readOnly} />,
          },
          {
            value: "owner",
            label: t("ingest.tabs.owner"),
            panel: <OwnerStatementTab key={currentUser} readOnly={readOnly} />,
          },
        ]}
      />
    </div>
  );
}

function OfficialImportResultCallout({ result }: { result: OfficialImportResult }) {
  const t = useT();
  const focusSource = useApp((s) => s.focusSource);
  const deduplicated = result.sources.filter((source) => source.deduplicated).length;
  return (
    <Callout
      tone="notice"
      title={t("ingest.official.result.title", { count: result.sources.length })}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <p>
          contract <Mono>{result.contract_schema}</Mono>
          {deduplicated > 0 && (
            <>
              {" "}
              · {t("ingest.official.result.dedupHit")} <Mono>{deduplicated}</Mono>
            </>
          )}
        </p>
        <ol className="flex flex-col border-t border-line">
          {result.sources.map((source, index) => (
            <li
              key={source.source_id}
              className="flex min-w-0 items-center gap-3 border-b border-line py-2"
            >
              <Mono className="shrink-0 text-ink-3">{index + 1}</Mono>
              <Mono className="min-w-0 flex-1 truncate">{source.source_id}</Mono>
              {source.deduplicated && (
                <span className="shrink-0 text-12 text-ink-3">
                  {t("ingest.official.result.existing")}
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => focusSource(source.source_id)}
              >
                {t("ingest.official.result.view")}
              </Button>
            </li>
          ))}
        </ol>
      </div>
    </Callout>
  );
}

/* ------------------------------------------------ The owner speaking to the library */

/**
 * The owner's own words, as a source.
 *
 * A textarea-per-turn list and not a chat widget, deliberately: this is an IMPORT surface,
 * and what it produces is one `owner-dialogue/v1` payload handed to the same import call
 * every other contract goes through. Nothing here writes canonical — the statement becomes
 * knowledge only by riding an ordinary compile through the citation gate, exactly as an
 * email would.
 */
function OwnerStatementTab({ readOnly }: { readOnly: boolean }) {
  const t = useT();
  const currentUser = useApp((s) => s.currentUser);
  const loadUsers = useApp((s) => s.loadUsers);
  const [turns, setTurns] = useState<OwnerTurnDraft[]>(() => [emptyOwnerTurn()]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<OfficialImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canEdit = !readOnly && !submitting;

  function patch(index: number, next: Partial<OwnerTurnDraft>) {
    setTurns((prior) =>
      prior.map((turn, i) => (i === index ? { ...turn, ...next } : turn)),
    );
    setError(null);
    setResult(null);
  }

  async function onImport() {
    if (!currentUser) return;
    setError(null);
    setResult(null);
    let payload: Record<string, unknown>;
    try {
      payload = buildOwnerStatementPayload(
        turns,
        { ownerId: currentUser, dialogueId: mintDialogueId() },
        { t },
      );
    } catch (caught) {
      setError((caught as Error).message);
      return;
    }
    setSubmitting(true);
    try {
      setResult(await importOfficialSource(currentUser, payload));
      setTurns([emptyOwnerTurn()]);
      void loadUsers();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const written = turns.filter((turn) => turn.text.trim().length > 0);
  // The contract's rule, asked here: a dialogue of steward turns alone is not the owner's
  // statement, and the service refuses it. Said before the round trip, not after it.
  const ownerSpoke = hasOwnerTurn(turns);

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-measure text-13 leading-relaxed text-ink-2">
        {t("ingest.owner.description")}
      </p>

      <section className="flex flex-col gap-4">
        <SectionRule no={1} title={t("ingest.owner.step1")} />
        {turns.map((turn, index) => (
          <div
            key={index}
            className="flex flex-col gap-3 border-b border-line pb-4 last:border-b-0"
          >
            <div className="flex flex-wrap items-end gap-3">
              <Select
                wrapperClassName="min-w-32"
                label={t("ingest.owner.role")}
                value={turn.role}
                onChange={(value) => patch(index, { role: value as OwnerRole })}
                disabled={!canEdit}
                options={[
                  { value: "owner", label: t("ingest.owner.role.owner") },
                  { value: "steward", label: t("ingest.owner.role.steward") },
                ]}
              />
              <TextField
                wrapperClassName="min-w-52"
                type="datetime-local"
                label={t("ingest.owner.saidAt")}
                value={turn.saidAt}
                onChange={(event) => patch(index, { saidAt: event.target.value })}
                disabled={!canEdit}
              />
              <span className="pb-2 text-12 text-ink-3">
                {t("ingest.owner.turn", { index: index + 1 })}
              </span>
              {turns.length > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canEdit}
                  aria-label={t("ingest.owner.removeTurn", { index: index + 1 })}
                  onClick={() => {
                    setTurns((prior) => prior.filter((_, i) => i !== index));
                    setError(null);
                  }}
                >
                  <Trash2 size={14} aria-hidden />
                </Button>
              )}
            </div>
            <TextArea
              label={t("ingest.owner.text")}
              value={turn.text}
              onChange={(event) => patch(index, { text: event.target.value })}
              placeholder={t("ingest.owner.textPlaceholder")}
              rows={3}
              disabled={!canEdit}
            />
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="ghost"
            disabled={!canEdit}
            onClick={() => setTurns((prior) => [...prior, emptyOwnerTurn()])}
          >
            <Plus size={14} aria-hidden />
            {t("ingest.owner.addTurn")}
          </Button>
        </div>
        <p className="max-w-measure text-12 leading-relaxed text-ink-3">
          {t("ingest.owner.orderNote")}
        </p>
      </section>

      <section className="flex flex-col gap-4">
        <SectionRule no={2} title={t("ingest.owner.step2")} />
        {/* A summary of nothing is noise: with no turn written the disabled button is the
            whole of what there is to say. */}
        {written.length > 0 && (
          <p className="text-13 text-ink-2">
            {t("ingest.owner.summary", {
              count: written.length,
              first: written[0]!.saidAt,
            })}
          </p>
        )}
        {written.length > 0 && !ownerSpoke && (
          <p className="max-w-measure text-12 leading-relaxed text-ink-3">
            {t("ingest.owner.error.noOwnerTurn")}
          </p>
        )}
        <div>
          <Button
            variant="primary"
            loading={submitting}
            disabled={readOnly || written.length === 0 || !ownerSpoke}
            onClick={() => void onImport()}
          >
            {t("ingest.owner.submit")}
          </Button>
        </div>
      </section>

      {result && <OfficialImportResultCallout result={result} />}
      {error && (
        <Callout tone="danger" title={t("ingest.owner.failed")}>
          <Mono className="break-all">{error}</Mono>
        </Callout>
      )}
    </div>
  );
}

/* ------------------------------------------ The official JSON contracts */

function OfficialSourceTab({ readOnly }: { readOnly: boolean }) {
  const t = useT();
  const currentUser = useApp((s) => s.currentUser);
  const loadUsers = useApp((s) => s.loadUsers);
  const [kind, setKind] = useState<OfficialSourceKind>("meeting");
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [payload, setPayload] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<OfficialSourceSummary | null>(null);
  const fileRead = useRef<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<OfficialImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A preflight rejection and a failed import land in the same callout, so the stage that set
  // the error also picks the title — "preflight failed" must not be printed over an import.
  const [errorStage, setErrorStage] = useState<"preflight" | "import">("import");

  const selected = OFFICIAL_SOURCE_OPTIONS.find((option) => option.kind === kind)!;
  const canEdit = !readOnly && !submitting;

  function resetPreview() {
    setPayload(null);
    setSummary(null);
    setResult(null);
    setError(null);
  }

  useEffect(() => {
    if (readOnly) {
      setReading(false);
      setPayload(null);
      setSummary(null);
    }
    return () => { fileRead.current = null; };
  }, [readOnly]);

  function setSourceText(value: string) {
    fileRead.current = null;
    setReading(false);
    setFileError(null);
    setFile(null);
    setRaw(value);
    resetPreview();
  }

  function selectKind(value: string) {
    setKind(value as OfficialSourceKind);
    setSourceText("");
  }

  async function onFile(next: File | null) {
    setSourceText("");
    setFile(next);
    if (!next) return;
    fileRead.current = next;
    setReading(true);
    try {
      const content = await next.text();
      if (fileRead.current !== next) return;
      const parsed = JSON.parse(content) as unknown;
      const detected = detectOfficialSourceKind(parsed);
      if (detected) setKind(detected);
      setRaw(JSON.stringify(parsed, null, 2));
    } catch (caught) {
      if (fileRead.current !== next) return;
      setFileError(t("ingest.official.fileFailed", { detail: (caught as Error).message }));
    } finally {
      if (fileRead.current === next) {
        fileRead.current = null;
        setReading(false);
      }
    }
  }

  function onPreflight() {
    setError(null);
    setResult(null);
    try {
      const parsed = parseOfficialSourcePayload(raw, kind, { t });
      setPayload(parsed);
      setSummary(summarizeOfficialSourcePayload(parsed, kind, { t }));
    } catch (caught) {
      setPayload(null);
      setSummary(null);
      setErrorStage("preflight");
      setError((caught as Error).message);
    }
  }

  async function onImport() {
    if (!currentUser || !payload || !canEdit || reading) return;
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const imported = await importOfficialSource(currentUser, payload);
      setResult(imported);
      setPayload(null);
      setSummary(null);
      void loadUsers();
    } catch (caught) {
      setErrorStage("import");
      setError((caught as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <SectionRule no={1} title={t("ingest.official.step1")} />
        <RadioGroup
          aria-label={t("ingest.official.kindAria")}
          value={kind}
          onChange={selectKind}
          disabled={!canEdit}
          options={OFFICIAL_SOURCE_OPTIONS.map((option) => ({
            value: option.kind,
            label: t(option.labelKey),
            description: t("ingest.official.optionDescription", {
              description: t(option.descriptionKey),
              citationUnit: t(option.citationUnitKey),
            }),
          }))}
        />
        <p className="text-13 text-ink-2">
          <Mono>{selected.schema}</Mono> · {selected.provider}
        </p>
      </section>

      <section className="flex flex-col gap-4">
        <SectionRule no={2} title={t("ingest.official.step2")} />
        <FilePicker
          label={t("ingest.official.file.label")}
          hint={t("ingest.official.file.hint")}
          accept=".json,application/json"
          error={fileError}
          file={file}
          onFile={(next) => void onFile(next)}
          disabled={!canEdit}
        />
        {reading && <p role="status" className="text-13 text-ink-2">{t("ingest.document.readingFile")}</p>}
        <TextArea
          label="source contract"
          hint={t("ingest.official.contract.hint")}
          value={raw}
          onChange={(event) => setSourceText(event.target.value)}
          className="font-mono text-13 leading-[1.65]"
          rows={14}
          placeholder={`{\n  "schema": "${selected.schema}",\n  …\n}`}
          disabled={!canEdit}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!canEdit}
            onClick={() => setSourceText(officialSourceTemplate(kind, { t }))}
          >
            <Braces size={14} aria-hidden />
            {t("ingest.official.loadSample")}
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={!canEdit || reading || !raw.trim()}
            onClick={onPreflight}
          >
            {t("ingest.official.preflight")}
          </Button>
        </div>
      </section>

      {summary && payload && (
        <section className="flex flex-col gap-4">
          <SectionRule no={3} title={t("ingest.official.step3")} />
          <div className="border-y border-line py-3">
            <p className="text-16 font-medium text-ink">{summary.title}</p>
            <p className="mt-1 text-13 text-ink-2">
              provider <Mono>{summary.provider}</Mono> ·{" "}
              <Mono>{summary.itemCount}</Mono> {summary.itemLabel}
            </p>
            <p className="mt-2 text-12 leading-[1.7] text-ink-3">
              {t("ingest.official.confirmNote")}
            </p>
          </div>
          <div>
            <Button
              variant="primary"
              loading={submitting}
              disabled={readOnly}
              onClick={() => void onImport()}
            >
              {t("ingest.official.submit", { kind: t(selected.labelKey) })}
            </Button>
          </div>
        </section>
      )}

      {error && (
        <Callout
          tone="danger"
          title={t(
            errorStage === "preflight"
              ? "ingest.official.preflightFailed"
              : "ingest.official.failed",
          )}
        >
          <Mono className="break-all">{error}</Mono>
        </Callout>
      )}
      {result && <OfficialImportResultCallout result={result} />}
    </div>
  );
}

interface DocumentReceipt {
  title: string;
  result: IngestResult;
}

function DocumentResult({ receipt }: { receipt: DocumentReceipt }) {
  const t = useT();
  const focusSource = useApp((s) => s.focusSource);
  const { title, result } = receipt;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus();
  }, []);

  return (
    <section aria-labelledby="document-intake-receipt" className="flex flex-col gap-3 border-y border-line py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            ref={heading}
            id="document-intake-receipt"
            tabIndex={-1}
            className="scroll-mt-[var(--masthead-height,3rem)] break-words font-serif text-18 text-ink"
          >
            {title}
          </h2>
          <p role="status" className="mt-1 text-13 text-ok">
            {t(result.deduplicated ? "ingest.document.result.deduplicated" : "ingest.document.result.stored")}
          </p>
        </div>
        <Button size="sm" onClick={() => focusSource(result.source_id)}>
          {t("ingest.document.result.view")}
        </Button>
      </div>
      <p className="break-all text-13 text-ink-2">
        source_id <Mono>{result.source_id}</Mono>
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-13 text-ink-2">
        <span>canonical_treatment <Mono>{result.intake_plan.canonical_treatment}</Mono></span>
        <span>semantic_indexing <Mono>{result.intake_plan.semantic_indexing}</Mono></span>
      </p>
      <p className="text-13 leading-relaxed text-ink-2">{result.intake_plan.rationale}</p>
    </section>
  );
}

/* ----------------------------------------------------------- The document tab */

type DocumentReview =
  | { phase: "draft" | "stale" | "previewing" }
  | { phase: "reviewed"; revision: number; input: DocumentBody; preview: DocumentPreview };

function DocumentTab({ currentUser, readOnly }: { currentUser: string; readOnly: boolean }) {
  const t = useT();
  const tOr = useTOr();
  const loadUsers = useApp((s) => s.loadUsers);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [archetypes, setArchetypes] = useState<IntakeArchetype[]>([]);
  const [archetype, setArchetype] = useState(AUTO);
  const [sourceClass, setSourceClass] = useState(AUTO);
  const [review, setReview] = useState<DocumentReview>({ phase: "draft" });
  const [treatment, setTreatment] = useState("full");
  const [semantic, setSemantic] = useState("full");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<DocumentReceipt | null>(null);
  const [error, setError] = useState<{ phase: "preview" | "confirm"; detail: string } | null>(null);

  const revision = useRef(0);
  const previewRequest = useRef<AbortController | null>(null);
  const pendingFile = useRef<{ titleEdited: boolean } | null>(null);
  const submitLock = useRef(false);
  const previewButton = useRef<HTMLButtonElement | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement | null>(null);

  // The registry is shared with the service so this selector follows the server's presets.
  useEffect(() => {
    let live = true;
    getIntakeArchetypes()
      .then((rows) => live && setArchetypes(rows))
      .catch(() => live && setArchetypes([]));
    return () => {
      live = false;
      previewRequest.current?.abort();
      previewRequest.current = null;
      pendingFile.current = null;
      revision.current++;
    };
  }, []);

  const invalidateReview = useCallback(() => {
    revision.current++;
    previewRequest.current?.abort();
    previewRequest.current = null;
    setReview((previous) => previous.phase === "draft" ? previous : { phase: "stale" });
    setError(null);
    setResult(null);
  }, []);

  const cancelPendingFile = useCallback(() => {
    if (!pendingFile.current) return;
    pendingFile.current = null;
    setReading(false);
    setFile(null);
  }, []);

  useEffect(() => {
    if (readOnly) {
      cancelPendingFile();
      invalidateReview();
    }
  }, [readOnly, cancelPendingFile, invalidateReview]);

  const canEdit = !readOnly && !submitting;
  const previewing = review.phase === "previewing";
  const canPreview = !!title.trim() && !!text.trim() && canEdit && !reading && !previewing;
  const reviewed = !readOnly && review.phase === "reviewed" ? review : null;
  const preview = reviewed?.preview ?? null;
  const selectedArchetype = archetypes.find((item) => item.key === archetype) ?? null;

  useEffect(() => {
    if (review.phase !== "reviewed") return;
    const focus = document.activeElement;
    if (focus === previewButton.current || focus === document.body) {
      reviewHeading.current?.focus();
    }
  }, [review]);

  function isWritableTenant() {
    const state = useApp.getState();
    return state.currentUser === currentUser && state.lens === "owner" &&
      state.currentSnapshot == null && state.currentKbSnapshot == null;
  }

  function changeTitle(next: string) {
    if (pendingFile.current) pendingFile.current.titleEdited = true;
    setTitle(next);
    invalidateReview();
  }

  function changeText(next: string) {
    cancelPendingFile();
    setFileError(null);
    setText(next);
    invalidateReview();
  }

  async function onFile(next: File | null) {
    if (!isWritableTenant() || submitLock.current) return;
    invalidateReview();
    setFileError(null);
    setFile(next);
    const request = next ? { titleEdited: false } : null;
    pendingFile.current = request;
    setReading(request != null);
    if (!next || !request) return;

    try {
      const content = await next.text();
      if (pendingFile.current !== request || !isWritableTenant()) return;
      setText(content);
      if (!request.titleEdited) {
        setTitle((current) => current.trim() ? current : next.name.replace(/\.(md|markdown|txt)$/i, ""));
      }
    } catch (failure) {
      if (pendingFile.current === request && isWritableTenant()) {
        setFile(null);
        setFileError(t("ingest.document.fileFailed", { detail: (failure as Error).message }));
      }
    } finally {
      if (pendingFile.current === request) {
        pendingFile.current = null;
        setReading(false);
      }
    }
  }

  async function onPreview() {
    if (!canPreview || !isWritableTenant() || pendingFile.current || previewRequest.current || submitLock.current) return;
    const request = new AbortController();
    previewRequest.current = request;
    const currentRevision = revision.current;
    const input: DocumentBody = {
      title: title.trim(),
      text,
      intake_archetype: archetype === AUTO ? null : archetype,
      source_class: sourceClass === "workstream" || sourceClass === "reference" ? sourceClass : null,
    };
    const stillCurrent = () => previewRequest.current === request && isWritableTenant();
    setReview({ phase: "previewing" });
    setError(null);
    setResult(null);
    try {
      const response = await previewDocument(currentUser, input, request.signal);
      if (!stillCurrent()) return;
      setTreatment(response.proposed_plan.canonical_treatment);
      setSemantic(response.proposed_plan.semantic_indexing);
      setReview({ phase: "reviewed", revision: currentRevision, input, preview: response });
    } catch (failure) {
      if (!stillCurrent()) return;
      setReview({ phase: "draft" });
      setError({ phase: "preview", detail: (failure as Error).message });
    } finally {
      if (previewRequest.current === request) previewRequest.current = null;
    }
  }

  async function onConfirm() {
    if (!reviewed || reviewed.revision !== revision.current || !isWritableTenant() || submitLock.current) return;
    const { input, preview: { proposed_plan: proposedPlan } } = reviewed;
    submitLock.current = true;
    setError(null);
    setSubmitting(true);
    try {
      const overridden = treatment !== proposedPlan.canonical_treatment ||
        semantic !== proposedPlan.semantic_indexing;
      const result = await ingestDocument(currentUser, {
        ...input,
        ...(overridden
          ? { plan_override: { canonical_treatment: treatment, semantic_indexing: semantic } }
          : {}),
      });
      if (reviewed.revision !== revision.current || !isWritableTenant()) return;
      setResult({ title: input.title, result });
      setReview({ phase: "draft" });
      void loadUsers();
    } catch (failure) {
      if (reviewed.revision === revision.current && isWritableTenant()) {
        setError({ phase: "confirm", detail: (failure as Error).message });
      }
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  // The served label is the fallback: an archetype this client has no wording for degrades
  // to the service's English, never to a blank.
  const archetypeLabel = (key: string | null | undefined) => {
    const served = archetypes.find((a) => a.key === key)?.label ?? key ?? "";
    return key ? tOr(`enum.intakeArchetype.${key}.label`, served) : served;
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Step one: edit */}
      <section className="flex flex-col gap-4">
        <SectionRule no={1} title={t("ingest.document.step1")} />
        <TextField
          label={t("ingest.document.title.label")}
          value={title}
          onChange={(event) => changeTitle(event.target.value)}
          placeholder={t("ingest.document.title.placeholder")}
          disabled={!canEdit}
        />
        <FilePicker
          label={t("ingest.document.file.label")}
          hint={t("ingest.document.file.hint")}
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          file={file}
          onFile={(file) => void onFile(file)}
          error={fileError}
          disabled={!canEdit}
        />
        {reading && <p role="status" className="text-13 text-ink-2">{t("ingest.document.readingFile")}</p>}
        <TextArea
          label={t("ingest.document.body.label")}
          hint={t("ingest.document.body.hint")}
          value={text}
          onChange={(event) => changeText(event.target.value)}
          className="text-16 sm:text-14"
          autoRows
          maxRows={18}
          placeholder={t("ingest.document.body.placeholder")}
          disabled={!canEdit}
        />
        <Select
          label={t("ingest.document.archetype.label")}
          value={archetype}
          onChange={(next) => { setArchetype(next); invalidateReview(); }}
          disabled={!canEdit}
          options={[
            { value: AUTO, label: t("ingest.document.archetype.auto") },
            ...archetypes.map((a) => ({
              value: a.key,
              label: tOr(`enum.intakeArchetype.${a.key}.label`, a.label),
            })),
          ]}
        />
        {archetype === AUTO ? (
          <p className="text-12 text-ink-3">{t("ingest.document.archetype.autoHint")}</p>
        ) : (
          selectedArchetype && (
            <div className="flex flex-col gap-1 border-l-2 border-line-2 pl-3">
              <p className="text-13 text-ink-2">
                {tOr(
                  `enum.intakeArchetype.${selectedArchetype.key}.summary`,
                  selectedArchetype.summary,
                )}
              </p>
              {selectedArchetype.examples && (
                <p className="text-12 text-ink-3">
                  {t("ingest.document.archetype.examples", {
                    examples: tOr(
                      `enum.intakeArchetype.${selectedArchetype.key}.examples`,
                      selectedArchetype.examples,
                    ),
                  })}
                </p>
              )}
            </div>
          )
        )}
        <RadioGroup
          label="source_class"
          value={sourceClass}
          onChange={(next) => { setSourceClass(next); invalidateReview(); }}
          disabled={!canEdit}
          options={[
            {
              value: AUTO,
              label: t("ingest.document.sourceClass.auto"),
              description: t("ingest.document.sourceClass.autoHint"),
            },
            // One vocabulary, one set of words: the catalogue's chips, the galley's header
            // and this control all read `enum.sourceClass.*`. The raw value stays visible in
            // the description line, which is where the wire's own word belongs.
            {
              value: "workstream",
              label: tOr("enum.sourceClass.workstream", "workstream"),
              description: t("ingest.document.sourceClass.workstream"),
            },
            {
              value: "reference",
              label: tOr("enum.sourceClass.reference", "reference"),
              description: t("ingest.document.sourceClass.reference"),
            },
          ]}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            ref={previewButton}
            variant={reviewed ? "default" : "primary"}
            loading={previewing}
            disabled={!canPreview}
            onClick={() => void onPreview()}
          >
            {t("ingest.document.preview")}
          </Button>
          <div aria-live="polite" className="text-13 text-ink-2">
            {review.phase === "stale" && !readOnly && t("ingest.document.reviewStale")}
          </div>
        </div>
      </section>

      {/* Step two: preview → confirm */}
      {preview && reviewed && (
        <section aria-labelledby="document-intake-review" className="flex flex-col gap-4 border-t border-line pt-5">
          <header className="flex flex-col gap-1">
            <h2
              ref={reviewHeading}
              id="document-intake-review"
              tabIndex={-1}
              className="scroll-mt-[var(--masthead-height,3rem)] font-serif text-20 text-ink"
            >
              {t("ingest.document.review")}
            </h2>
            <p className="break-words text-14 font-medium text-ink-2">{reviewed.input.title}</p>
          </header>
          <p className="text-13 text-ink-2">
            {t("ingest.document.normalizedPrefix")}
            <Mono>{preview.normalized.block_count}</Mono>{" "}
            {t("ingest.document.blockNoun")} ·{" "}
            <Mono>{preview.normalized.char_count}</Mono>{" "}
            {t("ingest.document.charNoun")}
            {preview.proposed_archetype && (
              <>
                {" "}· {t("ingest.document.proposedArchetype")}{" "}
                <Mono>{archetypeLabel(preview.proposed_archetype)}</Mono>
              </>
            )}
          </p>
          {preview.normalized.section_tree.length > 0 && (
            <ul className="flex flex-col border-y border-line">
              {preview.normalized.section_tree.map((sec, i) => {
                const depth = Math.max(0, sec.path.length - 1);
                return (
                  <li
                    key={i}
                    className="flex items-baseline gap-3 border-b border-line py-1.5 last:border-b-0"
                    style={{ paddingLeft: `${depth * 16}px` }}
                  >
                    <span className="min-w-0 flex-1 truncate text-14 text-ink">
                      {sec.path[sec.path.length - 1] ?? t("ingest.document.preamble")}
                    </span>
                    <Mono className="shrink-0 text-12 text-ink-3">
                      b{sec.start_block}–b{sec.end_block} · {sec.block_count}
                    </Mono>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col gap-2">
            <p className="text-13 text-ink-2">
              {t("ingest.document.proposalPrefix")}canonical_treatment{" "}
              <Mono>{preview.proposed_plan.canonical_treatment}</Mono> · semantic_indexing{" "}
              <Mono>{preview.proposed_plan.semantic_indexing}</Mono>
            </p>
            <p className="text-13 leading-[1.75] text-ink-3">{preview.proposed_plan.rationale}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label={t("ingest.document.treatmentOverride")}
              value={treatment}
              onChange={setTreatment}
              disabled={!canEdit}
              options={TREATMENTS.map((option) => ({
                value: option,
                label:
                  option === preview.proposed_plan.canonical_treatment
                    ? t("ingest.document.proposedOption", { value: option })
                    : option,
              }))}
            />
            <Select
              label={t("ingest.document.semanticOverride")}
              value={semantic}
              onChange={setSemantic}
              disabled={!canEdit}
              options={SEMANTICS.map((option) => ({
                value: option,
                label:
                  option === preview.proposed_plan.semantic_indexing
                    ? t("ingest.document.proposedOption", { value: option })
                    : option,
              }))}
            />
          </div>
          <div>
            <Button
              variant="primary"
              loading={submitting}
              disabled={!canEdit}
              onClick={() => void onConfirm()}
            >
              {t("ingest.document.confirm")}
            </Button>
          </div>
        </section>
      )}

      {error && (
        <Callout tone="danger">
          <p className="font-medium text-ink">
            {t(error.phase === "preview" ? "ingest.document.previewFailed" : "ingest.document.failed")}
          </p>
          <p className="mt-1 break-words">{error.detail}</p>
        </Callout>
      )}
      {result && !readOnly && <DocumentResult receipt={result} />}
    </div>
  );
}
