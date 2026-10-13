"""Service settings — 12-factor, all via environment (architecture.md §1, §5).

Env prefix: PNEUMA_KNOWLEDGE_. e.g. PNEUMA_KNOWLEDGE_PG_DSN, PNEUMA_KNOWLEDGE_QDRANT_URL.

One optional layer sits between environment and default: the engine directory
(`PNEUMA_KNOWLEDGE_ENGINE_DIR`, architecture.md §11). Its strategy files supply the values
the process environment does not state — see `get_settings` at the bottom of this file, and
`engine/resolve.py` for the precedence rule and why it is that way round.
"""

from __future__ import annotations

import os
from typing import Literal

from pneuma_knowledge_core.domain.pricing import parse_model_pricing
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

#: The reasoning efforts a coding-agent harness accepts, in the harness's own spelling —
#: Codex's set, which is the only shipped harness whose CLI takes one. Empty is NOT a member:
#: it is the absence of a choice ("whatever the harness defaults to"), not a value. Stated
#: once and imported by every face that offers the choice, so a knob the service would refuse
#: cannot be accepted somewhere else and land as a launch that dies in argv.
AGENT_REASONING_EFFORTS: tuple[str, ...] = ("minimal", "low", "medium", "high", "xhigh")


class Settings(BaseSettings):
    # extra="ignore": a 12-factor service must tolerate unrelated env / .env vars
    # (deploy secrets, other services' keys) rather than crash on the first stray key.
    # `populate_by_name` is about the two UNPREFIXED credentials below. They carry a
    # `validation_alias` so the environment spells them the way every other tool on the machine
    # does (`OPENROUTER_API_KEY`), and an alias without this flag makes the FIELD NAME stop
    # working: `Settings(openai_api_key="sk-…")` silently produced a keyless deployment, which
    # is the worst shape a configuration bug can take — it looks configured and answers 503.
    model_config = SettingsConfigDict(
        env_prefix="PNEUMA_KNOWLEDGE_", env_file=".env", extra="ignore", populate_by_name=True
    )

    # How loud this deployment's own loggers are — `pneuma_knowledge_service`, and any logger
    # an application standing over the library adds when it starts the engine. Configured
    # once where the engine process is assembled (`engine_process.configure_logging`) and
    # nowhere else: before that, a worker's
    # `log.info("round finished: exit …")` went to a root logger nobody had configured, so
    # the engine log held uvicorn's requests and the `print()`ed lines and NOTHING about what
    # the compile worker was doing. An unknown name reads as INFO rather than raising; a log
    # level is not a thing worth refusing to start over.
    log_level: str = "INFO"

    pg_dsn: str = "postgresql://pneuma_knowledge:pneuma_knowledge@localhost:15432/pneuma_knowledge"
    qdrant_url: str = "http://localhost:16333"
    # The Qdrant collection holding L2 chunk vectors. A single collection has one fixed
    # vector dim, so the test suite (fake:384) must NOT share the app's collection when the
    # app runs a real embedding of a different dim — tests set PNEUMA_KNOWLEDGE_QDRANT_COLLECTION to an
    # isolated name (see tests/conftest.py).
    qdrant_collection: str = "pneuma_knowledge_chunks"
    # How many points one Qdrant write request carries, and how long any one request may
    # take. Both are about the same failure: a source's whole L2 went out as ONE
    # `upsert(wait=True)` against a client whose library default timeout is five seconds,
    # the read died mid-response (`httpx.ReadError`), and the third such interruption failed
    # the episodes job. Bounded batches and a real timeout make a large window a series of
    # writes that finish rather than one that cannot. Point ids are deterministic, so a
    # retried batch overwrites itself and partial progress is safe.
    qdrant_upsert_batch: int = 256
    qdrant_timeout_s: float = 60.0
    meili_url: str = "http://localhost:17700"
    # Matches the compose default (docker-compose.yml MEILI_MASTER_KEY fallback);
    # override via PNEUMA_KNOWLEDGE_MEILI_KEY in any real deployment.
    meili_key: str = "masterKey_change_me"

    # Private L0 image storage. RustFS is the shipped local S3-compatible service; the
    # adapter itself only speaks S3 and can point at any compatible deployment. Objects
    # are never public: the API authorizes a source/block/image tuple and proxies bytes.
    media_s3_endpoint_url: str = "http://localhost:19000"
    media_s3_access_key: str = "pneuma_media_dev"
    media_s3_secret_key: str = "pneuma_media_dev_secret_change_me"
    media_s3_bucket: str = "pneuma-media"
    media_s3_region: str = "us-east-1"
    media_max_image_bytes: int = 20 * 1024 * 1024
    # `caption` sends only labelled derived text, `native` sends that text plus actual
    # image content blocks, and `auto` trusts the active LangChain model profile. Unknown
    # profiles fall back to caption rather than pretending a text request used vision.
    compile_image_mode: Literal["auto", "caption", "native"] = "auto"
    # Wall-clock budget for ONE model call inside a compile job (the tool loop, its repair
    # round, and the post-compile brief). Distinct from `llm_timeout`, which is the HTTP
    # request guardrail handed to the provider client: a provider connection once hung for
    # 23 minutes with the job stuck `claimed`, and orphan reclaim only runs on worker
    # restart. This bound sits above the client, so a hang the client never notices still
    # completes the job as failed with a stated reason and leaves canonical untouched.
    # Generous on purpose — the guard is against hangs, not latency. 0 = no timeout.
    compile_call_timeout: int = 600

    # The absolute ceiling on the tool calls ONE round of a compile may spend — the first
    # round and its repair round alike. 0 (the default) does NOT mean unbounded: it means the
    # framework derives the number from the material, `max(40, 3 x sources)` (core
    # compile/runner.py:first_round_budget), because a first round must be able to read every
    # supplied source and append at least twice per source. A fixed 40 cut a 36-source day
    # group mid-append on a real rebuild and cost 14 day groups (156 sources) their place in
    # the library. Set it only to state an absolute number; it is then used as given.
    compile_max_tool_calls: int = 0

    # How long an OPEN compile draft may go quiet before the queue's self-heal treats it as
    # abandoned (seconds). A draft is written by every `pkc draft` command an agent runs, so
    # `updated_at` is the liveness signal for a round a person is actually driving; six hours
    # is long enough to cover an interrupted afternoon and short enough that a forgotten round
    # does not hold a user's queue overnight. Past it the draft is deleted and its job
    # requeued — the same outcome a worker killed mid-job gets, and never a canonical write:
    # an unfinished round wrote nothing. 0 disables idle-draft protection; a live worker's
    # launch lease still protects its round independently of the draft timestamp.
    compile_draft_ttl: int = 6 * 60 * 60

    # How long a PENDING RECALL HANDOFF survives before the same startup self-heal deletes it
    # (seconds). `pkc recall --evidence` hands the fast lane's assembled context to the
    # Steward and records the hand-over — question, instant, library ref, evidence manifest —
    # so that `pkc consult answer` can turn it into a consultation later. A day is long
    # enough for a Steward to come back after a night and short enough that a question nobody
    # answered does not accumulate forever; past it the row is gone and the question simply
    # left no consultation, which is what actually happened. 0 disables the sweep, and the
    # rows then live until they are answered or deleted by hand.
    recall_handoff_ttl: int = 24 * 60 * 60

    # How often the worker applies its own startup self-heal while it runs (seconds). The
    # sweep is the one the worker does before its first drain — `requeue_claimed_jobs` with
    # its lease and lock rules — minus the claims this process is running right now.
    #
    # It exists because a claim used to outlive anything that went wrong between claiming a
    # job and completing it: an outage recovery that could not name the in-flight job put
    # nothing back, the row stayed `claimed`, and its lane was blocked until somebody
    # restarted the engine — 542 jobs pending for half an hour, live. A minute is short
    # enough that nobody has to notice and long enough that the sweep is free. 0 turns it
    # off, and the self-heal is again only what a process start does.
    #
    # It inherits the startup sweep's blast radius exactly: two engines on one Postgres must
    # state `WORKER_TENANTS`, as they already must for the sweep this repeats — a neighbour's
    # claimed job is that engine's work in flight, and nothing on the row says so.
    worker_selfheal_s: float = 60.0

    # WHICH tenants this worker is allowed to drain, comma-separated. Empty (the default)
    # means every tenant — one worker over one stack, exactly as it has always behaved.
    #
    # It exists because one Postgres can carry more than one library, and a library IS a
    # tenant (docs/design/single-machine-edition.md §11.7): each library's engine process
    # registers its own compile contract, so a worker that claimed another library's job
    # would compile that knowledge under the wrong contract. The restriction lives in the
    # claim query itself rather than in a claim-then-release: putting a job back would
    # already have spent that tenant's single in-flight slot, and everything queued behind
    # it would wait on a round this process is never going to run. The startup self-heal is
    # narrowed the same way — another engine's claimed job is that engine's work in flight,
    # not an orphan of this one.
    worker_tenants: str = ""

    # WHICH coding agent is typing the `pkc draft` commands, when one is. Set by whoever
    # launched the session — the unattended launcher, or the console's bridge — and left
    # empty by an Owner who opened a terminal themselves; the job record then says `agent`
    # rather than naming a harness it cannot verify. It is a label on what happened, never a
    # switch: what a deployment RUNS on is `llm_model_compile: agent:<backend>`, and this
    # field decides nothing about it.
    executor_backend: str = ""

    # ── the unattended posture (docs/design/coding-agent-mode.md §8, §9) ──────────────────
    #
    # Four knobs, all of them about a coding agent the FRAMEWORK launches. None of them
    # applies when the Owner drives the harness themselves: there the skill is the launcher.

    # Probe the configured compile backend when the stack starts. A harness that is installed
    # but not logged in drops into an interactive flow and waits forever, so "is it live" is a
    # question a deployment must answer before it queues work, not on the first compile. The
    # probe is liveness, never a version comparison (ruling 9). Off is for tests and CI, where
    # the binary is a fake on PATH and a login is not a thing that exists.
    agent_probe_on_start: bool = True

    # How many times the unattended launcher may relaunch a round INSIDE ONE JOB when the
    # harness refused with a RATE LIMIT — and only that. Rapid attempts, seconds apart, inside
    # the launch this job already paid for; a model at capacity is spaced wider (15 s, 30 s,
    # 60 s), because capacity returns in seconds-to-minutes and a relaunch inside that window
    # is wasted. 0 means one attempt and no backoff.
    #
    # It is NOT how many times a job comes back. That is one rule now and it has no knob:
    # every failure that is not provably hopeless puts the job back to `queued` behind
    # `job_retry.RETRY_BACKOFF_S`, for as long as it takes (`job_retry.py`).
    agent_retries: int = 3

    # How long the worker leaves an agent-path job alone after the harness said the
    # subscription is out of room AND said nothing about when it comes back. Doubling per
    # consecutive hit up to `AGENT_RATE_LIMIT_COOLDOWN_MAX_S`, and reset by the first round
    # that actually runs. It is the fallback, not the rule: when the harness names a deadline
    # (`coding_agent/backends.usage_limit_deadline`) that instant wins, because a parsed
    # deadline is the provider's own answer and this is a guess. Guessing short is the
    # expensive mistake — 853 jobs went through a dead quota in four hours the night this
    # was written — so the ceiling is hours rather than minutes.
    agent_rate_limit_cooldown_s: int = 900
    agent_rate_limit_cooldown_max_s: int = 6 * 60 * 60

    # The same wait when the harness said the MODEL is at capacity rather than that the
    # subscription is spent. Capacity comes and goes within minutes — back-to-back probes
    # alternated between refused and answered within seconds, live — so a usage limit's
    # quarter-hour-doubling-to-six-hours kept the tenant off the air long after the model had
    # room again. Its own short wait instead, doubling per consecutive capacity refusal up to
    # `AGENT_UNAVAILABLE_COOLDOWN_MAX_S`, reset by the first round that runs. At the ceiling
    # it keeps asking at the ceiling interval: this cooling is an optimisation — do not launch
    # while we know the provider is down — and never a verdict on the work. The launcher also
    # spaces its own relaunches wider for this refusal (`launcher.CAPACITY_BACKOFF_S`), so a
    # brief dip is usually absorbed inside one launch and never cools the tenant at all.
    agent_unavailable_cooldown_s: int = 120
    agent_unavailable_cooldown_max_s: int = 15 * 60

    # How much numbered source text a coding agent's compile task carries before it stops and
    # names the rest. A model executor has no second way to read material, so its task is
    # never bounded; an agent does — `pkc source fetch <id> ¶a-b --page N` — so its task can
    # end at this many characters with one line saying which blocks are not shown and the
    # exact command that reads them. The session that made it necessary: 24,439 blocks and
    # 1.8M characters in one task, handed to a harness that died on it every time. 0 = no
    # bound.
    agent_task_structure_chars: int = 60_000

    # How much of one source an agent's EPISODES task carries. Unlike a compile, an episodes
    # round has no second way to read what it judges — its task is the material — so a long
    # source is not cut but judged in consecutive windows of whole blocks, one round each,
    # every window's task at most this many characters (measured on the rendered block and
    # structure entries, not the bare text: a chat of short blocks is mostly JSON framing).
    # 400,000 is the order of the personal edition's `max_part_chars`, and far enough under
    # the 1,048,576-character input cap Codex refused a 1.37M-character source at that the
    # system text, the skill and the handover fit beside it. 0 = one window, no bound.
    agent_episodes_window_chars: int = 400_000

    # Keep both of a round's temporary directories instead of deleting them: the launcher's
    # per-round working directory (the system text, the task, the harness's last message) and
    # the per-job config home the harness's own session transcript lives in. One setting,
    # because keeping either half alone keeps the half a round cannot be diagnosed from.
    # Debugging only: those files hold the library's material, and leaving them in /tmp is a
    # decision an operator makes on purpose.
    agent_keep_workdir: bool = False

    # Whether the WORKER runs compile jobs through a coding agent itself. A worker is by
    # definition unattended — nobody is at a terminal where it runs — so this is on, and a
    # compile job under an agent executor is claimed, opened, handed to a launched harness and
    # finished. Off is the interactive posture: the worker leaves compile jobs queued and the
    # Owner's own session opens them with `pkc draft open` (the behaviour §11 step 2 shipped).
    agent_unattended: bool = True

    # WHICH model the launched harness runs, and how hard it is told to think. Empty means
    # the harness's own default — which is the Owner's global harness configuration, and that
    # is exactly the thing these two exist to name: an unattended round seeded from `~/.codex`
    # inherits whatever the Owner set for their own interactive sessions, so a library could
    # not be compiled at one model and effort while the Owner works at another. Stated here,
    # the round's model and effort are the DEPLOYMENT's, and the Owner's own terminal is left
    # alone. Both travel as argv on the manifest's launch template (`coding_agent/backends.py`),
    # so a harness whose CLI has no such flag simply carries neither.
    agent_model: str = ""
    # The effort is validated against `AGENT_REASONING_EFFORTS` rather than passed through:
    # an unknown value is a round that dies in argv minutes after the job was queued, and the
    # place to refuse it is where it is written.
    agent_reasoning_effort: str = ""
    # The same effort for EPISODES rounds only — L2 boundary detection for one source, a far
    # simpler judgement than a compile, yet one that costs a compile round's context when it
    # inherits a compile's effort. Empty inherits `agent_reasoning_effort`; the worker picks
    # between the two by the job's kind (`workers/compile_worker.agent_round_effort`).
    agent_reasoning_effort_episodes: str = ""

    # ── the console's Steward view (docs/design/coding-agent-mode.md §5.6) ────────────────

    # WHERE a harness the service spawns is run: the project directory the skill was
    # installed into, so the harness reads its own `AGENTS.md` / `CLAUDE.md` and finds the
    # installed skill beside them. Empty (the default) means the directory the API process
    # was started from — the same convention `pkc` itself uses to find a deployment, and the
    # same one the unattended worker follows. Stated as a setting because the API and the
    # worker need not share a working directory.
    project_dir: str = ""

    # How long a Steward session outlives the browser tab that opened it (seconds). Closing
    # a tab is not ending a conversation: the session is the HARNESS's, and reopening the
    # view re-attaches to the process that is still there. Past this it is killed —
    # TERM→KILL over the process group — and the next attach starts a new one. 0 kills a
    # session the moment its last socket goes away.
    steward_session_idle: int = 30 * 60

    # The character ceiling on a canonical document's OVERVIEW region — the bounded head
    # the compile model may rewrite whole (core compile/overview.py). It is a mechanism
    # knob, not a contract rule: the contract says what an overview is FOR, and this says
    # how much of a document's prompt and glance budget one may occupy. Over it, the gate
    # rejects the round.
    overview_budget_chars: int = 2000

    # … and the floor under the same region: how many ledger claims a document may hold
    # before a compile that touches it must give it an overview (`definition` at least).
    # Measured on a real library: 41 of 85 pages never got one — some holding 20–31 claims —
    # while every page that had one was maintained again and again. A model maintains a head
    # that exists and does not start one, so the first one is asked for at the write face and
    # at the gate rather than in prompt copy. 0 disables the rule.
    overview_required_after_claims: int = 8

    canonical_root: str = "./data/canonical"

    # The engine directory: one versioned unit holding this deployment's strategy files,
    # compile contract, prompt overlays and owner profile (architecture.md §11,
    # docs/design/engine-console.md). Empty (the default) means this deployment has none —
    # every strategy key then resolves exactly as it did before the concept existed, and the
    # /v1/engine/* console surface returns 404 rather than pretending to serve a directory.
    # It is deliberately NOT itself an engine knob: nothing inside the directory can say
    # where the directory is.
    engine_dir: str = ""

    # The timezone this installation counts calendar days in for a subject whose profile does
    # not state one — the last link of `domain.time_context.resolve_zone_with_source`
    # (provider → profile → this). UTC is the only defensible default for a library; a
    # deployment serving one region should say so (PNEUMA_KNOWLEDGE_DEFAULT_TIMEZONE=Asia/Shanghai),
    # because "UTC" for a subject who lives at +08:00 files a third of their evenings on the
    # wrong day. It is never presented as the subject's own setting: the compile contract
    # declares it as this deployment's default (compile.owner_env.timezone_default).
    default_timezone: str = "UTC"

    # L2 chunking. `semantic` (shipped default) = configured LLM topic/entity boundary
    # detection over the numbered blocks (ideally one topic/one person = one chunk),
    # inspired by nemori's boundary-detection philosophy (https://github.com/nemori-ai/nemori)
    # and returning each boundary with a derived episode title/description in the SAME
    # structured response. Those fields enrich embedding input only; chunk text stays a
    # verbatim source slice. A sentence chunker sub-splits over-long units; only actual L2
    # ingest calls the LLM (preview stays mechanical), and scripted/keyless base models
    # automatically fall back to mechanical sentence chunking. See ingest/semantic.py.
    # Mechanical opt-outs: `sentence` = chonkie SentenceChunker with CJK-aware delimiters
    # and real overlap; `recursive` = chonkie RecursiveChunker for structure-heavy docs.
    # chonkie counts in tokens; its default character tokenizer is ~1 token/char for CJK,
    # so chunk_size 768 ≈ the prior ~800-char sizing. See ingest/chunking.py.
    semantic_retrieval: Literal["on", "off"] = "on"
    chunk_strategy: str = "semantic"
    chunk_size: int = 768
    chunk_overlap: int = 128

    # Whether a semantic segment may share its hinge blocks with its neighbour.
    # `smart` (shipped default) asks the model for closed intervals, so the sentence that
    # closes one topic while opening the next is indexed as part of both — overlap where the
    # content earns it, decided per boundary, not a fixed stride. `off` retains the original
    # zero-overlap GEOMETRY; adding episode descriptions intentionally created a new prompt
    # baseline, so results measured with the older boundary-only prompt are not comparable.
    # Degeneracy ("make every segment the whole document") is refused mechanically by the
    # gates in ingest/semantic.py, never argued against in the prompt. Only meaningful when
    # chunk_strategy is `semantic`; the mechanical chunkers have their own token overlap
    # (chunk_overlap). See ingest/semantic.py.
    semantic_overlap: Literal["off", "smart"] = "smart"

    # First-party context_stream preprocessing switches. Role rendering and compile
    # guidance are independent because deployments may want raw speaker labels, generic
    # compile behavior, or both. Toggling is per-stage: rendering is applied at ingest
    # (affects new sources), guidance at compile (affects the next compile).
    #   render_roles     — render self/others as owner/participant labels at ingest (ELSE
    #                      plain verbatim)
    #   compile_guidance — inject the per-type data+app context into compile (ELSE none)
    context_stream_render_roles: bool = True
    context_stream_compile_guidance: bool = True

    # Index components (core components/__init__.py): business-specific structure over
    # canonical, enabled by name, comma-separated. Empty = none, and every seam a component
    # can reach (gate, outline, compile tools, deep tools, the projection channel) renders
    # exactly as before the concept existed. Shipped: `people`, `time`, `attention`.
    components: str = ""
    # The contract family the `people` component binds to — one of the skill's path
    # templates. The component reads/enforces `identities` and `aliases` frontmatter on
    # the documents of this family only.
    people_family: str = "memory/people/{slug}.md"

    # The `attention` component's three knobs (components/attention.py). It stores no score:
    # heat is `Σ hits × 0.5^(age_days / half_life)` computed at read time, so the half-life
    # is a setting rather than a migration, and changing it rewrites nothing.
    #   half_life_days  — how fast attention fades, in whole days. 14 means a fortnight-old
    #                     read counts half of today's. Zero or less = no decay (raw counts).
    #   window_days     — how far back the report reads. Bounds the query and the block; days
    #                     outside it stay in the table and are simply not reported.
    #   evidence_chars  — the character ceiling on the block handed to a schema-evolve
    #                     proposal. Cut on a line boundary, with what did not fit counted.
    attention_half_life_days: int = 14
    attention_window_days: int = 60
    attention_evidence_chars: int = 1500

    # Briefing consumption (the ask) is fast-lane: alias real source ids to short
    # query-local `sNN` handles for the answer's citations (one SessionAliaser per ask), so
    # the model copies short handles the UI reverse-binds — like fast. Default on; turn off
    # to keep the briefing pack's byte-stable prompt-cache (aliasing rewrites it per ask).
    # Fast always aliases; deep never does (its agentic loop would relabel a source across
    # rounds). PNEUMA_KNOWLEDGE_BRIEFING_CITATION_ALIAS=false to disable.
    briefing_citation_alias: bool = True

    # Per-user schema packs (schema-evolve M1). When on, each user's compile skill is the
    # base version composed with their registration-derived SchemaPacks (matrix + optional
    # LLM derive), persisted in their canonical repo's skill/manifest.json and loaded
    # per-job. Off → every user compiles with the bare base version (no packs, no manifest).
    #   user_schema_packs        — master switch for per-user schema composition
    #   user_schema_base_version — which registered skill base packs compose onto. NO
    #     DEFAULT, deliberately: it used to default to "v3", which meant a deployment that
    #     never chose a contract silently compiled everyone's knowledge against the
    #     personal-knowledge contract this project happened to develop for itself. The
    #     framework has no domain opinion to fall back on, so a deployment states the
    #     version string it registered with `register_skill_base` — and leaving it blank
    #     fails loudly at the first compile, naming the format doc and the shipped
    #     reference contracts, rather than producing someone else's knowledge base.
    user_schema_packs: bool = True
    user_schema_base_version: str = ""
    # Path to a deployment-supplied pack matrix (the JSON asset packs_for_profile reads on
    # the first-compile auto-resolution path). None → the packaged built-in matrix. This is
    # the prose seam for branch-3 skill materialization: without it a deployment could only
    # replace the built-in pack wording by pre-writing a full manifest (branch 2), which
    # REPLACES auto-resolution instead of layering on it.
    user_schema_matrix_path: str | None = None

    # OpenRouter provider routing pin, applied to every `openrouter:<model>` chat spec.
    # Empty = OpenRouter's own routing. A comma list (e.g. "openai") restricts serving to
    # those upstream providers; with allow_fallbacks=False the request fails rather than
    # silently landing on a third-party reseller of the same model.
    openrouter_provider_order: str = ""
    openrouter_allow_fallbacks: bool = False

    # Post-compile coverage challenge (opt-in): blind question generation over the just-
    # compiled material, claim-face probing, and one compensation compile for confirmed
    # gaps. Mechanizes the acceptance loop's "ask real questions" step
    # (docs/guides/compile-contract.md §8). Off by default: it spends extra model calls
    # per compile job.
    # Model role for the challenge's question generation and reflection; empty borrows
    # the compile role (same material, same judgement register). One hop, like evolve.
    llm_model_challenge: str = ""
    challenge_enabled: bool = False
    challenge_max_rounds: int = 2
    challenge_max_questions: int = 6
    challenge_compensate: bool = True
    # Completion budget for the challenge's structured passes
    # (PNEUMA_KNOWLEDGE_CHALLENGE_MAX_OUTPUT_TOKENS). A healthy question/reflection
    # reply is small and bounded by max_questions; without a cap, one runaway
    # generation runs to the provider ceiling (observed live: 65,536 tokens) before
    # failing to parse. The cap turns that into a cheap, soft-degraded round.
    # 0 = provider default (no cap).
    challenge_max_output_tokens: int = 32768

    # Post-compile brief (opt-in): one short derived narration per committed compile,
    # generated from the mechanical claim events only (never the compile conversation)
    # and shown on the History timeline, labelled derived. Off by default: it spends one
    # extra model call per compile job. Generation failure never fails the job.
    # Model role for the narration; empty borrows the compile role. One hop, like evolve.
    llm_model_brief: str = ""
    brief_enabled: bool = False

    # Schema evolve (schema-evolve §2). The whole-KB reorganization flow: a strong model
    # proposes new schema families off accrued compile evidence, an agentic pass reorganizes
    # the KB onto an evolve/<task> branch, and a human adopts/drops within a review window.
    #   evolve_auto_trigger      — master switch for the passive (post-compile) trigger
    #   evolve_trigger_topic_docs — new docs (ANY family, not just memory/topics/ — evolve
    #                               examines whole-KB growth) since the last evolve to fire;
    #                               name kept for config compatibility
    #   evolve_trigger_new_claims — new anchors since the last evolve to fire (AND with above)
    #   evolve_draft_ttl_hours    — a draft older than this is lazily expired (auto-dropped)
    evolve_auto_trigger: bool = True
    evolve_trigger_topic_docs: int = 5
    evolve_trigger_new_claims: int = 30
    evolve_draft_ttl_hours: float = 24.0

    # Document rollover (the `groom` job kind). A canonical document about one long-lived
    # subject accretes claims for as long as that subject stays alive, and past a point it
    # stops being usable AS canonical: a full replay produced one 435 KB / 894-claim product
    # document — 42% of that whole knowledge base in one file — which cannot be read whole by
    # a recall window and destroys the bird's-eye view canonical exists to give. Rollover is
    # mechanical maintenance for exactly that, the way log rotation is: size-triggered,
    # subject unchanged, older volumes frozen and linked. It is orthogonal to evolve, which
    # reorganizes MEANING (splitting a subject into sub-subjects) rather than rotating size.
    #   rollover_threshold_chars   — a document written by a compile that exceeds this many
    #     characters (the whole file, frontmatter included) gets a groom job enqueued on the
    #     same per-user queue. 0 disables rollover entirely. Only documents this compile
    #     actually wrote are checked, so an existing oversized document rolls over the next
    #     time it is touched rather than in a surprise sweep.
    #   rollover_keep_recent_chars — roughly how much of the most recent tail the active
    #     document keeps. Approximate on purpose: the cut lands on claim-block boundaries and
    #     a claim block is never split, so the retained tail is the largest whole-block suffix
    #     that fits. Must stay well below the threshold, or a rollover would close almost
    #     nothing into the new volume and re-trigger on the next write.
    rollover_threshold_chars: int = 40_000
    rollover_keep_recent_chars: int = 12_000

    # Fast-recall candidate breadth vs final evidence. Candidate caps are cheap index depth;
    # answer caps bound model context. Episode-summary cap is the dense derived-context
    # boundary; every summary remains explicitly labelled and source-addressed. These are
    # generic product defaults, not benchmark-specific rules.
    recall_claim_candidate_cap: int = 80
    recall_claim_cap: int = 40
    recall_window_candidate_cap: int = 60
    recall_episode_summary_cap: int = 16
    recall_window_cap: int = 6

    # Fast context composition and answer wire. Both defaults preserve the historical lane.
    # `select` spends one structured recall-model call to choose a bounded cross-face mix;
    # `all` spends none and hands that whole candidate pool to the answer instead, bounded
    # only by `recall_all_context_chars`;
    # `structured` separates answer text/kind/citations so provenance can be validated rather
    # than parsed out of prose. Selection effort is an optional provider hint for that call.
    recall_evidence_strategy: Literal["ranked", "select", "all"] = "ranked"
    recall_answer_format: Literal["text", "structured"] = "text"
    recall_selection_reasoning_effort: str = ""
    # `all`'s ONLY bound: how many characters the assembled evidence faces may occupy when
    # nothing selects between them. Over it the lane drops windows, then episode summaries,
    # then the lowest-ranked claims, and says so in the answer's degraded marker. Read by no
    # other strategy. 0 = no ceiling.
    recall_all_context_chars: int = 120_000

    # WHO composes `select`'s context, and on what terms. "model" is the historical one
    # structured recall-model call over the whole candidate pool. "scorer" hands the same
    # pool to a calibrated evidence scorer — one usefulness score per candidate on a fixed
    # 0–1 scale — and the keep/drop decision becomes `recall_select_score_floor` in code.
    # Everything after the selection is identical either way: the same validation, the same
    # ranked safety anchors, the same per-face caps, the same provenance following. Read
    # only under `recall_evidence_strategy=select`.
    recall_evidence_selector: Literal["model", "scorer"] = "model"
    # The scorer, as `<provider>:<model>` — e.g. "typesafe:jev-1.13-20260917". Required when
    # the selector is `scorer`; a dated version, never a moving `-latest`, because the floor
    # below is fitted against ONE model's calibration.
    recall_evidence_scorer: str = ""
    # Keep a candidate the scorer places at or above this, on the port's documented 0–1
    # scale (0.0 = a different subject, 1.0 = states the asked-for fact). Re-fit it per
    # deployment: it is a number about your material, not a constant of the framework.
    recall_select_score_floor: float = 0.5
    # The `select` stage's wall-clock ceiling, model selector or scorer. Past it the lane
    # answers out of its exact ranked heads and says it degraded.
    recall_selection_timeout_s: float = 30.0

    # Fast-recall retrieval planning (PNEUMA_KNOWLEDGE_RECALL_PLAN_QUERIES). 0 = off
    # (byte-for-byte the single-query lane). N > 0: one small call on the recall model
    # derives up to N extra retrieval queries before retrieval, and the claim face pools
    # every query through one RRF fusion — the fast lane's answer to multi-aspect
    # questions. Result-driven multi-round retrieval stays deep recall's job.
    recall_plan_queries: int = 0

    # Fast-recall claim rerank (PNEUMA_KNOWLEDGE_RECALL_RERANK_MODEL / _CANDIDATES).
    # Empty = off. "llm" = LLM reranker on the recall-role model pinned to reasoning
    # effort none (the default provider: input-heavy, output-tiny, an order of magnitude
    # cheaper than per-search-unit /rerank billing); "llm:<spec>" picks the chat model; a
    # bare model name (e.g. "cohere/rerank-4-pro") uses the OpenRouter /rerank endpoint.
    # Reranking deepens claim retrieval to `recall_rerank_candidates` per query per face
    # and scores the FULL deduped union against the original question; the winners fill
    # `recall_claim_cap`. RRF stays the candidate generator (dedup + failure fallback).
    recall_rerank_model: str = ""
    recall_rerank_candidates: int = 120
    # Component retrieval paths in the fast lane (core recall/paths.py). When enabled
    # components offer paths, one routing tool-call turn chooses which run; with no path
    # offered — or this switch off — the lane is byte-identical to the lane without the seam.
    recall_component_paths: bool = True
    # Character ceiling on the WHOLE component face (PNEUMA_KNOWLEDGE_RECALL_COMPONENT_
    # BUDGET_CHARS). Each path's own cap bounds how many items it may contribute; this
    # bounds how much context they may occupy, which item counts cannot — one verbatim day
    # is longer than forty claims. Truncation stays honest: what a path did not show is
    # described per section or per day, and an over-long excerpt is cut at a block boundary
    # that names the blocks it left out.
    recall_component_budget_chars: int = 6000

    # Answer-style preset for the answering lanes (PNEUMA_KNOWLEDGE_RECALL_ANSWER_STYLE):
    # "concise" = the bare exact value/phrase a grader or script expects;
    # "conversational" = a natural chat reply (default); "detailed" = a self-contained
    # written note. Shape only — truth discipline (red line, citations, honest close)
    # is style-independent. A recall request may override it per call.
    recall_answer_style: Literal["concise", "conversational", "detailed"] = "conversational"

    # Which language the FRAMEWORK's own prompt wording arrives in
    # (PNEUMA_KNOWLEDGE_PROMPT_LANGUAGE): "en" is the English catalog, "zh" applies core's
    # Chinese language pack under whatever this deployment overrides itself. It changes the
    # prose the models read, nothing else — no policy, no mechanism, and not the language a
    # knowledge base is written in (that follows the subject's own declared language). Every
    # published measurement in this repository was taken on "en"; see
    # docs/design/engine-console.md.
    prompt_language: Literal["en", "zh"] = "en"

    # Dev CORS: allow the vite dev server (any localhost/127.0.0.1 port) to call
    # the API from the browser. Override PNEUMA_KNOWLEDGE_CORS_ALLOW_ORIGIN_REGEX in real
    # deployments; set to "" to disable CORS entirely.
    cors_allow_origin_regex: str = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"

    # Default / fallback chat model. Per-operation routing below overrides it when set.
    llm_model: str = "openrouter:anthropic/claude-haiku-5.5"
    # Per-operation model routing (PNEUMA_KNOWLEDGE_LLM_MODEL_COMPILE / _RECALL / _ANSWER /
    # _DEEP / _SKILL).
    # Empty → falls back to llm_model, so scripted-model tests (which set llm_model only)
    # keep routing everything to the scripted model. See docs/reference/observability.md.
    llm_model_compile: str = ""  # compile agent
    llm_model_recall: str = ""  # retrieval planning + briefing ask (glance pick borrows it)
    # Final fast-answer generation. Empty borrows recall, preserving existing deployments.
    llm_model_answer: str = ""
    # Empty preserves provider defaults. A generated engine states this explicitly so an
    # evaluation does not silently change when a provider changes its default.
    answer_reasoning_effort: Literal[
        "", "none", "minimal", "low", "medium", "high", "xhigh", "max"
    ] = ""
    # The fast lane's glance pick (core `recall/fast.py::select_glance_documents`): one small
    # structured call that reads the library's glance — titles and one-line definitions — plus
    # the question, and names the documents worth reading whole. It runs CONCURRENTLY with
    # retrieval under an 8-second ceiling and is additive: past the ceiling the lane answers on
    # retrieval alone. So it wants a WEAK FAST model, and its reasoning effort is pinned OFF at
    # construction (wiring._ROLE_REASONING_EFFORT) rather than exposed as a knob — this is a
    # choice among titles already in front of it, and a pick that has to think is not a glance.
    # Empty borrows `recall` before `llm_model` (wiring._ROLE_FALLBACK), one hop, so an existing
    # deployment keeps working unchanged.
    llm_model_glance_pick: str = ""
    # The voice call's delegate (docs/design/voice-call.md): ask formation, the fast lane's
    # routing turn and its answer, all on one model while a person waits in silence. It wants
    # the same thing the glance pick wants — a fast model that does not stop to think — and
    # for the same reason its reasoning effort is pinned OFF at construction rather than
    # exposed (wiring._ROLE_REASONING_EFFORT): measured on a real library, the answering call
    # alone went from ten seconds to first token to under five. Empty borrows `recall`.
    llm_model_call: str = ""
    llm_model_deep: str = ""  # deep recall (agentic search)
    llm_model_skill: str = ""  # skill synthesis (schema-pack derivation)
    # Rollover's volume card. Empty borrows the compile role (same canonical-write
    # judgement register), and a BORROWED `agent:` spec falls through to `llm_model` —
    # groom has no draft door, so its one call is always a chat model. One hop, like brief.
    llm_model_groom: str = ""
    llm_model_evolve: str = ""  # schema evolve (phase-1 propose + phase-2 reorganize)
    # Live Context evaluation + its want_more expansion. Empty falls back to
    # llm_model_recall BEFORE llm_model (see wiring._ROLE_FALLBACK): an evaluation is
    # single-shot, latency-shaped call with the same appetite as fast recall, so a
    # deployment that already pointed recall at a fast model should not have to say so
    # twice. Set PNEUMA_KNOWLEDGE_LLM_MODEL_LIVE_CONTEXT to split them.
    llm_model_live_context: str = ""
    # The full-scope Live Context lane is two small calls, not one big one, and they want
    # different models — so they are different roles (core recall/live_pipeline.py).
    #   live_discover — a SMALL REASONING model at LOW effort. It reads the pending window
    #     and answers "is anything here worth looking up, and how". Its output is a few
    #     dozen tokens; what it needs is judgement about a conversation, fast.
    #   live_pick — a WEAK FAST model with reasoning OFF. It chooses between candidate cards
    #     that are already assembled and writes one short lede. There is nothing to reason
    #     about: the evidence is in front of it and it may not rewrite a word of it.
    # Both fall back to `recall` before `llm_model` (wiring._ROLE_FALLBACK), and their
    # reasoning effort is pinned at construction (wiring._ROLE_REASONING_EFFORT) rather
    # than exposed as a knob — an effort that changed what these two cost would change what
    # the lane IS, and the lane's whole argument is that it is cheap.
    llm_model_live_discover: str = ""
    llm_model_live_pick: str = ""
    # The supplementary internet face on the Live Context lane (core `ports/web_search.py`).
    # OFF by default and deliberately so: the library is the authority, this reaches outside
    # it, and it bills per search. Two conditions must BOTH hold before the discover contract
    # even offers the lookup — this knob, and the client's own per-connection toggle — so
    # enabling it here opens the possibility rather than turning it on for everybody.
    #   live_web_search       — the deployment's answer.
    #   live_web_search_model — the OpenRouter model that serves it. Reuses OPENROUTER_API_KEY
    #     (see below); with no key the adapter reports itself unavailable and the lookup is
    #     never offered, whatever this says.
    live_web_search: bool = False
    live_web_search_model: str = "anthropic/claude-haiku-5.5"
    # Provider-call guardrails for EVERY chat-model role (compile/recall/deep/evolve/…).
    # Deliberately not split per role: one timeout and one retry budget is a guardrail, and
    # a per-role matrix would be a knob nobody can reason about.
    #   llm_timeout     — seconds a single request may take before it is abandoned. Large on
    #     purpose: a slow-but-alive request must not be killed; the guard is against hangs,
    #     not latency. Without it langchain/httpx would wait forever (a hung compile call
    #     once held a worker for 25 minutes with no error and no progress).
    #   llm_max_retries — langchain's own retry budget for transient provider errors
    #     (429 / 5xx / connection reset). Low-frequency provider flakes get absorbed by the
    #     library's mechanism rather than by hand-rolled retry code at the call sites.
    llm_timeout: float = 600.0
    llm_max_retries: int = 3
    # OpenRouter (OpenAI-compatible) key, read from the unprefixed OPENROUTER_API_KEY
    # so `openrouter:<model>` in llm_model can switch vendors without app changes.
    openrouter_api_key: str = Field(default="", validation_alias="OPENROUTER_API_KEY")
    # The voice call (docs/design/voice-call.md). It exists exactly when this key does: the
    # call's voice model is OpenAI's and is reached with a project key that never leaves this
    # process — the browser is handed an SDP answer, not a credential. Unprefixed, like
    # OPENROUTER_API_KEY, because it is the name every other tool on the machine already uses.
    openai_api_key: str = Field(default="", validation_alias="OPENAI_API_KEY")
    call_model: str = "gpt-live-1"
    call_voice: str = "marin"
    # A call is billed by the minute for as long as the session is open, silent or not, so a
    # call nobody is speaking into is closed by the engine: after this many seconds without a
    # word from the owner, and in any case after `call_max_seconds`. 0 switches either off.
    call_idle_seconds: int = 180
    call_max_seconds: int = 1800
    # fake:<dim> = DeterministicFakeEmbedding (keyless; tests/example default, §M1.3).
    embedding_model: str = "fake:384"

    # What this deployment PAYS for the models above — the only place money enters the
    # framework, and it enters as somebody's declaration rather than as anybody's opinion.
    # One entry per model, separated by newlines (or `;` for a one-line env var):
    #
    #     openrouter:anthropic/claude-haiku-5.5 = 0.1/0.5/0.01/0.125 USD
    #
    # that is `<model id> = <input>/<output>/<cache_read>/<cache_creation> <CURRENCY>`, each
    # rate per 1M tokens. All four are required — leaving the cache rates off is not saying
    # they are free — and so is the currency, because a defaulted "USD" would be the
    # framework holding a price opinion about a deployment that may bill in anything.
    #
    # Empty (the default) means this deployment has declared no prices: every face that
    # shows what a call spent shows tokens and no money. An undeclared model does the same.
    # Costs are DERIVED at read time and never stored: tokens are what happened and stay
    # true, a rate moves without asking. See core `domain/pricing.py`.
    model_pricing: str = ""

    # Langfuse tracing (observability). Read from the unprefixed LANGFUSE_* env (same
    # convention as OPENROUTER_API_KEY) so the local Langfuse project's own variable
    # names work verbatim. All three default empty → tracing degrades to a no-op
    # (wiring.build_langfuse_handler returns None; every LLM call runs callbacks-free).
    # See docs/reference/observability.md.
    langfuse_secret_key: str = Field(default="", validation_alias="LANGFUSE_SECRET_KEY")
    langfuse_public_key: str = Field(default="", validation_alias="LANGFUSE_PUBLIC_KEY")
    langfuse_base_url: str = Field(default="", validation_alias="LANGFUSE_BASE_URL")


    def worker_tenant_ids(self) -> tuple[str, ...]:
        """`worker_tenants` as the list the queue actually restricts on.

        Blank entries and repeats are dropped, order is preserved, and an empty result means
        exactly what an unset variable means: no restriction, every tenant."""
        seen: dict[str, None] = {}
        for tenant in self.worker_tenants.split(","):
            name = tenant.strip()
            if name:
                seen[name] = None
        return tuple(seen)

    @field_validator("model_pricing")
    @classmethod
    def _pricing_must_parse(cls, value: str) -> str:
        """A rate card that cannot be read is refused here, at the boundary.

        Which is what makes the engine console reject a malformed declaration at apply time
        (`assert_candidate_settings` resolves candidate files through `Settings`) and a bad
        environment variable fail at boot with the offending entry named — rather than a
        deployment writing prices down, seeing no money anywhere, and having nothing to
        read to find out why.
        """
        parse_model_pricing(value)
        return value

    @field_validator("agent_reasoning_effort", "agent_reasoning_effort_episodes")
    @classmethod
    def _effort_must_be_one_a_harness_takes(cls, value: str) -> str:
        """An effort no harness accepts is refused here rather than in a launched argv.

        The failure it prevents is a slow one: the round is queued, claimed, its draft is
        opened, and the harness then exits on a flag it does not understand — minutes later
        and one process out, where the reason is a line of somebody else's stderr.
        """
        effort = (value or "").strip()
        if effort and effort not in AGENT_REASONING_EFFORTS:
            raise ValueError(
                f"unknown reasoning effort {effort!r}; accepted: "
                f"{', '.join(AGENT_REASONING_EFFORTS)} (empty = the harness default)"
            )
        return effort


def get_settings() -> Settings:
    """Settings with the engine directory layered in: env > engine file > framework default.

    Two constructions, deliberately: the first one is the only thing that knows where the
    engine directory is (it may have been named in a `.env` file rather than in the process
    environment), the second one applies what that directory states. `Settings` init kwargs
    outrank both environment and dotenv in pydantic-settings, so `engine_overrides` hands
    over ONLY the keys the process environment leaves unstated — that is where the precedence
    rule is mechanically enforced, rather than in a comment asking callers to be careful.

    `PNEUMA_KNOWLEDGE_ENV_FILE` selects the dotenv file from the process environment;
    empty disables dotenv, and unset preserves the working directory's `.env` default.
    """
    env_file = os.environ.get("PNEUMA_KNOWLEDGE_ENV_FILE", ".env") or None
    base = Settings(_env_file=env_file)
    if not base.engine_dir.strip():
        return base
    from .engine.resolve import engine_overrides  # local: engine imports Settings

    overrides, _resolution = engine_overrides(base.engine_dir.strip(), os.environ)
    if not overrides:
        return base
    return Settings(_env_file=env_file, **overrides)
