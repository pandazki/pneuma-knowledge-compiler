"""`library_ref` names the canonical HEAD SAMPLED WHEN THE CONSULTATION BEGAN.

A compile landing during retrieval must not replace the opening HEAD sample with the
new HEAD in the kept consultation record. Evidence faces may still read live state.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from types import SimpleNamespace

from pneuma_knowledge_service.api.routes import v1 as v1_module
from pneuma_knowledge_service.api.routes.v1 import (
    RecallIn,
    drain_recording_tasks,
    recall,
)

@dataclass
class _FakeDeepAnswer:
    answer: str = "答案。"
    used_claims: tuple = ()
    used_windows: tuple = ()
    trail: list = field(default_factory=list)
    glance_chars: int = 0
    read_documents: tuple = ()
    image_count: int = 0
    image_mode: str = "caption"
    stages: tuple = ()
    evidence_manifest: tuple = ()
    token_usage: dict = field(default_factory=lambda: {"total_tokens": 1})


class _Store:
    def __init__(self) -> None:
        self.rows: list = []

    async def create_consultation(self, user, record) -> str | None:  # noqa: ANN001
        await asyncio.sleep(0)
        self.rows.append(record)
        return None


class _MovingCanonical:
    """A canonical whose HEAD advances the moment the lane starts running."""

    def __init__(self) -> None:
        self.head = "commit-before"

    async def snapshots(self, user):  # noqa: ANN001
        return [SimpleNamespace(ref=self.head)]

    async def list(self, user, *, at=None):  # noqa: ANN001, A003
        """An empty library, READABLE. Since the archive pin a failed canonical read refuses
        the lane (`v1.CanonicalUnavailable` → 503), so a canonical that could not answer
        `list` would never reach the recording this test is about."""
        return []


async def _no_profile(user):  # noqa: ANN001
    raise RuntimeError("no profile provider in this test")


def _request(store, canonical) -> SimpleNamespace:  # noqa: ANN001
    ctx = SimpleNamespace(
        canonical=canonical,
        user_info=SimpleNamespace(get_profile=_no_profile),
        langfuse_handler=lambda: None,
        lexical=None,
        vectors=None,
        embeddings=None,
        media=object(),
        store=store,
        get_chat_model=lambda role="default": None,
        settings=SimpleNamespace(
            recall_answer_style="conversational",
            llm_model="scripted:library-ref-test",
            openrouter_api_key="",
        ),
    )
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(ctx=ctx)))


async def test_the_ref_is_the_head_sampled_when_the_consultation_began(monkeypatch):
    """A compile lands while the lane is running. The record keeps the sample it took when
    the consultation began — resolving HEAD again at the end would name a state no face was
    read from either, and would only move the same uncertainty to the other end."""
    store = _Store()
    canonical = _MovingCanonical()

    async def fake_deep(*_args, **_kwargs):
        canonical.head = "commit-after"  # a compile lands while the lane is running
        return _FakeDeepAnswer()

    monkeypatch.setattr(v1_module, "deep_recall", fake_deep)

    await recall(
        "u-mei",
        RecallIn(query="阿宝在盯哪条线？", mode="deep", visitor_class="audit"),
        _request(store, canonical),
    )
    # The route emits and returns; the write is a detached task (routes/v1.py
    # `_spawn_recording`), so the record is read after that task has had its moment.
    await drain_recording_tasks(5.0)

    [record] = store.rows
    assert record.library_ref == "commit-before"
