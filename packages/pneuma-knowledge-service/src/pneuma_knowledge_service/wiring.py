"""Dependency wiring: settings → adapter singletons (architecture.md §1).

A plain module, no DI framework. `build_context` assembles the concrete adapters
that satisfy the core ports and hands them to the API via FastAPI lifespan.
"""

from __future__ import annotations

import logging

from collections.abc import Iterator
from contextlib import AsyncExitStack, contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

from langchain_core.embeddings import DeterministicFakeEmbedding, Embeddings
from langchain_core.language_models.chat_models import BaseChatModel
from pneuma_knowledge_core.domain.ids import UserId
from pneuma_knowledge_core.domain.source import NormalizedSource
from pneuma_knowledge_core.ingest.adapters import (
    CONTEXT_STREAM_MIME,
    AdapterRegistry,
    ContextStreamAdapter,
    MarkdownDocumentAdapter,
    PlainConversationAdapter,
)
from pneuma_knowledge_core.ingest.chunking import (
    Chunk,
    EmbeddedChunk,
    embedding_text_for_episode,
    embedding_text_for_chunk,
    episode_summary_text_for_chunk,
    join_blocks,
)

from .adapters.git_canonical import GitCanonicalStore
from .coding_agent.backends import BACKENDS as _BACKEND_MANIFESTS
from .adapters.meilisearch import MeiliLexicalIndex
from .adapters.postgres import PostgresStore
from .adapters.qdrant import QdrantVectorIndex, existing_dimension
from .adapters.s3_media import S3MediaStore
from .adapters.scripted_model import load_scripted_model
from .adapters.user_info_provider_composite import PersistedUserInfoProvider, UnstatedUserInfoProvider
from .embedding_key import (
    embedding_key_notice,
    embedding_key_requirement,
    fresh_collection_notice,
)
from .settings import Settings
from pneuma_knowledge_core.ports.user_info_provider import UserInfoProvider

log = logging.getLogger(__name__)

#: The process role this task's connections name themselves as (`application_name`), so a
#: Postgres log line — a backend that crashed, a connection that never closed — says which
#: client it served. A ContextVar rather than a parameter because the engine runs two roles
#: on one event loop: it starts the API task and the worker task each in a context of its own
#: (`engine_process.run_engine`), and each `build_context` below reads its own task's role.
#: Unset, a process names itself by what it is (`pkc-api`, `pkc-worker`) or, failing that,
#: `DEFAULT_CONNECTION_ROLE`.
CONNECTION_ROLE: ContextVar[str | None] = ContextVar("pkc_connection_role", default=None)
DEFAULT_CONNECTION_ROLE = "pkc-service"


def connection_role() -> str:
    """The role this task's connections name themselves as."""
    return CONNECTION_ROLE.get() or DEFAULT_CONNECTION_ROLE


@contextmanager
def connection_role_as(role: str) -> Iterator[None]:
    """Run the enclosed block — typically one `build_context` — under `role`."""
    token = CONNECTION_ROLE.set(role)
    try:
        yield
    finally:
        CONNECTION_ROLE.reset(token)


def build_chunker(settings: Settings):
    """The L2 chonkie chunker configured from settings (chunk_strategy/size/overlap).

    Centralized here so both ingest flows (and the re-index script) build the same
    chunker; core's ``chunk_source`` stays pure — it just consumes the instance."""
    from pneuma_knowledge_core.ingest.chunking import build_chunker as _build

    return _build(
        settings.chunk_strategy, settings.chunk_size, settings.chunk_overlap
    )


async def full_l2_chunks(
    ctx: "AppContext", source_id, blocks, structure, user_id, *, raw=None
):
    """Build the ``semantic_indexing="full"`` L2 chunks per the configured strategy.

    - ``chunk_strategy`` in {``sentence``, ``recursive``} → the pure chonkie
      ``chunk_source`` (mechanical, no LLM).
    - ``chunk_strategy == "semantic"`` → ``semantic_chunk_source`` with the configured model (the
      ``compile`` role model via OpenRouter) returning topic/entity boundaries plus a
      derived episode title/description in one structured response, and a chonkie
      SentenceChunker (built from settings) as the over-long-segment sub-splitter. The LLM
      episode call runs ONLY here (actual L2 indexing) — preview never reaches this helper,
      so preview stays cheap/mechanical.

    Centralized so both ingest flows and the re-index script share one dispatch."""
    from pneuma_knowledge_core.ingest.chunking import build_chunker as _build
    from pneuma_knowledge_core.ingest.chunking import chunk_source

    if getattr(ctx.settings, "semantic_retrieval", "on") == "off":
        return []

    if executor_for(ctx.settings, "compile").is_agent:
        # A missing record means the episodes job is still the Steward's work. Rebuild
        # never invents a mechanical partition in place of that unmade judgement — nor for
        # the unjudged windows of a source judged in several.
        manifests = await agent_judgement(ctx, user_id, source_id, blocks)
        return await chunks_from_agent_manifests(ctx, source_id, blocks, structure, manifests) if manifests else []

    # Semantic segmentation needs a REAL LLM, so a scripted/keyless base model (tests,
    # demos) falls back to mechanical sentence chunking — mirroring the "scripted: base
    # model hard-overrides routing" discipline.
    #
    # NOT because scripted models cannot do structured output: `ScriptedChatModel`
    # overrides `bind_tools` (adapters/scripted_model.py), which sidesteps
    # `BaseChatModel`'s NotImplementedError guard, so `with_structured_output` works fine
    # over it — the AI suggestion path depends on exactly that. The reason is narrower: a fixed
    # replay script cannot know where the boundaries in an arbitrary document are, so
    # scripted semantic chunking would emit segments unrelated to the input.
    # Keyless deployments (no usable compile model — an openrouter spec without a key,
    # or no spec at all) fall back the same way: the engine file keeps saying
    # "semantic" as the durable strategy, and this dispatch point is where the missing
    # model degrades it mechanically for THIS process — not an env pin upstream.
    semantic = (
        ctx.settings.chunk_strategy == "semantic"
        and not ctx.settings.llm_model.startswith("scripted:")
        and bool(usable_model_name(ctx.settings, "compile"))
    )
    if semantic:
        from pneuma_knowledge_core.ingest.semantic import (
            MANIFEST_VERSION,
            blocks_content_digest,
            chunk_result_digest,
            decode_manifest_episodes,
            describe_semantic_episodes,
            encode_manifest_episodes,
            semantic_chunk_source,
            semantic_episodes,
        )

        # Sub-splitter for over-long single units: always the sentence chunker (with
        # overlap), regardless of the "semantic" top-level strategy.
        sub_chunker = _build(
            "sentence", ctx.settings.chunk_size, ctx.settings.chunk_overlap
        )
        cfg = llm_call_config(
            ctx, operation="chunk.semantic", user_id=str(user_id)
        )
        # Manifest-anchored determinism: the LLM episode call is non-reproducible, so a
        # source whose content + strategy + model is unchanged REPLAYS its recorded
        # episodes instead of regenerating them — a re-index is then byte-identical (I2).
        # Only a first ingest or a genuine change (edited source, model swap) calls the LLM.
        model_spec = resolve_model_name(ctx.settings, "compile")
        overlap = ctx.settings.semantic_overlap
        digest = blocks_content_digest(blocks)
        manifest = await ctx.store.get_chunk_manifest(user_id, source_id)
        # The recorded output contract is part of the replay key. `semantic_overlap` is
        # declared a `derived_rebuild` knob, and a replay that ignored the mode would make
        # that a lie: flipping the knob and rebuilding would faithfully reproduce the layout
        # the OLD mode produced, forever. A mismatch re-detects — which is exactly what
        # "takes effect on the next rebuild" means.
        recorded = (
            decode_manifest_episodes(
                manifest["segments"],
                block_indices=sorted(b.index for b in blocks),
            )
            if manifest is not None
            and manifest["strategy"] == "semantic"
            and manifest["model"] == model_spec
            and manifest["content_digest"] == digest
            else None
        )
        replay = recorded is not None and recorded[1] == overlap
        migrated_legacy = False
        if replay:
            episodes = recorded[0]
            envelope = manifest.get("segments")
            if not (
                isinstance(envelope, dict)
                and envelope.get("version") == MANIFEST_VERSION
            ):
                describe_cfg = llm_call_config(
                    ctx,
                    operation="chunk.semantic.describe",
                    user_id=str(user_id),
                )
                episodes = await describe_semantic_episodes(
                    blocks,
                    episodes,
                    model=ctx.get_chat_model("compile"),
                    source_context=(
                        raw.retrieval_context_lines() if raw is not None else None
                    ),
                    **describe_cfg,
                )
                migrated_legacy = True
        else:
            episodes = await semantic_episodes(
                blocks,
                model=ctx.get_chat_model("compile"),
                overlap=overlap,
                source_context=(raw.retrieval_context_lines() if raw is not None else None),
                **cfg,
            )
        chunks = await semantic_chunk_source(
            source_id,
            blocks,
            structure,
            episodes=episodes,
            sub_chunker=sub_chunker,
            max_chunk_chars=ctx.settings.chunk_size,
        )
        result_digest = chunk_result_digest(chunks)
        if (
            not replay
            or migrated_legacy
            or manifest.get("result_digest") != result_digest
        ):
            await ctx.store.put_chunk_manifest(
                user_id,
                source_id,
                strategy="semantic",
                model=model_spec,
                content_digest=digest,
                segments=encode_manifest_episodes(episodes, overlap=overlap),
                result_digest=result_digest,
            )
        return chunks
    # Mechanical chonkie path. A "semantic" strategy that reached here (scripted/keyless
    # fallback) is not a chonkie strategy, so resolve it to sentence.
    chonkie_strategy = (
        ctx.settings.chunk_strategy
        if ctx.settings.chunk_strategy in ("sentence", "recursive")
        else "sentence"
    )
    chunker = _build(chonkie_strategy, ctx.settings.chunk_size, ctx.settings.chunk_overlap)
    return await chunk_source(source_id, blocks, structure, chunker=chunker)


async def plan_l2_chunks(ctx: "AppContext", source_id, normalized, user_id):
    """The L2 chunks a source's OWN IntakePlan asks for — the ingest path's dispatch.

    `full` → `full_l2_chunks` (strategy dispatch above); `summary` → section heads;
    anything else → no L2 at all (the plan says this source is not semantically indexed).
    Centralized here because every rebuild path (the ops re-index scripts, a prebuilt
    library restore) must reproduce what a fresh ingest would have written — a rebuild that
    ignored the plan would over-index sources the plan deliberately kept out of L2."""
    from .ingest_document import _summary_chunks

    if getattr(ctx.settings, "semantic_retrieval", "on") == "off":
        return []
    plan = normalized.raw.intake_plan or {}
    semantic = plan.get("semantic_indexing_requested") or plan.get("semantic_indexing", "full")
    if semantic == "full" or (semantic == "summary" and executor_for(ctx.settings, "compile").is_agent):
        return await full_l2_chunks(
            ctx,
            source_id,
            normalized.blocks,
            normalized.structure,
            user_id,
            raw=normalized.raw,
        )
    if semantic == "summary":
        return _summary_chunks(source_id, normalized)
    return []


async def agent_chunk_manifest(ctx, user_id, source_id, blocks) -> dict | None:
    """The ordinary replay key, with the agent's explicit partial-coverage contract.

    Agent episodes always use closed intervals with smart overlap. The API overlap knob
    does not reinterpret a kept agent judgement; its skill hash is attribution, not a key.
    """
    manifest = await ctx.store.get_chunk_manifest(user_id, source_id)
    if manifest is not None and agent_record_matches(ctx, manifest, blocks):
        return manifest
    return None


def agent_record_matches(ctx, record, blocks) -> bool:
    """The replay key an agent record must still match: strategy, executor spec, content.

    The same key for a whole-source manifest and for one window's: a window is keyed to the
    WHOLE source's content digest, so an edit anywhere retires every window of it."""
    from pneuma_knowledge_core.ingest.semantic import blocks_content_digest, is_agent_manifest

    return (
        record["strategy"] == "semantic"
        and record["model"] == resolve_model_name(ctx.settings, "compile")
        and record["content_digest"] == blocks_content_digest(blocks)
        and is_agent_manifest(record["segments"])
    )


async def agent_window_manifests(ctx, user_id, source_id, blocks) -> list[dict] | None:
    """A windowed source's judgement: its recorded windows that tile it, in block order.

    None until every stretch of the source lies in a recorded window that still matches its
    content — a source judged in part has no judgement, exactly like a source judged not at
    all. The windows are kept records (`chunk_manifest_windows`); this only reads them.
    """
    from pneuma_knowledge_core.ingest.episodes import window_chain

    rows = await ctx.store.get_chunk_manifest_windows(user_id, source_id)
    usable = {
        int(row["window_start"]): row for row in rows if agent_record_matches(ctx, row, blocks)
    }
    chain = window_chain(
        [(start, int(row["window_end"])) for start, row in usable.items()],
        [b.index for b in blocks],
    )
    return [usable[start] for start, _ in chain] if chain else None


async def agent_judgement(ctx, user_id, source_id, blocks) -> list[dict] | None:
    """The agent's kept judgement of a source's current content, as the records to replay.

    One whole-source manifest when it matches (how every source was judged before windows,
    and how every source short enough still is), else every window of it, else None: the
    judgement is still unmade, and the episodes job owns it.
    """
    whole = await agent_chunk_manifest(ctx, user_id, source_id, blocks)
    if whole is not None:
        return [whole]
    return await agent_window_manifests(ctx, user_id, source_id, blocks)


async def chunks_from_agent_manifests(ctx, source_id, blocks, structure, manifests):
    """Materialize a judgement recorded as one or several records, concatenated in order.

    Each window's episodes lie inside its window, and the chunker never lets a chunk leave
    the episode it came from, so materializing window by window against the whole source is
    the concatenated manifest materialized at once — each window with its own pinned splitter.
    """
    chunks = []
    for manifest in manifests:
        chunks.extend(await chunks_from_agent_manifest(ctx, source_id, blocks, structure, manifest))
    return chunks


async def chunks_from_agent_manifest(ctx, source_id, blocks, structure, manifest):
    """Materialize a kept agent selection without filling its gaps or rewriting it."""
    from pneuma_knowledge_core.ingest.chunking import build_chunker as _build
    from pneuma_knowledge_core.ingest.episodes import parse_episode_proposal
    from pneuma_knowledge_core.ingest.semantic import semantic_chunk_source

    envelope = manifest["segments"]
    episodes = parse_episode_proposal(envelope["episodes"], [b.index for b in blocks])
    # Pin the splitter as well as the intervals: a replay cannot silently change the
    # observation's fingerprint when an operator changes the API chunking defaults.
    size = envelope["chunk_size"]
    return await semantic_chunk_source(
        source_id, blocks, structure, episodes=episodes, allow_gaps=True,
        sub_chunker=_build("sentence", size, envelope["chunk_overlap"]),
        max_chunk_chars=size,
    )


async def embed_l2_chunks(
    ctx: "AppContext",
    chunks: list[Chunk],
    normalized: NormalizedSource,
) -> list[EmbeddedChunk]:
    """Embed L2 chunks through the one media-aware, provenance-safe path.

    Source occurrence context and caption/OCR text change vector meaning only. Qdrant
    still stores the verbatim chunk and its exact L0 char span, so retrieval and citation
    drill-down cannot mistake metadata or a derived representation for source prose.
    """

    if ctx.embeddings is None:
        return []

    raw_inputs = [
        embedding_text_for_chunk(chunk, normalized.blocks, raw=normalized.raw)
        for chunk in chunks
    ]
    raw_points = [
        EmbeddedChunk(
            source_id=chunk.source_id,
            block_start=chunk.block_start,
            block_end=chunk.block_end,
            text=chunk.text,
            char_start=chunk.char_start,
            char_end=chunk.char_end,
            embedding=[],
            representation="raw",
            episode_summary_text="",
        )
        for chunk in chunks
    ]

    # A sentence-sub-split episode leaves several Chunk objects carrying the same parent
    # representation.  Embed that representation once, under the parent episode span.
    global_text, _ranges = join_blocks(normalized.blocks)
    seen_episodes: set[tuple[str, int, int]] = set()
    episode_inputs: list[str] = []
    episode_points: list[EmbeddedChunk] = []
    for chunk in chunks:
        episode_text = embedding_text_for_episode(chunk, raw=normalized.raw)
        if episode_text is None:
            continue
        if chunk.episode_char_start is None or chunk.episode_char_end is None:
            # Legacy direct Chunk construction has no parent identity.  A non-split chunk is
            # its own episode; this keeps the public helper useful without reintroducing
            # repeated descriptions for real semantic chunks, which always carry the parent.
            episode_char_start, episode_char_end = chunk.char_start, chunk.char_end
            episode_block_start, episode_block_end = chunk.block_start, chunk.block_end
        else:
            episode_char_start, episode_char_end = (
                chunk.episode_char_start,
                chunk.episode_char_end,
            )
            episode_block_start, episode_block_end = (
                chunk.episode_block_start,
                chunk.episode_block_end,
            )
        if episode_block_start is None or episode_block_end is None:
            continue
        identity = (str(chunk.source_id), episode_char_start, episode_char_end)
        if identity in seen_episodes:
            continue
        seen_episodes.add(identity)
        episode_inputs.append(episode_text)
        episode_points.append(
            EmbeddedChunk(
                source_id=chunk.source_id,
                block_start=episode_block_start,
                block_end=episode_block_end,
                text=global_text[episode_char_start:episode_char_end],
                char_start=episode_char_start,
                char_end=episode_char_end,
                embedding=[],
                representation="episode",
                episode_summary_text=episode_summary_text_for_chunk(chunk) or "",
            )
        )

    vectors = await ctx.embeddings.aembed_documents([*raw_inputs, *episode_inputs])
    points = [*raw_points, *episode_points]
    return [
        EmbeddedChunk(
            source_id=point.source_id,
            block_start=point.block_start,
            block_end=point.block_end,
            text=point.text,
            char_start=point.char_start,
            char_end=point.char_end,
            embedding=vector,
            representation=point.representation,
            episode_summary_text=point.episode_summary_text,
        )
        for point, vector in zip(points, vectors)
    ]


def build_embeddings(settings: Settings) -> Embeddings:
    """Assemble the embeddings model from settings.embedding_model.

    `fake:<dim>` → DeterministicFakeEmbedding (langchain-core built-in; the keyless
    tests/example default — zero external deps, zero keys). `openrouter:<model>` → real
    semantic embeddings over OpenRouter's OpenAI-compatible endpoint, reusing
    OPENROUTER_API_KEY (e.g. `openrouter:google/gemini-embedding-2`, 3072-dim).
    """
    model = settings.embedding_model
    if model.startswith("fake:"):
        return DeterministicFakeEmbedding(size=int(model.split(":", 1)[1]))
    if model.startswith("openrouter:"):
        from .adapters.openrouter_embeddings import OpenRouterEmbeddings

        return OpenRouterEmbeddings(
            model.split(":", 1)[1], settings.openrouter_api_key
        )
    raise NotImplementedError(
        f"unknown embedding spec {model!r}; use fake:<dim> or openrouter:<model>"
    )


# Per-operation → settings field. Empty field falls back to settings.llm_model.
_ROLE_FIELDS = {
    "compile": "llm_model_compile",
    "recall": "llm_model_recall",  # retrieval planning + briefing ask (glance pick borrows it)
    "answer": "llm_model_answer",  # final fast-answer generation
    "glance_pick": "llm_model_glance_pick",  # fast lane's glance pick (weak, reasoning off)
    "call": "llm_model_call",  # the voice call's delegate (fast, reasoning off)
    "deep": "llm_model_deep",
    "skill": "llm_model_skill",  # schema-pack derivation for a user's first compile
    "groom": "llm_model_groom",  # rollover's volume card
    "live_context": "llm_model_live_context",  # briefing-scope evaluation + want_more
    "live_discover": "llm_model_live_discover",  # Live Context stage 1 (small reasoning)
    "live_pick": "llm_model_live_pick",  # Live Context stage 3 (weak, reasoning off)
    "evolve": "llm_model_evolve",  # schema evolve (propose + reorganize)
    "challenge": "llm_model_challenge",  # post-compile coverage challenge (questions + reflection)
    "brief": "llm_model_brief",  # post-compile brief (derived narration on the History timeline)
}

# A role whose own field is empty may borrow ANOTHER role's field before falling all the
# way back to settings.llm_model. Only `live_context` → `recall` today: both are single-shot and
# latency-shaped, so pointing recall at a fast model should route Live Context there too without a
# second env var. Deliberately one hop, no chains — a routing table you have to trace is
# how "which model actually ran?" becomes unanswerable.
# `evolve` borrows `compile`'s model when its own field is empty: schema evolve is the same
# heavy write-side reasoning as a compile (whole-KB reorganization), so a deployment that
# already pointed compile at a strong model should not have to name it twice. One hop.
# `glance_pick` borrows `recall` for the same reason as the Live Context pair: it is one small
# latency-shaped call on the fast lane, and a deployment that already pointed recall at a fast
# model should not have to name a second one. What it does NOT borrow is recall's reasoning
# effort — the pin below is the point of the role.
# `groom` and `skill` borrow `compile` for the same reason and with the opposite outcome from
# `evolve`: both are compile-register judgement (a volume card over closed claims; which schema
# packs a profile needs), so a deployment that pointed compile at a strong model should get it
# here too — but NEITHER has a draft door, so neither is in `AGENT_ROLES`, and a compile pointed
# at a coding agent leaves the borrowed `agent:` spec skipped and the chain on the base model.
# That is the whole fix for the groom job that failed three times on a coding-agent deployment
# with `'agent:codex' names a coding-agent executor, not a chat model`: groom used to ASK FOR
# the compile role by name, which is not a borrow and is therefore not skippable. A role that
# needs a chat model must name its own role, never another role's.
_ROLE_FALLBACK = {
    "answer": "recall",
    "glance_pick": "recall",
    "call": "recall",
    "live_context": "recall",
    "live_discover": "recall",
    "live_pick": "recall",
    "evolve": "compile",
    "challenge": "compile",
    "brief": "compile",
    "groom": "compile",
    "skill": "compile",
}


# Reasoning effort PINNED at construction for the roles whose whole argument is that they
# are cheap. Not settings fields: an effort a deployment could raise would change what the
# Live Context lane costs per tick, which is the one property the three-stage design exists
# to hold. Same mechanism the LLM reranker already uses (`get_reranker`, effort "none").
# OpenRouter specs only — scripted models ignore it, other providers do not take the field.
_ROLE_REASONING_EFFORT = {
    "live_discover": "low",  # judgement about a conversation, in a few dozen tokens
    "live_pick": "none",  # a choice between cards already in front of it
    # The fast lane's glance pick: a choice among titles already in front of it, under an
    # 8-second ceiling it shares with retrieval. A reasoning model missing that ceiling is
    # what the pin fixes — the budget was right and the call was wrong — and raising the
    # budget instead would make every question wait on a pass the answer does not need.
    "glance_pick": "none",
    # The voice call's delegate: somebody is waiting in silence for the first spoken word, and
    # everything this role does — write the question out of a transcript, pick a component
    # path, answer in three sentences from evidence already in front of it — is reading, not
    # deliberation. Pinned for the same reason as the pick: a knob here would be a way to make
    # a call feel broken.
    "call": "none",
}


def resolve_model_name(settings: Settings, role: str = "default") -> str:
    """The model spec for an operation, falling back to settings.llm_model.

    A `scripted:` base model is a deterministic test/demo signal: it overrides any
    per-role routing so a scripted run stays fully keyless and reproducible (env-set
    role models never leak into it).
    """
    if settings.llm_model.startswith("scripted:"):
        return settings.llm_model
    for candidate in (role, _ROLE_FALLBACK.get(role)):
        field = _ROLE_FIELDS.get(candidate) if candidate else None
        value = getattr(settings, field, "") if field else ""
        if not value:
            continue
        if (
            candidate != role
            and value.startswith(AGENT_PREFIX)
            and role not in AGENT_ROLES
        ):
            # A BORROWED `agent:` spec is not a model this role can run — challenge,
            # brief, groom and skill borrow compile's field, and pointing compile at a coding
            # agent must not strand them. The chain keeps falling to the base model instead. A
            # role that names `agent:` in its OWN field is a different matter: that is a stated
            # misconfiguration and `executor_for` refuses it by name.
            continue
        return value
    return settings.llm_model


def resolve_image_mode(requested: str, model: object, model_spec: str) -> str:
    """Resolve auto image delivery against the model that will receive the message."""

    if requested != "auto":
        return requested
    profile = getattr(model, "profile", None) or {}
    if bool(profile.get("image_inputs")):
        return "native"
    known_visual_prefixes = (
        "openrouter:anthropic/claude-haiku-5.5",
        "openai:gpt-5.6",
        "openrouter:openai/gpt-5.6",
        "openai:gpt-6-luna",
        "openrouter:openai/gpt-6-luna",
        "openai:gpt-6-sol",
        "openrouter:openai/gpt-6-sol",
    )
    return "native" if model_spec.strip().lower().startswith(known_visual_prefixes) else "caption"


def usable_model_name(settings: Settings, role: str = "default") -> str:
    """The resolved model spec for a role, or "" when THIS process cannot run it.

    An `openrouter:` spec without OPENROUTER_API_KEY is the keyless state: the engine
    file keeps naming the models the deployment would use with a key (the durable,
    console-visible truth), and every dispatch point that would otherwise build the
    model asks THIS function instead of pinning empty roles into the environment —
    which used to hide the engine's values behind an env lock in the console."""
    name = resolve_model_name(settings, role)
    if name.startswith("openrouter:") and not settings.openrouter_api_key.strip():
        return ""
    if name.startswith(AGENT_PREFIX):
        # A coding agent does not answer an `ainvoke`, so every dispatch point that asks
        # "can THIS process run the role's model" must hear no — and degrade the way it
        # already degrades for a keyless deployment. Agent episode judgement has its own
        # draft door; it never asks this helper for a model or a mechanical fallback.
        return ""
    return name


def can_build_chat_model(settings: Settings, role: str = "default") -> tuple[bool, str]:
    """Can THIS process build the chat model a role runs on — and, when not, why.

    A DRY resolution: the same spec `build_chat_model_for` would use, checked against the
    two conditions that make `_build_from_name` raise, without constructing a client or
    touching the network. `usable_model_name` answers the same question with an empty
    string; this one carries the sentence, because the caller has to print it.

    It exists for the point where an OPTIONAL role's work is ENQUEUED as a job — the
    passive evolve trigger, the post-compile challenge. Asking at processing time is too
    late: the job is already in the queue, and a deployment that can never run it collects
    failed rows the Owner reads as its own breakage. Compile is never asked, because a
    compile is never skipped.

    The two answers are the two keyless states: an `openrouter:` spec with no key, and a
    spec naming a coding-agent executor (which has no `ainvoke` at all — a role that merely
    BORROWS compile's `agent:` spec has already fallen to the base model in
    `resolve_model_name`, so this only fires on one stated in the role's own field).
    """
    spec = resolve_model_name(settings, role)
    if spec.startswith(AGENT_PREFIX):
        return False, (
            f"the {role!r} role resolves to {spec!r}, which names a coding-agent executor "
            f"and not a chat model this process can invoke"
        )
    if spec.startswith("openrouter:") and not settings.openrouter_api_key.strip():
        return False, f"{spec} requires OPENROUTER_API_KEY"
    return True, ""


def _provider_guardrails(settings: Settings) -> dict:
    """The `timeout` / `max_retries` kwargs every real chat model is constructed with.

    `timeout` is the anti-hang guard: a provider connection that stops producing (no error,
    no tokens) otherwise pins the caller forever — a worker job held for 25 minutes with a
    hung OpenRouter call is what put this here. It is set LARGE on purpose (see
    Settings.llm_timeout): killing a slow-but-alive request is the worse failure.

    `max_retries` is langchain's own transient-error retry — the library mechanism is the
    right place to absorb low-frequency 429/5xx flakes, so no call site grows its own loop.

    langchain-openai exposes the timeout field as `request_timeout` with `timeout` as its
    pydantic alias, so the kwarg name here is the portable one; other langchain provider
    integrations accept the same two names. Both are plain constructor fields: `bind_tools`
    and `with_structured_output` re-bind the same configured client and are unaffected.
    """
    return {"timeout": settings.llm_timeout, "max_retries": settings.llm_max_retries}


def _build_from_name(
    name: str,
    settings: Settings,
    *,
    reasoning_effort: str | None = None,
    max_tokens: int | None = None,
) -> BaseChatModel:
    """Assemble a chat model from a spec.

    `scripted:<path>` → a keyless ScriptedChatModel from a JSON script (tests / demos,
    no provider key). `openrouter:<model>` → the OpenAI-compatible OpenRouter endpoint.
    Anything else goes through langchain `init_chat_model` (e.g. `anthropic:claude-sonnet-5`).

    `reasoning_effort` pins the model's reasoning effort at construction (OpenRouter
    `{"reasoning": {"effort": ...}}`) — used for auxiliary calls that must stay cheap,
    like the LLM reranker's `none`. OpenRouter specs only; scripted models ignore it and
    other providers do not take the field.

    `max_tokens` pins a completion budget at construction — used for auxiliary calls
    whose healthy output is small and bounded (the challenge's structured passes), so a
    runaway generation fails cheaply instead of at the provider ceiling. Scripted models
    are local replay and ignore it.

    Every REAL model (both branches, hence every role) is built with the same two provider
    guardrails from settings — see `_provider_guardrails`. The scripted model is local
    replay: no request, nothing to time out or retry.
    """
    if name.startswith(AGENT_PREFIX):
        # An executor is not a chat model (docs/design/coding-agent-mode.md ruling 1). The
        # spec resolves and travels like any other — that is what makes switching executors
        # one edit — but the thing at the end of it is a harness a person's subscription
        # runs, with no `ainvoke` to bind tools to. `executor_for` is the question to ask
        # about `agent:`; this one has no answer.
        raise RuntimeError(
            f"{name!r} names a coding-agent executor, not a chat model: ask "
            "`executor_for(settings, role)` instead of building a model from it"
        )
    if name.startswith("scripted:"):
        return load_scripted_model(name.split(":", 1)[1])
    # Imported lazily: init_chat_model pulls provider extras only when a real model
    # is requested, keeping the scripted/keyless path dependency-free.
    from langchain.chat_models import init_chat_model

    guardrails = _provider_guardrails(settings)
    if name.startswith("openrouter:"):
        key = settings.openrouter_api_key
        if not key:
            raise RuntimeError("openrouter:<model> requires OPENROUTER_API_KEY")
        extra: dict = {}
        if max_tokens:
            extra["max_tokens"] = max_tokens
        if reasoning_effort:
            extra["extra_body"] = {"reasoning": {"effort": reasoning_effort}}
        if name.startswith("openrouter:anthropic/claude-"):
            # Claude caching is opt-in. The top-level flag lets the provider advance
            # the cache breakpoint with each turn, using its default five-minute TTL.
            extra.setdefault("extra_body", {})["cache_control"] = {"type": "ephemeral"}
        if settings.openrouter_provider_order.strip():
            # OpenRouter provider routing pin: restrict which upstream providers may
            # serve the request. Without it OpenRouter can fall back to third-party
            # resellers of the same model — different quantization, different behavior,
            # silently. https://openrouter.ai/docs/features/provider-routing
            extra.setdefault("extra_body", {})
            extra["extra_body"] |= {
                "provider": {
                    "order": [
                        part.strip()
                        for part in settings.openrouter_provider_order.split(",")
                        if part.strip()
                    ],
                    "allow_fallbacks": settings.openrouter_allow_fallbacks,
                }
            }
        return init_chat_model(
            name.split(":", 1)[1],
            model_provider="openai",
            base_url="https://openrouter.ai/api/v1",
            api_key=key,
            **extra,
            **guardrails,
        )
    if max_tokens:
        guardrails = {**guardrails, "max_tokens": max_tokens}
    return init_chat_model(name, **guardrails)


def build_chat_model_for(settings: Settings, role: str = "default") -> BaseChatModel:
    """Build the chat model routed for a given operation (compile/recall/deep/skill)."""
    return _build_from_name(resolve_model_name(settings, role), settings)


def build_chat_model(settings: Settings) -> BaseChatModel:
    """Back-compat: the default-role chat model (settings.llm_model)."""
    return build_chat_model_for(settings, "default")


# ────────────────────────────────────────────────────────────────────── the executor
#
# WHO runs a role's rounds. Every role in this file has had exactly one possible body — a
# langchain `BaseChatModel` assembled from its spec — and the compile role now has two: that
# model, or a coding agent running under the Owner's own subscription
# (docs/design/coding-agent-mode.md). The choice is spelled where the model is spelled, as a
# spec (`agent:codex` beside `openrouter:…`), because switching bodies is a strategy edit and
# not a deployment rebuild (ruling 1, story 2.10).

#: The spec prefix that names an executor rather than a model.
AGENT_PREFIX = "agent:"

#: The harnesses this version knows. Codex first, Claude Code beside it; Kimi waits for a
#: headless mode that carries a structured flow and reports tokens (§0, third ruling). A name
#: outside this set is a typo, and a typo that started the stack would be found by a compile
#: job that never ran.
#:
#: Read off the backend registry rather than spelled again: backends are data (ruling 9), and
#: a second list of their names is a second thing to keep in step.
AGENT_BACKENDS: tuple[str, ...] = tuple(_BACKEND_MANIFESTS)

#: Both authoring roles have persisted draft doors. Other roles still need chat models;
#: brief narration for an agent compile is supplied by the Steward through draft finish.
AGENT_ROLES: frozenset[str] = frozenset({"compile", "evolve"})


@dataclass(frozen=True)
class Executor:
    """Who drives one role's rounds, resolved once and read by everybody.

    `kind` is the fork every caller branches on; `spec` is the resolved model spec exactly as
    `resolve_model_name` returned it (so a job record can name what ran); `backend` is the
    harness for an agent executor and None for a model.
    """

    kind: str  #: "langchain" | "agent"
    spec: str
    backend: str | None = None

    @property
    def is_agent(self) -> bool:
        return self.kind == "agent"


def executor_for(settings: Settings, role: str = "compile") -> Executor:
    """The body that runs `role`'s rounds in this deployment.

    An ordinary spec (including `scripted:`, including an empty one) is a langchain model, as
    it has always been. `agent:<backend>` is a coding agent, and two things are refused here
    rather than discovered later: a backend nothing can launch, and an `agent:` spec STATED
    for a role that has no CLI to drive it — in the role's own field, or as the base
    `LLM_MODEL` every role ends at. A role that would merely have BORROWED compile's agent
    spec through `_ROLE_FALLBACK` (challenge, brief, groom, skill) never gets here:
    `resolve_model_name` skips the borrowed spec and falls to the base model, so pointing
    compile at an agent does not strand the roles that need chat models. Both refusals raise naming the role, and `build_context`
    asks about every role so they land at startup instead of on the first job of that kind.
    """
    spec = resolve_model_name(settings, role)
    if not spec.startswith(AGENT_PREFIX):
        return Executor(kind="langchain", spec=spec, backend=None)
    backend = spec[len(AGENT_PREFIX) :].strip()
    if role not in AGENT_ROLES:
        own = getattr(settings, _ROLE_FIELDS.get(role, ""), "") if role in _ROLE_FIELDS else ""
        where = (
            f"PNEUMA_KNOWLEDGE_LLM_MODEL_{role.upper()}"
            if own
            else "the base PNEUMA_KNOWLEDGE_LLM_MODEL"
        )
        raise ValueError(
            f"the {role!r} role resolves to {spec!r} through {where}, and only "
            f"{sorted(AGENT_ROLES)} may run on a coding agent in this version: give "
            f"{role!r} a model there"
        )
    if backend not in AGENT_BACKENDS:
        raise ValueError(
            f"the {role!r} role names an unknown coding agent {backend!r}; "
            f"shipped backends: {', '.join(AGENT_BACKENDS)}"
        )
    return Executor(kind="agent", spec=spec, backend=backend)


def check_executors(settings: Settings) -> None:
    """Resolve every role's executor, so a bad one fails at startup and names the role."""
    for role in ("default", *_ROLE_FIELDS):
        executor_for(settings, role)


#: Which (spec, variable) pairs this process has already said the sentence about. A process
#: builds a context once (the API, the worker) or once per command (`pkc`), and a reminder
#: repeated on every build would train the reader to skip it.
_EMBEDDING_KEY_WARNED: set[tuple[str, str]] = set()
#: Collections this process has already said were created empty — one line each, not one per build.
_FRESH_COLLECTION_WARNED: set[str] = set()


def warn_fresh_collection(collection: str) -> str:
    """One WARNING, once per process per collection, when the vector collection was created.

    Same posture as `warn_missing_embedding_key`: L0, L1 and canonical are untouched, so
    this warns and returns rather than refusing to start. It exists because the failure it
    names is otherwise SILENT — a renamed collection answers every question, just without
    the half of the evidence that lives in vectors."""
    notice = fresh_collection_notice(collection)
    if collection not in _FRESH_COLLECTION_WARNED:
        _FRESH_COLLECTION_WARNED.add(collection)
        log.warning("%s", notice)
    return notice


def warn_missing_embedding_key(settings: Settings) -> str:
    """One WARNING, once per process, when the embedding model needs a key nobody set.

    Beside `check_executors` because it answers the same kind of question at the same moment:
    who does the work this deployment configured, and can they. The difference is the verdict
    — a role that names a harness nothing can launch is a misconfiguration the stack refuses
    to start on, while a missing embedding key leaves L0, L1 and canonical entirely usable.
    So this warns and returns; only L2 is affected, and it is affected loudly.

    Returns what it said, so a caller with a face of its own (`app.py up`) can print the same
    text rather than compose a second one.
    """
    spec = str(settings.embedding_model or "")
    if settings.semantic_retrieval == "off":
        notice = embedding_key_notice(spec, "", "off")
        if (spec, "off") not in _EMBEDDING_KEY_WARNED:
            _EMBEDDING_KEY_WARNED.add((spec, "off"))
            log.info("%s", notice)
        return notice
    requirement = embedding_key_requirement(spec)
    if requirement is None:
        return ""
    env_var, field = requirement
    notice = embedding_key_notice(spec, str(getattr(settings, field, "") or ""))
    if not notice:
        return ""
    if (spec, env_var) not in _EMBEDDING_KEY_WARNED:
        _EMBEDDING_KEY_WARNED.add((spec, env_var))
        log.warning("%s", notice)
    return notice


class AgentProbeFailed(RuntimeError):
    """The configured coding agent is not usable, and the message says exactly why."""


async def probe_compile_executor(settings: Settings) -> None:
    """Are this deployment's compile/evolve harnesses actually live? (§8, ruling 9.)

    Asked once, at startup, by the process that will LAUNCH it — and fatal when the answer is
    no, because the alternative is a queue that fills up while every round dies on a binary
    that is not there or a login nobody finished. Liveness, never a version.

    Three conditions, all of them about "will this process launch a harness":

    * the compile or evolve role runs on an agent;
    * this deployment is in the unattended posture — interactively the Owner's own session IS
      the harness, and probing would test something nothing here is going to start;
    * `AGENT_PROBE_ON_START` is on, which is the switch a test or a CI job flips when the
      binary on PATH is a fake and a login is not a thing that exists.
    """
    if not (settings.agent_unattended and settings.agent_probe_on_start):
        return
    from .coding_agent.backends import backend as backend_manifest
    from .coding_agent.probe import probe

    probed: set[str] = set()
    for role in ("compile", "evolve"):
        executor = executor_for(settings, role)
        if not executor.is_agent or executor.spec in probed:
            continue
        manifest = backend_manifest(str(executor.backend))
        result = await probe(manifest)
        if not result.ok:
            raise AgentProbeFailed(
                f"this deployment runs {role} with {executor.spec} and that harness is not usable: "
                f"{result.reason}. Fix it, or point PNEUMA_KNOWLEDGE_LLM_MODEL_{role.upper()} at a model."
            )
        log.info("%s executor %s: %s", role, executor.spec, result.reason)
        probed.add(executor.spec)


# --------------------------------------------------------------- observability (Langfuse)
#
# Langfuse is a *service* dependency only — core never imports it (architecture.md §2).
# The service builds a langchain CallbackHandler and injects it into the core LLM call
# sites via `callbacks`. See docs/reference/observability.md.


def _import_langfuse():  # pragma: no cover - thin import shim (monkeypatched in tests)
    """Lazy import so the keyless path (and core) never pulls langfuse.

    Split out as a seam: tests monkeypatch this to assert the has-key build branch
    without importing the real client or touching the network.
    """
    from langfuse import Langfuse
    from langfuse.langchain import CallbackHandler

    return Langfuse, CallbackHandler


def build_langfuse_handler(settings: Settings):
    """Build a langfuse langchain CallbackHandler, or None when unconfigured.

    Graceful degradation: if any of the three LANGFUSE_* settings is empty, tracing is
    off and this returns None — every core call site then runs with callbacks=[] (a
    byte-for-byte no-op, keyless tests unaffected). When all three are present it
    initializes the global Langfuse client (public/secret key + host) and returns a
    CallbackHandler bound to it. langfuse v3: the handler reads the process-global client
    that the `Langfuse(...)` constructor configures.
    """
    if not (
        settings.langfuse_secret_key
        and settings.langfuse_public_key
        and settings.langfuse_base_url
    ):
        return None
    Langfuse, CallbackHandler = _import_langfuse()
    Langfuse(
        public_key=settings.langfuse_public_key,
        secret_key=settings.langfuse_secret_key,
        host=settings.langfuse_base_url,
    )
    return CallbackHandler()


def llm_call_config(
    ctx: "AppContext",
    *,
    operation: str,
    user_id: str,
    extra: dict | None = None,
) -> dict:
    """Assemble the {callbacks, trace_metadata} kwargs a core LLM call site accepts.

    Unified trace metadata (filterable in Langfuse): operation, user_id, env, app,
    plus caller `extra` (skill_version for compile; snapshot_ref for recall/briefing).
    Trace-size discipline (docs/reference/observability.md): ids / counts only — never a
    key, never a slab of canonical body. None-valued extras are dropped. When tracing is
    off the callbacks list is empty and the core call runs exactly as before.
    """
    handler = ctx.langfuse_handler()
    metadata: dict = {
        "operation": operation,
        "user_id": str(user_id),
        "env": "local",
        "app": "pneuma-knowledge-compiler",
    }
    if extra:
        metadata.update({k: v for k, v in extra.items() if v is not None})
    # Group a multi-round tool loop into ONE Langfuse session. Every `invoke` inside a loop
    # creates its own root trace, so a compile job's rounds used to land as N unrelated
    # traces — the job as a whole was not observable, only its individual model calls, and
    # reconstructing it meant joining on metadata by hand. `langfuse_session_id` /
    # `langfuse_user_id` are the langchain integration's reserved metadata keys; they are
    # additive and inert when tracing is off.
    session = metadata.get("job_id") or metadata.get("briefing_id") or metadata.get("snapshot_ref")
    if session:
        metadata["langfuse_session_id"] = f"{operation}:{session}"
    metadata["langfuse_user_id"] = str(user_id)
    return {
        "callbacks": [handler] if handler is not None else [],
        "trace_metadata": metadata,
    }


@dataclass
class AppContext:
    settings: Settings
    store: PostgresStore
    canonical: GitCanonicalStore
    lexical: MeiliLexicalIndex
    vectors: QdrantVectorIndex | None
    embeddings: Embeddings | None
    registry: AdapterRegistry
    media: S3MediaStore | None = None
    # Persisted declarations win; absent personal facts remain unstated.
    # Directly constructed contexts also use the unstated provider.
    user_info: UserInfoProvider = field(default_factory=UnstatedUserInfoProvider)
    # Lazily built per role so build_context (used widely by tests with the default
    # openai:… model) never eagerly imports a provider client — a role's chat model is
    # only assembled when an endpoint first needs it, then reused.
    _chat_models: dict[str, BaseChatModel] = field(default_factory=dict, repr=False)
    # Langfuse handler: built once, reused across calls (the underlying client batches).
    # `_langfuse_built` distinguishes "not yet attempted" from "attempted, no keys → None".
    _langfuse_handler: object | None = field(default=None, repr=False)
    _langfuse_built: bool = field(default=False, repr=False)
    # Lazily built claim reranker (core Reranker port), or None while
    # settings.recall_rerank_model is empty — the fast lane treats None as "pass off".
    _reranker: object | None = field(default=None, repr=False)
    # Lazily built evidence scorer (core EvidenceScorer port), or None while the deployment
    # composes `select`'s context with the recall model — which the fast lane reads as
    # "keep the model selector". Built once and reused: it holds an httpx client.
    _evidence_scorer: object | None = field(default=None, repr=False)
    # Lazily built supplementary web search (core WebSearch port), or None while the
    # deployment has not enabled one. Built once and reused: it holds an httpx client.
    _web_search: object | None = field(default=None, repr=False)
    _web_search_built: bool = field(default=False, repr=False)
    # The console Steward session's transcript store (`coding_agent/steward_turns.py`), built
    # on first use. Ephemeral rows, neither authority nor kept record — see the table comment.
    _steward_turns: object | None = field(default=None, repr=False)

    def get_web_search(self):
        """The configured supplementary internet search, or None when the deployment is
        not offering one.

        None and "unavailable" are different things and both matter: None means the
        deployment said no, and an adapter answering `available() is False` means it was
        wired but has no key. Either way core never offers the `web` lookup kind, but only
        the second is a misconfiguration worth an operator's attention."""
        if not self.settings.live_web_search:
            return None
        if not self._web_search_built:
            from .adapters.openrouter_web_search import OpenRouterWebSearch

            self._web_search = OpenRouterWebSearch(
                self.settings.openrouter_api_key,
                self.settings.live_web_search_model,
            )
            self._web_search_built = True
        return self._web_search

    def get_reranker(self):
        """The configured claim reranker, or None when reranking is off (empty model).

        Provider selection by spec shape:
          "llm"        → LLMReranker on the recall-role model, reasoning effort pinned to
                         none — the default provider (input-heavy, output-tiny, no extra
                         service dependency).
          "llm:<spec>" → LLMReranker on that chat spec, same effort pin.
          "<model>"    → the OpenRouter /rerank endpoint (e.g. cohere/rerank-4-pro) — a
                         dedicated cross-encoder billed per search unit, for workloads
                         where a purpose-built scorer earns its fee.
        Measured on LoCoMo-refined: neither provider beat plain capped retrieval, which
        is why the knob itself defaults OFF."""
        spec = self.settings.recall_rerank_model.strip()
        if not spec:
            return None
        if self._reranker is None:
            if spec == "llm" or spec.startswith("llm:"):
                from .adapters.llm_rerank import LLMReranker

                model_spec = (
                    spec.split(":", 1)[1]
                    if ":" in spec
                    else resolve_model_name(self.settings, "recall")
                )
                self._reranker = LLMReranker(
                    _build_from_name(model_spec, self.settings, reasoning_effort="none")
                )
            else:
                from .adapters.openrouter_rerank import OpenRouterReranker

                self._reranker = OpenRouterReranker(
                    spec, self.settings.openrouter_api_key
                )
        return self._reranker

    def get_evidence_scorer(self):
        """The configured evidence scorer, or None while `select` is composed by the model.

        None is the historical lane, not a degradation: the fast lane reads it as "the
        recall model selects". A deployment that asked for a scorer and did not say which
        one — or named a provider nothing implements, or has no key for the one it named —
        is misconfigured, and a misconfiguration that silently answers with the OTHER
        selector is the expensive kind, so it raises with the setting named.

        Provider selection by spec shape, as `get_reranker` does:
          "typesafe:<model>" → `TypeSafeEvidenceScorer` on OpenRouter's decisions route,
                               e.g. `typesafe:jev-1.13-20260917` → `typesafe/jev-…`.
        """
        if self.settings.recall_evidence_selector != "scorer":
            return None
        if self._evidence_scorer is None:
            spec = self.settings.recall_evidence_scorer.strip()
            if not spec:
                raise RuntimeError(
                    "recall_evidence_selector is 'scorer' but recall_evidence_scorer is "
                    "empty — name the scorer (e.g. typesafe:jev-1.13-20260917)"
                )
            provider, _, model = spec.partition(":")
            if provider != "typesafe" or not model:
                raise RuntimeError(
                    f"recall_evidence_scorer {spec!r} names no known scorer provider; "
                    "the shipped one is typesafe:<model>"
                )
            if not self.settings.openrouter_api_key:
                raise RuntimeError(
                    "recall_evidence_scorer needs an OPENROUTER_API_KEY to reach the "
                    "decisions route"
                )
            from .adapters.typesafe_scorer import TypeSafeEvidenceScorer

            self._evidence_scorer = TypeSafeEvidenceScorer(
                f"typesafe/{model}", self.settings.openrouter_api_key
            )
        return self._evidence_scorer

    @property
    def steward_turns(self):
        """The durable half of a console Steward session's transcript (ruling 13).

        Lazy and built from the same pool as everything else, so an AppContext assembled
        without Postgres (the keyless command tests) never touches it — and so a test that
        wants the in-memory double sets `_steward_turns` and this returns it unchanged.
        """
        if self._steward_turns is None:
            from .adapters.postgres import PostgresStewardTurnStore

            self._steward_turns = PostgresStewardTurnStore(self.store)
        return self._steward_turns

    @property
    def compile_executor(self) -> Executor:
        """Who runs this deployment's compile rounds — one resolution, read by the worker and
        the API alike, so what the queue does and what the console says cannot disagree."""
        return executor_for(self.settings, "compile")

    def get_chat_model(self, role: str = "default") -> BaseChatModel:
        # Keyed by resolved model spec, not role: roles sharing a spec (all-scripted,
        # or compile+recall both on one model) share one instance — which also keeps a
        # scripted model's replay cursor shared across roles, as tests expect.
        name = resolve_model_name(self.settings, role)
        # The challenge role carries its completion budget (see the settings comment):
        # keyed as spec+cap so a compile/recall role sharing the same spec keeps its
        # uncapped instance. Scripted models stay on the plain key — they are local
        # replay, and a forked instance would split the shared cursor tests rely on.
        max_tokens = (
            self.settings.challenge_max_output_tokens
            if role == "challenge" and not name.startswith("scripted:")
            else 0
        )
        # A pinned reasoning effort forks the cache key the same way `max_tokens` does:
        # `live_pick`, `glance_pick` and `recall` routinely resolve to the SAME spec (both
        # picks borrow recall's field when their own is empty), and a shared instance would
        # silently give one of them the other's effort — which is exactly the bug the
        # `glance_pick` role exists to end.
        effort = (
            _ROLE_REASONING_EFFORT.get(role, "")
            if not name.startswith("scripted:")
            else ""
        )
        key = name
        if max_tokens:
            key = f"{key}#max_tokens={max_tokens}"
        if effort:
            key = f"{key}#effort={effort}"
        if key not in self._chat_models:
            self._chat_models[key] = _build_from_name(
                name,
                self.settings,
                max_tokens=max_tokens or None,
                reasoning_effort=effort or None,
            )
        return self._chat_models[key]

    def langfuse_handler(self):
        """The reusable langfuse CallbackHandler, or None when tracing is unconfigured."""
        if not self._langfuse_built:
            self._langfuse_handler = build_langfuse_handler(self.settings)
            self._langfuse_built = True
        return self._langfuse_handler

    async def flush_traces(self) -> None:
        """Flush buffered traces to Langfuse. No-op when tracing is off or unused.

        Short-lived processes (the compile worker per job; example scripts before exit)
        must flush or the background batch is lost when the process ends. This does NOT
        force-build the handler: a context that never ran a traced LLM call (e.g. a
        pure-ingest test) flushes nothing and touches no network.

        `asyncio.to_thread`, not real async: the langfuse SDK client is synchronous and
        `flush()` blocks on an HTTP round trip. It is moved off the loop, not made async.
        """
        if not self._langfuse_built or self._langfuse_handler is None:
            return
        import asyncio

        from langfuse import get_client

        await asyncio.to_thread(get_client().flush)

    async def aclose(self) -> None:
        await self.flush_traces()
        await self.store.aclose()
        await self.lexical.aclose()
        if self.vectors is not None:
            await self.vectors.aclose()
        if self.media is not None:
            await self.media.aclose()
        if self._reranker is not None:
            await self._reranker.aclose()
        if self._evidence_scorer is not None:
            await self._evidence_scorer.aclose()
        if self._web_search is not None:
            await self._web_search.aclose()


async def build_context(
    settings: Settings,
    *,
    probe_agent: bool = True,
    probe_embedding: bool = True,
    semantic: bool = True,
    application_name: str | None = None,
    apply_schema: bool = True,
) -> AppContext:
    """Assemble the adapter singletons and bring their connections up on the CALLER's
    event loop (pool open, collection probe). Everything the constructors used to do
    eagerly — opening the PG pool, probing the Qdrant collection, probing the embedding
    dimension — is I/O, so it happens here under await rather than inside `__init__`.

    `probe_agent=False` is for a process that will never launch a harness because it IS the
    harness's hand: every `pkc` command builds a context, and probing a coding agent once per
    command would cost seconds per call and, inside a session of that very harness, would
    launch it from within itself.

    `probe_embedding=False` is for the same process: with semantic retrieval on, learning the
    embedding dimension costs one model call over the network (a second per `pkc` command,
    measured), and a process that only reads can adopt the dimension the Qdrant collection
    already has. Only when no collection exists yet is the model asked, because then one has
    to be created at the model's dimension. The engine keeps probing at boot: that is where a
    model changed under an existing collection must be refused, not at the first upsert.

    `semantic=False` builds the context WITHOUT the embedding model and the vector index, for
    a command whose whole reach is L0 and the files beside the engine — `pkc profile`, which
    writes `engine/persona/profile.yaml` and the row that moves with it. Assembling the
    embedding model there is not merely wasted work: a spec that needs a key nobody has stored
    yet REFUSES to construct, so the Owner's own name would be unrecordable on exactly the
    machine that has not been given its key — which is the documented cold start (`pkchome
    setup` first, key second). The flag narrows this process's context; it never changes what
    the deployment is. `settings.semantic_retrieval` still says `on`, and the next process
    that actually reaches L2 builds both.

    `apply_schema=False` is for every process that is not the engine: it CHECKS the schema
    marker instead of running the bootstrap batch (`PostgresStore.ensure_schema`), and
    applies only when this build's schema text is not the one the database already carries.
    That batch is DDL — `CREATE INDEX IF NOT EXISTS` takes a ShareLock on its table even
    when the index is already there — and a `pkc` command running it every fifteen minutes
    beside a live engine deadlocked the engine's own rebuild. The engine keeps applying
    unconditionally: one long-lived process per deployment, one batch per start, and the
    repair point an operator restarts INTO.
    """
    # Who runs each role, before anything is built: an `agent:` spec on a role that cannot
    # be driven by a CLI, or a harness nothing can launch, is a misconfiguration the stack
    # must refuse to start on rather than discover on the first job of that kind.
    check_executors(settings)
    # Not a gate: the embedding key is missing or it is not, and either way everything below
    # this line is built. What it must not do is stay silent (§3.1).
    warn_missing_embedding_key(settings)
    if probe_agent:
        await probe_compile_executor(settings)

    # A stop during startup must close the adapters already opened, even before an
    # AppContext exists for the API lifespan or worker to close.
    async with AsyncExitStack() as cleanup:
        # Named by process role (`application_name` if the caller states one, else this
        # task's `connection_role()`), never over a name the operator's DSN already carries.
        store = PostgresStore(
            settings.pg_dsn, application_name=application_name or connection_role()
        )
        cleanup.push_async_callback(store.aclose)
        await store.open()
        # The engine applies; everybody else asks first (see the docstring).
        if apply_schema:
            await store.apply_schema()
        else:
            await store.ensure_schema()

        embeddings = None
        vectors = None
        if settings.semantic_retrieval == "on" and semantic:
            embeddings = build_embeddings(settings)
            dim = None
            if not probe_embedding:
                dim = await existing_dimension(
                    settings.qdrant_url,
                    settings.qdrant_collection,
                    timeout=settings.qdrant_timeout_s,
                )
            if dim is None:
                dim = len(await embeddings.aembed_query("dimension probe"))

        lexical = MeiliLexicalIndex(settings.meili_url, settings.meili_key)
        cleanup.push_async_callback(lexical.aclose)
        if embeddings is not None:
            vectors = QdrantVectorIndex(
                settings.qdrant_url,
                dim,
                collection=settings.qdrant_collection,
                timeout=settings.qdrant_timeout_s,
                upsert_batch=settings.qdrant_upsert_batch,
            )
            cleanup.push_async_callback(vectors.aclose)
            if await vectors.ensure_collection():
                warn_fresh_collection(settings.qdrant_collection)
        canonical = GitCanonicalStore(settings.canonical_root)
        media = S3MediaStore(
            bucket=settings.media_s3_bucket,
            endpoint_url=settings.media_s3_endpoint_url,
            access_key=settings.media_s3_access_key,
            secret_key=settings.media_s3_secret_key,
            region=settings.media_s3_region,
        )

        cleanup.push_async_callback(media.aclose)

        registry = AdapterRegistry()
        registry.register(PlainConversationAdapter(), kind="conversation")
        registry.register(
            ContextStreamAdapter(), kind="conversation", mime=CONTEXT_STREAM_MIME
        )
        registry.register(MarkdownDocumentAdapter(), kind="document")

        # Profile lookup has no model dependency; the store carries explicit declarations.
        user_info = PersistedUserInfoProvider(
            persisted_lookup=store.get_user_profile,
        )

        register_components(
            settings, store=store, canonical=canonical, user_info=user_info
        )

        ctx = AppContext(
            settings=settings,
            store=store,
            canonical=canonical,
            lexical=lexical,
            vectors=vectors,
            embeddings=embeddings,
            registry=registry,
            media=media,
            user_info=user_info,
        )
        cleanup.pop_all()  # The completed context now owns the adapters.
        return ctx


def register_components(
    settings: Settings, *, store, canonical, user_info=None
) -> list[str]:
    """Register the index components `settings.components` names — the application seam
    core leaves open (components/__init__.py). Unknown names fail loudly at startup rather
    than silently enabling nothing. Returns the enabled names, for logs and tests.

    `user_info` is the profile provider: a component that has to normalize instants into the
    SUBJECT's calendar resolves the zone exactly as compile does (provider → profile →
    `settings.default_timezone`), and can only do that if it can read the profile.

    `canonical` is narrowed to `CanonicalReadOnly` here, at the one place a component is
    handed the library. That is invariant I7's mechanism rather than its restatement: a
    component reads canonical to index it, and the only route from what it indexed into the
    library is an ordinary compile, under the contract and the gate."""
    from pneuma_knowledge_core.components import CanonicalReadOnly, register_component

    from .components.attention import AttentionComponent
    from .components.people import PeopleComponent
    from .components.time import TimeComponent
    from .skills import path_templates_for

    # The library itself, before it is narrowed: the templates lookup below reads the skill
    # manifest, which lives in the same repo but off the compile gate, and is a SERVICE
    # concern rather than one of the reads a component is given.
    store_canonical = canonical
    canonical = CanonicalReadOnly(canonical)

    async def templates(user_id: str) -> list[str]:
        """The user's declared path families, read-only — handed to a component as a plain
        callable, the same shape as `user_info`."""
        return await path_templates_for(settings, store_canonical, UserId(user_id))

    enabled: list[str] = []
    for name in (n.strip() for n in settings.components.split(",")):
        if not name:
            continue
        if name == "people":
            register_component(
                PeopleComponent(settings.people_family, content=store, canonical=canonical)
            )
        elif name == "time":
            register_component(
                TimeComponent(
                    content=store,
                    canonical=canonical,
                    user_info=user_info,
                    default_timezone=settings.default_timezone,
                )
            )
        elif name == "attention":
            register_component(
                AttentionComponent(
                    content=store,
                    canonical=canonical,
                    templates=templates,
                    half_life_days=settings.attention_half_life_days,
                    window_days=settings.attention_window_days,
                    evidence_chars=settings.attention_evidence_chars,
                )
            )
        else:
            raise ValueError(
                f"unknown index component {name!r} in PNEUMA_KNOWLEDGE_COMPONENTS; "
                "shipped: people, time, attention"
            )
        enabled.append(name)
    return enabled
