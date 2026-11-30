/**
 * Types for the public canonical projection returned by pneuma_knowledge_service.dataset.
 * The UI reads this schema rather than reaching into a workspace's internal storage.
 *
 * Fields are defensively optional: the viewer tolerates deviations between the doc
 * schema and a given exporter version (see README "schema deviations").
 */

export type FlagKind = "disputed" | "open_question" | "inferred" | string;

export type ConsultationState = "unanswered" | "answered";

export type RedactionState = "included" | "snippet" | "withheld" | string;

export interface Citation {
  source_id: string;
  /**
   * schema_version 2 exporter always emits from/to/snippet/redaction_state. Kept
   * required so call sites need not re-guard; the loader is tolerant of
   * older exports that omit them (they parse as undefined and the UI degrades).
   */
  from: number;
  to: number;
  snippet: string;
  redaction_state: RedactionState;
}

export interface Claim {
  anchor: string | null;
  kind: "paragraph" | "list_item" | string;
  /** CLEAN display prose (schema v2 strips machinery + list marker), ready to render. */
  text: string;
  /** original block markdown with machinery intact, for audit / round-trip (schema v2). */
  raw_text?: string;
  citations: Citation[];
  flags: FlagKind[];
  /** rationales parsed from inline marks (schema v2); may be {} / absent. */
  notes?: { disputed?: string; open_question?: string };
}

export interface DocumentRecord {
  document_id: string | null;
  path: string;
  title: string;
  frontmatter: Record<string, unknown>;
  body: string;
  claims: Claim[];
  /**
   * Whether this document is in the archive. Derived by the service from the ONE thing that
   * carries the state — the `archive/` path prefix (docs/design/archive.md §2.1) — and
   * shipped on the record so a client need not re-derive it. `lib/archive.ts` derives it the
   * same way for a projection that predates the field, which is why nothing branches on this
   * alone.
   */
  archived?: boolean;
}

/**
 * One skill-declared claim-prefix label (dataset meta / GET /skill `claim_labels`). The
 * skill owns this vocabulary; the UI implements a generic render mechanism and hardcodes
 * no specific word. `label` is the bare literal prefix (no 【】 brackets); `tier` is the
 * presentation-weight hint the badge maps to a visual step.
 */
export interface ClaimLabel {
  label: string;
  name: string;
  description: string;
  tier: "solid" | "outline" | "muted" | string;
}

export interface DocumentsFile {
  schema_version: number;
  documents: DocumentRecord[];
}

export interface DomainInfo {
  domain_id: string;
  skill_version: number | null;
  ontology: string[];
}

export interface WorkspaceFile {
  schema_version: number;
  workspace_id: string;
  export_policy: "redacted" | "full" | string;
  domains: DomainInfo[];
}

export interface GraphNode {
  id: string;
  type: string | null;
  path: string;
  title: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: "link" | "relationship" | "merge" | string;
}

export interface GraphFile {
  schema_version: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Snapshot {
  source_id: string;
  source_type: string;
  captured_at: string;
  checksum: string;
  // Additive source metadata: all optional so older exported projections still open.
  source_class?: string;
  source_uri?: string;
  consumed_by?: string | null;
  material_document_id?: string | null;
}

export interface JobRecord {
  job_id: string;
  status: "compiled" | "failed" | "running" | string;
  patch_id: string | null;
  ts: string | null;
}

export interface SidecarClaimRef {
  type?:
    | "claim_added"
    | "claim_revised"
    | "claim_superseded"
    // The document's overview region was rewritten whole. Its unit is the document, so
    // this is the one kind that carries no anchor.
    | "overview_rewritten"
    | string;
  supersedes?: string | null;
  path?: string;
  anchor?: { document_id?: string; anchor?: string };
  flags?: FlagKind[];
  note?: string;
  before?: string | null;
  after?: string;
}

/**
 * A patch escalation as it actually appears in exported timeline.json. The label
 * field varies by producer (`reason` / `trigger` / `category` / `policy`) and the
 * body field varies too (`note` / `detail` / `question`); the viewer must read all
 * of them (see escalationText) rather than a single guessed pair — the previous
 * `policy`/`question`-only shape rendered blank rows for every real dataset
 * (fable F14). `anchor` is a string in some exports, an object in others.
 */
export interface Escalation {
  reason?: string;
  trigger?: string;
  category?: string;
  policy?: string;
  note?: string;
  detail?: string;
  question?: string;
  document_id?: string;
  source_id?: string;
  blocks?: string;
  anchor?: string | { document_id?: string; anchor?: string };
}

export interface Lineage {
  model?: string;
  provider?: string;
  tokens?: number;
  driver?: string;
  producer?: string;
}

export interface PatchRecord {
  patch_id: string;
  job_id: string | null;
  ts: string | null;
  base_commit: string | null;
  changed_paths: string[];
  /**
   * schema_version 2: stable-id interlink between a patch and the documents it
   * touched. Preferred over changed_paths for cross-view jumps.
   * changed_paths is retained for display / back-compat.
   */
  documents?: {
    document_id: string;
    path: string;
    change_type: "created" | "modified";
  }[];
  sources_consumed: string[];
  skill_version: number | null;
  effort: string | null;
  /** Derived narration generated from the patch's claim events (brief_enabled). */
  brief?: string | null;
  claims: SidecarClaimRef[];
  escalations: Escalation[];
  merges: unknown[];
  flag_counts: Record<string, number>;
  lineage: Lineage;
}

export interface BundleVersion {
  tag: string;
  version: number | null;
  ts: string | null;
}

export interface TimelineFile {
  schema_version: number;
  snapshots: Snapshot[];
  jobs: JobRecord[];
  patches: PatchRecord[];
  bundle_versions: BundleVersion[];
}

export interface JournalEvent {
  event_id: string;
  ts: string;
  job_id: string | null;
  patch_id: string | null;
  type: string;
  payload: Record<string, unknown>;
}

/**
 * user_id profile (GET /v1/users/{id}/profile). The backend deterministically
 * SYNTHESIZES a profile for any id (unknown ids never 404), so every user_id —
 * including a brand-new one — resolves to a full UserProfile. `source` marks its
 * origin ("mock" today). Note the returned `user_id` may be a NORMALIZED form
 * of the requested id, so never key staleness on it.
 */
export interface UserProfile {
  user_id: string;
  display_name: string;
  avatar: { initial: string; color: string };
  gender: string | null;
  birth_year: number | null;
  locale: {
    city: string | null;
    country: string | null;
    timezone: string | null;
    language: string | null;
  };
  /** core onboarding field; when "other", read `industry_other`. */
  industry: string;
  industry_other: string | null;
  /** core onboarding field; when "other", read `role_other`. */
  role: string;
  role_other: string | null;
  /** core onboarding field — one of 6 seniority tiers; drives the AI answer style. */
  level: string;
  /** human description of the AI answer style implied by `level`. */
  level_style: string;
  occupation: string | null;
  bio: string | null;
  interests: string[];
  workspace: {
    operating_mode: string | null;
    primary_stack: string | null;
    automation_level: string | null;
    active_since: string | null;
  };
  preferences: {
    response_language: string | null;
    units: string | null;
    privacy_level: string | null;
  };
  joined_at: string | null;
  source: string;
}

/** The full parsed dataset the viewer operates on. */
export interface Dataset {
  workspace: WorkspaceFile;
  documents: DocumentsFile;
  graph: GraphFile;
  timeline: TimelineFile;
  journal: JournalEvent[];
  /**
   * The effective skill's claim-prefix vocabulary (§5 strong/medium/weak), carried in the
   * dataset top-level meta so the dataset-driven views can lift a literal 【…】 prefix into a
   * badge without a second request. When absent, prose is unchanged and no badge is shown.
   */
  claimLabels?: ClaimLabel[];
}

/** A cross-view jump target. All views resolve selection through these stable ids. */
export type Selection =
  | { kind: "document"; id: string }
  | { kind: "node"; id: string }
  | { kind: "patch"; id: string }
  | { kind: "job"; id: string }
  | { kind: "snapshot"; id: string }
  | { kind: "claim"; documentId: string; anchor: string }
  // A source's original text, optionally focused on an inclusive block span.
  | { kind: "source"; id: string; block?: number; blockEnd?: number }
  | { kind: "evolve-task"; id: string }
  | { kind: "consultation"; id: string }
  | null;

/**
 * Who is asking, as far as the RECORD is concerned — it changes nothing about the answer.
 * `silent` leaves no trace at all (the service's own default, so a caller written before the
 * field existed is already a silent visitor), `audit` writes one consultation record, and
 * `business` writes it and lets it count toward what the library is seen to be used for.
 *
 * It lives here rather than beside the store because both the API client and the store need
 * it, and the client may not import the store.
 */
export type VisitorClass = "silent" | "audit" | "business";

export type ViewName =
  // the machine this console is served from — a personal edition's health page. Routable
  // always, listed in the contents only when `GET /home/status` answered
  // (docs/design/single-machine-edition.md §4.12); on a project deployment it says so.
  | "home"
  // open-source system map + deterministic demo journey
  | "overview"
  // pneuma-knowledge user product profile
  | "profile"
  // M2 pneuma-knowledge live API panels
  | "sources"
  | "ingest"
  | "recall"
  // M4 briefing Q&A panel
  | "ask"
  // Live Context: takes workstream fragments live and folds in citable knowledge
  // (SSE and WS, two transports)
  | "live_context"
  // the Steward view: one conversation with the coding agent that compiles this library,
  // and every command it runs, as it runs it (docs/design/coding-agent-mode.md §5.6)
  | "attention"
  | "steward"
  // the use side: every answer this library gave, and the ledger derived from them
  | "consultations"
  // canonical/derived views (light up once the user has compiled canonical)
  | "library"
  | "process"
  | "history"
  // the check: the page-level findings an insider can see against the contract, and the
  // Steward round that repairs them
  | "review"
  // the structure lens: an outside, model-free reading of the whole library's shape
  | "lens"
  // schema-evolve review + the tailored-skill surface
  | "evolve"
  // engine console: the compilation lifecycle as a navigable, editable pipeline map
  | "engine_console"
  // hidden route: the primitives state-matrix page (acceptance shots; not in contents)
  | "components";
