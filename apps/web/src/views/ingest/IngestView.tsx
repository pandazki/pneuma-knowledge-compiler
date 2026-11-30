import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Braces, ChevronDown, FileText, MessageSquare, Plus, Trash2, UserRound } from "lucide-react";
import {
  getIntakeArchetypes,
  ingestDocument,
  importOfficialSource,
  previewDocument,
  type DocumentBody,
  type DocumentPreview,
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
import { Select } from "@/ui/Select";
import { TextArea } from "@/ui/TextArea";
import { TextField } from "@/ui/TextField";
import { PageHeader } from "@/components/PageHeader";
import "./IngestView.css";
import {
  useIntakeDraft,
  useIntakeDrafts,
  type DocumentDraft,
  type DocumentReceipt,
  type IntakeChoice,
} from "./intakeDrafts";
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

type IntakeSession = { currentUser: string; identityEpoch: number };

function canWriteIntake(session: IntakeSession) {
  const state = useApp.getState();
  return state.currentUser === session.currentUser && state.identityEpoch === session.identityEpoch &&
    state.view === "ingest" && state.lens === "owner" &&
    state.currentSnapshot == null && state.currentKbSnapshot == null;
}

export default function IngestView() {
  const t = useT();
  const currentUser = useApp((s) => s.currentUser);
  const identityEpoch = useApp((s) => s.identityEpoch);
  const profile = useApp((s) => s.currentProfile);
  const readOnly = useApp((s) => s.lens !== "owner" || s.currentSnapshot != null || s.currentKbSnapshot != null);
  if (!currentUser) {
    return <EmptyState icon={UserRound} title={t("ingest.noUser.title")} description={t("ingest.noUser.description")} />;
  }
  const destination = profile?.display_name || currentUser;
  return (
    <div className="intake-workspace">
      <PageHeader title={t("ingest.pageTitle")} description={t("ingest.destination", { name: destination })} />
      {readOnly
        ? <Callout tone="info" title={t("ingest.readOnly.title")}>{t("ingest.readOnly.body")}</Callout>
        : <IntakeWorkspace key={identityEpoch} currentUser={currentUser} identityEpoch={identityEpoch} />}
    </div>
  );
}

function IntakeWorkspace(session: IntakeSession) {
  const t = useT();
  const choice = useIntakeDrafts((state) => state.choice);
  const sending = useIntakeDrafts((state) => choice != null && Boolean(state.sending[choice]));
  const [visited, setVisited] = useState<IntakeChoice[]>(() => choice ? [choice] : []);
  const picker = useRef<HTMLDivElement>(null);
  const editors = useRef<HTMLDivElement>(null);
  const previous = useRef<IntakeChoice | null>(null);
  const changing = useRef(choice !== null);

  function choose(next: IntakeChoice) {
    if (!canWriteIntake(session)) return;
    changing.current = true;
    setVisited((items) => items.includes(next) ? items : [...items, next]);
    useIntakeDrafts.setState({ choice: next });
  }

  function chooseAgain() {
    if (!canWriteIntake(session)) return;
    previous.current = choice;
    changing.current = true;
    useIntakeDrafts.setState({ choice: null });
  }

  useEffect(() => {
    if (!changing.current) return;
    changing.current = false;
    if (choice) editors.current?.querySelector<HTMLElement>(".intake-editor:not([hidden]) h2")?.focus();
    else picker.current?.querySelector<HTMLElement>(`[data-intake-choice="${previous.current}"]`)?.focus();
  }, [choice]);

  const label = (kind: IntakeChoice) => {
    if (kind === "document") return t("ingest.tabs.document");
    if (kind === "owner") return t("ingest.tabs.owner");
    const option = OFFICIAL_SOURCE_OPTIONS.find((item) => item.kind === kind);
    return option ? t(option.labelKey) : kind;
  };

  function choiceButton(kind: IntakeChoice, description: string, icon: ReactNode) {
    return (
      <button
        key={kind}
        type="button"
        className="intake-choice"
        data-intake-choice={kind}
        onClick={() => choose(kind)}
      >
        <span className="intake-choice-icon" aria-hidden>{icon}</span>
        <span className="intake-choice-text">
          <strong>{label(kind)}</strong>
          <span>{description}</span>
          <IntakeDraftFlag kind={kind} />
        </span>
        <ArrowRight className="intake-choice-arrow" size={16} aria-hidden />
      </button>
    );
  }

  return (
    <>
      <div ref={picker} hidden={choice !== null} className="intake-picker">
        <section aria-labelledby="intake-choose-material">
          <h2 id="intake-choose-material">{t("ingest.choice.heading")}</h2>
          <div className="intake-direct-choices">
            {choiceButton("document", t("ingest.choice.document"), <FileText size={20} />)}
            {choiceButton("owner", t("ingest.choice.owner"), <MessageSquare size={20} />)}
          </div>
        </section>
        <section aria-labelledby="intake-choose-contract">
          <h2 id="intake-choose-contract">{t("ingest.choice.contracts")}</h2>
          <p className="intake-choice-note">{t("ingest.choice.contractsHint")}</p>
          <div className="intake-contract-choices">
            {OFFICIAL_SOURCE_OPTIONS.map((option) => choiceButton(option.kind, t(option.descriptionKey), <Braces size={17} />))}
          </div>
        </section>
      </div>
      <div ref={editors} hidden={choice === null} className="intake-editors">
        <div className="intake-back">
          <Button variant="ghost" size="sm" onClick={chooseAgain}>
            <ArrowLeft size={15} aria-hidden />{t("ingest.choice.change")}
          </Button>
        </div>
        {sending && <p role="status" className="text-13 text-ink-2">{t("ingest.action.sending")}</p>}
        {visited.map((kind) => {
          return (
            <div key={kind} className="intake-editor" hidden={choice !== kind}>
              {kind === "document" ? <DocumentTab session={session} />
                : kind === "owner" ? <OwnerStatementTab session={session} />
                : <OfficialSourceTab session={session} initialKind={kind} />}
            </div>
          );
        })}
      </div>
    </>
  );
}

function IntakeDraftFlag({ kind }: { kind: IntakeChoice }) {
  const t = useT();
  const dirty = useIntakeDrafts((state) => {
    const draft = state.drafts[kind];
    if (!draft || draft.receipt) return false;
    if ("turns" in draft) return draft.turns.some((turn) => turn.text.trim());
    if ("raw" in draft) return Boolean(draft.raw.trim());
    return Boolean(draft.title.trim() || draft.text.trim());
  });
  return dirty ? <span className="intake-draft">{t("ingest.choice.draft")}</span> : null;
}

function IntakeHeading({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return <header className="intake-heading">
    <h2 tabIndex={-1}>{title}</h2>
    {hint && <p>{hint}</p>}
    {children}
  </header>;
}

function restoreEditorFocus(trigger: HTMLElement) {
  const editor = trigger.closest(".intake-editor");
  requestAnimationFrame(() => editor?.querySelector<HTMLElement>("h2")?.focus());
}

function IntakeDetails({ title, children }: { title: string; children: ReactNode }) {
  return <details className="intake-details">
    <summary>{title}<ChevronDown size={15} aria-hidden /></summary>
    <div className="intake-details-body">{children}</div>
  </details>;
}

function OfficialImportResultCallout({ result }: { result: OfficialImportResult }) {
  const t = useT();
  const focusSource = useApp((s) => s.focusSource);
  const deduplicated = result.sources.filter((source) => source.deduplicated).length;
  const receipt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) receipt.current?.focus();
  }, []);
  return (
    <div ref={receipt} tabIndex={-1} role="status">
    <Callout
      tone="notice"
      title={t("ingest.official.result.title", { count: result.sources.length })}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <p>
          {t("ingest.label.contract")} <Mono>{result.contract_schema}</Mono>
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
    </div>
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
function OwnerStatementTab({ session }: { session: IntakeSession }) {
  const t = useT();
  const { currentUser, identityEpoch } = session;
  const loadUsers = useApp((s) => s.loadUsers);
  const {
    draft: { turns, receipt: result },
    update,
    sending: submitting,
    startSending,
    finishSending,
  } = useIntakeDraft("owner", identityEpoch, () => ({
    turns: [emptyOwnerTurn()],
    receipt: null,
  }));
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<Record<string, unknown> | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const canEdit = !submitting;
  useEffect(() => {
    if (reviewed) reviewHeading.current?.focus();
  }, [reviewed]);

  function patch(index: number, next: Partial<OwnerTurnDraft>) {
    update((draft) => ({
      turns: draft.turns.map((turn, i) => (i === index ? { ...turn, ...next } : turn)),
      receipt: null,
    }));
    setError(null);
  }

  function prepareReview() {
    if (!canWriteIntake(session)) return;
    setError(null);
    try {
      setReviewed(buildOwnerStatementPayload(
        turns,
        { ownerId: currentUser, dialogueId: mintDialogueId() },
        { t },
      ));
    } catch (caught) {
      setError((caught as Error).message);
    }
  }

  async function onImport() {
    if (!reviewed || !canWriteIntake(session) || !startSending()) return;
    setError(null);
    try {
      const receipt = await importOfficialSource(currentUser, reviewed);
      update({ receipt, turns: [emptyOwnerTurn()] });
      if (canWriteIntake(session)) {
        setReviewed(null);
        void loadUsers();
      }
    } catch (caught) {
      if (canWriteIntake(session)) setError((caught as Error).message);
    } finally {
      finishSending();
    }
  }

  const written = turns.filter((turn) => turn.text.trim().length > 0);
  // The contract's rule, asked here: a dialogue of steward turns alone is not the owner's
  // statement, and the service refuses it. Said before the round trip, not after it.
  const ownerSpoke = hasOwnerTurn(turns);

  return (
    <div className="flex flex-col gap-6">
      <IntakeHeading title={t("ingest.tabs.owner")} hint={t("ingest.choice.owner")} />

      {!reviewed && !result && <section className="flex flex-col gap-4">
        {turns.map((turn, index) => (
          <div key={index} className="intake-turn">
            <div className="intake-turn-heading">
              <strong>{t(turn.role === "owner" ? "ingest.owner.role.owner" : "ingest.owner.role.steward")}</strong>
              {turns.length > 1 && <span>{t("ingest.owner.turn", { index: index + 1 })}</span>}
            </div>
            <TextArea
              label={t("ingest.owner.text")}
              value={turn.text}
              onChange={(event) => patch(index, { text: event.target.value })}
              placeholder={t("ingest.owner.textPlaceholder")}
              rows={3}
              disabled={!canEdit}
            />
            <IntakeDetails title={t("ingest.owner.turnDetails")}>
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
              {turns.length > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canEdit}
                  aria-label={t("ingest.owner.removeTurn", { index: index + 1 })}
                  onClick={() => {
                    update((draft) => ({ turns: draft.turns.filter((_, i) => i !== index) }));
                    setError(null);
                  }}
                >
                  <Trash2 size={14} aria-hidden />
                </Button>
              )}
            </div>
            </IntakeDetails>
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="ghost"
            disabled={!canEdit}
            onClick={() => update((draft) => ({ turns: [...draft.turns, emptyOwnerTurn()] }))}
          >
            <Plus size={14} aria-hidden />
            {t("ingest.owner.addTurn")}
          </Button>
        </div>
        {turns.length > 1 && <p className="text-13 text-ink-2">{t("ingest.owner.orderNote")}</p>}
        {written.length > 0 && !ownerSpoke && (
          <p className="text-13 text-ink-2">{t("ingest.owner.error.noOwnerTurn")}</p>
        )}
        <IntakeDetails title={t("ingest.owner.how")}>
          <p className="text-13 text-ink-2">{t("ingest.owner.description")}</p>
        </IntakeDetails>
        <div className="intake-actions">
          <Button variant="primary" disabled={!canEdit || !ownerSpoke} onClick={prepareReview}>
            {t("ingest.action.review")}<ArrowRight size={15} aria-hidden />
          </Button>
        </div>
      </section>}

      {reviewed && !result && <section className="intake-review">
        <header><h2 ref={reviewHeading} tabIndex={-1}>{t("ingest.review.heading")}</h2>
          <p>{t("ingest.owner.summary", { count: written.length, first: written[0]?.saidAt ?? "" })}</p>
        </header>
        <ol className="intake-statement-review">
          {written.map((turn, index) => <li key={index}>
            <strong>{t(turn.role === "owner" ? "ingest.owner.role.owner" : "ingest.owner.role.steward")}</strong>
            <p>{turn.text}</p>
          </li>)}
        </ol>
        <div className="intake-actions">
          <Button variant="primary" loading={submitting} disabled={!canEdit} onClick={() => void onImport()}>
            {t("ingest.owner.submit")}
          </Button>
          <Button variant="ghost" disabled={submitting} onClick={(event) => { restoreEditorFocus(event.currentTarget); setReviewed(null); setError(null); }}>{t("ingest.action.edit")}</Button>
        </div>
      </section>}
      {result && <>
        <OfficialImportResultCallout result={result} />
        <div><Button onClick={() => update({ receipt: null })}>{t("ingest.action.another")}</Button></div>
      </>}
      {error && (
        <Callout tone="danger" title={t("ingest.owner.failed")}>
          <Mono className="break-all">{error}</Mono>
        </Callout>
      )}
    </div>
  );
}

/* ------------------------------------------ The official JSON contracts */

function OfficialSourceTab({ session, initialKind }: {
  session: IntakeSession;
  initialKind: OfficialSourceKind;
}) {
  const t = useT();
  const { currentUser, identityEpoch } = session;
  const loadUsers = useApp((s) => s.loadUsers);
  const {
    draft: { kind, raw, file, receipt: result },
    update,
    sending: submitting,
    startSending,
    finishSending,
  } = useIntakeDraft(initialKind, identityEpoch, () => ({
    kind: initialKind, raw: "", file: null, receipt: null,
  }));
  const [payload, setPayload] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<OfficialSourceSummary | null>(null);
  const fileRead = useRef<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A preflight rejection and a failed import land in the same callout, so the stage that set
  // the error also picks the title — "preflight failed" must not be printed over an import.
  const [errorStage, setErrorStage] = useState<"preflight" | "import">("import");

  const selected = OFFICIAL_SOURCE_OPTIONS.find((option) => option.kind === kind)!;
  const canEdit = !submitting;
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (summary) reviewHeading.current?.focus();
  }, [summary]);

  function resetPreview() {
    setPayload(null);
    setSummary(null);
    setError(null);
  }

  useEffect(() => () => { fileRead.current = null; }, []);

  function setSourceText(value: string) {
    fileRead.current = null;
    setReading(null);
    setFileError(null);
    update({ raw: value, file: null, receipt: null });
    resetPreview();
  }

  async function onFile(next: File | null) {
    if (!canWriteIntake(session) || submitting) return;
    setSourceText("");
    if (!next) return;
    fileRead.current = next;
    setReading(next);
    try {
      const content = await next.text();
      if (fileRead.current !== next || !canWriteIntake(session)) return;
      const parsed = JSON.parse(content) as unknown;
      const detected = detectOfficialSourceKind(parsed);
      update({ kind: detected ?? kind, raw: JSON.stringify(parsed, null, 2), file: next });
    } catch (caught) {
      if (fileRead.current !== next || !canWriteIntake(session)) return;
      setFileError(t("ingest.official.fileFailed", { detail: (caught as Error).message }));
    } finally {
      if (fileRead.current === next) {
        fileRead.current = null;
        setReading(null);
      }
    }
  }

  function onPreflight() {
    if (!canWriteIntake(session) || fileRead.current || submitting) return;
    setError(null);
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
    if (!payload || reading || !canWriteIntake(session) || !startSending()) return;
    setError(null);
    try {
      const receipt = await importOfficialSource(currentUser, payload);
      update({ raw: "", file: null, receipt });
      if (canWriteIntake(session)) {
        setPayload(null);
        setSummary(null);
        void loadUsers();
      }
    } catch (caught) {
      if (canWriteIntake(session)) {
        setErrorStage("import");
        setError((caught as Error).message);
      }
    } finally {
      finishSending();
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <IntakeHeading title={t(selected.labelKey)} hint={t(selected.descriptionKey)}>
        <span className="intake-file-meta"><Mono>{selected.schema}</Mono><span>{selected.provider}</span></span>
      </IntakeHeading>

      {!summary && !result && <section className="flex flex-col gap-4">
        <FilePicker
          label={t("ingest.official.file.label")}
          hint={t("ingest.official.file.hint")}
          accept=".json,application/json"
          error={fileError}
          file={reading ?? file}
          onFile={(next) => void onFile(next)}
          disabled={!canEdit}
        />
        {reading && <p role="status" className="text-13 text-ink-2">{t("ingest.document.readingFile")}</p>}
        <TextArea
          label={t("ingest.label.json")}
          hint={t("ingest.official.contract.hint")}
          value={raw}
          onChange={(event) => setSourceText(event.target.value)}
          className="font-mono text-13 leading-[1.65]"
          rows={14}
          placeholder={`{\n  "schema": "${selected.schema}",\n  …\n}`}
          disabled={!canEdit}
        />
        <IntakeDetails title={t("ingest.official.formatDetails")}>
          <p className="text-13 text-ink-2">{t("ingest.official.citationLabel", { unit: t(selected.citationUnitKey) })}</p>
          <Button size="sm" variant="ghost" disabled={!canEdit}
            onClick={() => setSourceText(officialSourceTemplate(kind, { t }))}>
            <Braces size={14} aria-hidden />{t("ingest.official.loadSample")}
          </Button>
        </IntakeDetails>
        <div className="intake-actions">
          <Button
            variant="primary"
            disabled={!canEdit || Boolean(reading) || !raw.trim()}
            onClick={onPreflight}
          >
            {t("ingest.action.review")}<ArrowRight size={15} aria-hidden />
          </Button>
        </div>
      </section>}

      {summary && payload && !result && (
        <section className="intake-review">
          <header><h2 ref={reviewHeading} tabIndex={-1}>{t("ingest.review.heading")}</h2></header>
          <div className="border-y border-line py-3">
            <p className="text-16 font-medium text-ink">{summary.title}</p>
            <p className="mt-1 text-13 text-ink-2">
              {t("ingest.label.provider")} <Mono>{summary.provider}</Mono> ·{" "}
              <Mono>{summary.itemCount}</Mono> {summary.itemLabel}
            </p>
            <p className="mt-2 text-12 leading-[1.7] text-ink-3">
              {t("ingest.official.confirmNote")}
            </p>
          </div>
          <div className="intake-actions">
            <Button
              variant="primary"
              loading={submitting}
              disabled={submitting}
              onClick={() => void onImport()}
            >
              {t("ingest.official.submit", { kind: t(selected.labelKey) })}
            </Button>
            <Button variant="ghost" disabled={submitting} onClick={(event) => { restoreEditorFocus(event.currentTarget); resetPreview(); }}>{t("ingest.action.edit")}</Button>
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
      {result && <>
        <OfficialImportResultCallout result={result} />
        <div><Button onClick={() => update({ kind: initialKind, receipt: null })}>{t("ingest.action.another")}</Button></div>
      </>}
    </div>
  );
}

function DocumentResult({ receipt }: { receipt: DocumentReceipt }) {
  const t = useT();
  const focusSource = useApp((s) => s.focusSource);
  const { title, result } = receipt;
  const tOr = useTOr();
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
        <span>{tOr(`ingest.plan.canonical.${result.intake_plan.canonical_treatment}`, result.intake_plan.canonical_treatment)}</span>
        <span>{tOr(`ingest.plan.semantic.${result.intake_plan.semantic_indexing}`, result.intake_plan.semantic_indexing)}</span>
      </p>
      <p className="text-13 leading-relaxed text-ink-2">{result.intake_plan.rationale}</p>
    </section>
  );
}

/* ----------------------------------------------------------- The document tab */

type DocumentReview =
  | { phase: "draft" | "stale" | "previewing" }
  | { phase: "reviewed"; revision: number; input: DocumentBody; preview: DocumentPreview };

function emptyDocument(): DocumentDraft {
  return { title: "", text: "", file: null, archetype: AUTO, sourceClass: AUTO, receipt: null };
}

function DocumentTab({ session }: { session: IntakeSession }) {
  const { currentUser, identityEpoch } = session;
  const t = useT();
  const tOr = useTOr();
  const loadUsers = useApp((s) => s.loadUsers);
  const {
    draft: { title, text, file, archetype, sourceClass, receipt: result },
    update,
    sending: submitting,
    startSending,
    finishSending,
  } = useIntakeDraft("document", identityEpoch, emptyDocument);
  const [reading, setReading] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [archetypes, setArchetypes] = useState<IntakeArchetype[]>([]);
  const [review, setReview] = useState<DocumentReview>({ phase: "draft" });
  const [treatment, setTreatment] = useState("full");
  const [semantic, setSemantic] = useState("full");
  const [error, setError] = useState<{ phase: "preview" | "confirm"; detail: string } | null>(null);

  const revision = useRef(0);
  const previewRequest = useRef<AbortController | null>(null);
  const pendingFile = useRef<{ titleEdited: boolean } | null>(null);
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
  }, []);

  function cancelPendingFile() {
    if (!pendingFile.current) return;
    pendingFile.current = null;
    setReading(null);
  }

  const canEdit = !submitting;
  const previewing = review.phase === "previewing";
  const canPreview = !!title.trim() && !!text.trim() && canEdit && !reading && !previewing;
  const reviewed = review.phase === "reviewed" ? review : null;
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
    return canWriteIntake(session);
  }

  function changeTitle(next: string) {
    if (pendingFile.current) pendingFile.current.titleEdited = true;
    update({ title: next });
    invalidateReview();
  }

  function changeText(next: string) {
    cancelPendingFile();
    setFileError(null);
    update({ text: next });
    invalidateReview();
  }

  async function onFile(next: File | null) {
    if (!isWritableTenant() || submitting) return;
    invalidateReview();
    setFileError(null);
    update({ file: null });
    const request = next ? { titleEdited: false } : null;
    pendingFile.current = request;
    setReading(next);
    if (!next || !request) return;

    try {
      const content = await next.text();
      if (pendingFile.current !== request || !isWritableTenant()) return;
      update((draft) => ({
        text: content,
        file: next,
        title: request.titleEdited || draft.title.trim()
          ? draft.title : next.name.replace(/\.(md|markdown|txt)$/i, ""),
      }));
    } catch (failure) {
      if (pendingFile.current === request && isWritableTenant()) {
        setFileError(t("ingest.document.fileFailed", { detail: (failure as Error).message }));
      }
    } finally {
      if (pendingFile.current === request) {
        pendingFile.current = null;
        setReading(null);
      }
    }
  }

  async function onPreview() {
    if (!canPreview || !isWritableTenant() || pendingFile.current || previewRequest.current) return;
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
    if (!reviewed || reviewed.revision !== revision.current || !isWritableTenant() || !startSending()) return;
    const { input, preview: { proposed_plan: proposedPlan } } = reviewed;
    setError(null);
    try {
      const overridden = treatment !== proposedPlan.canonical_treatment ||
        semantic !== proposedPlan.semantic_indexing;
      const result = await ingestDocument(currentUser, {
        ...input,
        ...(overridden
          ? { plan_override: { canonical_treatment: treatment, semantic_indexing: semantic } }
          : {}),
      });
      update({ ...emptyDocument(), receipt: { title: input.title, result } });
      if (isWritableTenant()) {
        setReview({ phase: "draft" });
        void loadUsers();
      }
    } catch (failure) {
      if (reviewed.revision === revision.current && isWritableTenant()) {
        setError({ phase: "confirm", detail: (failure as Error).message });
      }
    } finally {
      finishSending();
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
      <IntakeHeading title={t("ingest.tabs.document")} hint={t("ingest.choice.document")} />
      {!reviewed && !result && <section className="flex flex-col gap-4">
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
          file={reading ?? file}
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
        <IntakeDetails title={t("ingest.document.policy")}>
        <Select
          label={t("ingest.document.archetype.label")}
          value={archetype}
          onChange={(next) => { update({ archetype: next }); invalidateReview(); }}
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
          label={t("ingest.document.sourceClass.label")}
          value={sourceClass}
          onChange={(next) => { update({ sourceClass: next }); invalidateReview(); }}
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
        </IntakeDetails>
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
            {review.phase === "stale" && t("ingest.document.reviewStale")}
          </div>
        </div>
      </section>}

      {/* Step two: preview → confirm */}
      {preview && reviewed && !result && (
        <section aria-labelledby="document-intake-review" className="intake-review">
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
            <IntakeDetails title={t("ingest.document.structure")}>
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
            </IntakeDetails>
          )}
          <dl className="intake-review-facts">
            <div><dt>{t("ingest.document.treatmentOverride")}</dt><dd>{tOr(`ingest.plan.canonical.${treatment}`, treatment)}</dd></div>
            <div><dt>{t("ingest.document.semanticOverride")}</dt><dd>{tOr(`ingest.plan.semantic.${semantic}`, semantic)}</dd></div>
          </dl>
          <IntakeDetails title={t("ingest.document.policyAdjust")}>
          <p className="text-13 leading-[1.75] text-ink-2">{preview.proposed_plan.rationale}</p>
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
                    ? t("ingest.document.proposedOption", { value: tOr(`ingest.plan.canonical.${option}`, option) })
                    : tOr(`ingest.plan.canonical.${option}`, option),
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
                    ? t("ingest.document.proposedOption", { value: tOr(`ingest.plan.semantic.${option}`, option) })
                    : tOr(`ingest.plan.semantic.${option}`, option),
              }))}
            />
          </div>
          </IntakeDetails>
          <div className="intake-actions">
            <Button
              variant="primary"
              loading={submitting}
              disabled={!canEdit}
              onClick={() => void onConfirm()}
            >
              {t("ingest.document.confirm")}
            </Button>
            <Button variant="ghost" disabled={submitting} onClick={(event) => { restoreEditorFocus(event.currentTarget); invalidateReview(); }}>{t("ingest.action.edit")}</Button>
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
      {result && <>
        <DocumentResult receipt={result} />
        <div><Button onClick={() => update({ receipt: null })}>{t("ingest.action.another")}</Button></div>
      </>}
    </div>
  );
}
