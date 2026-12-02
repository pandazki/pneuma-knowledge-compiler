"""A Postgres restart mid-drain: the worker waits it out, puts back the job it was running,
and drains the queue afterwards — in the same process, which never exits.

This is the live failure, reproduced: a job's body holds a pooled connection, Postgres is
restarted under it, and the next statement on that connection fails the way the engine's
did (`server closed the connection unexpectedly` / `terminating connection due to
administrator command`).

It only changes containers allocated by scripts/test_middleware.py, after checking
the disposable project labels and the exact loopback port mapping. Other stacks skip.
"""

from __future__ import annotations

import asyncio
import subprocess
from types import SimpleNamespace
from unittest.mock import AsyncMock

import psycopg
import pytest

from pneuma_knowledge_service.adapters.postgres import PostgresStore
from pneuma_knowledge_service.job_lanes import DERIVED_LANE
from pneuma_knowledge_service.wiring import executor_for
from pneuma_knowledge_service.workers import compile_worker

from disposable_middleware import disposable_container


@pytest.fixture(autouse=True)
def outage_container(settings):
    container = disposable_container("postgres", settings.pg_dsn, 5432)
    if not container:
        pytest.skip("outage tests require middleware allocated by scripts/test_middleware.py")
    return container


async def _statuses(store: PostgresStore, user, *job_ids: str) -> list[str]:  # noqa: ANN001
    try:
        return [getattr(await store.get_job(user, j), "status", "") for j in job_ids]
    except (psycopg.OperationalError, psycopg.InterfaceError):
        return []  # the database is still coming back; ask again


async def test_the_worker_rides_out_a_postgres_restart(settings, user, monkeypatch, capsys, outage_container):
    container = outage_container

    store = PostgresStore(settings.pg_dsn, application_name="pkc-test-outage-worker")
    await store.open()
    await store.apply_schema()
    monkeypatch.setattr(compile_worker, "INFRA_BACKOFF_START_S", 0.5)
    monkeypatch.setattr(compile_worker, "INFRA_BACKOFF_MAX_S", 2.0)
    monkeypatch.setattr(compile_worker, "IDLE_SWEEP_S", 0.1)
    # Each pytest case owns a new event loop; locks cannot cross those loops.
    monkeypatch.setattr(compile_worker, "_CLAIM_GATE", asyncio.Lock())
    compile_worker._INFRA_INTERRUPTIONS.clear()

    held = asyncio.Event()
    restarted = asyncio.Event()
    runs: list[str] = []

    async def body(ctx, user_id, job):  # noqa: ANN001
        runs.append(job.job_id)
        if len(runs) == 1:
            # Hold one pooled connection across the restart, as the live worker did.
            async with store._pool.connection() as conn:
                held.set()
                await restarted.wait()
                await conn.execute("SELECT 1")  # the connection the restart killed
        await ctx.store.complete(user_id, job.job_id, ok=True, detail="indexed")

    monkeypatch.setattr(compile_worker, "process_index_job", body)
    first = await store.enqueue(user, "index", {})
    second = await store.enqueue(user, "index", {})
    config = settings.model_copy(update={
        # This tenant only: the drain never looks at any other row on the shared database.
        "worker_tenants": str(user),
        "llm_model_compile": "openrouter:x/compile",
        "llm_model_evolve": "openrouter:x/evolve",
    })
    ctx = SimpleNamespace(
        settings=config, store=store, vectors=None, lexical=None, media=None,
        compile_executor=executor_for(config, "compile"), flush_traces=AsyncMock(),
    )

    task = asyncio.create_task(compile_worker.drain_forever(ctx, None))
    try:
        async with asyncio.timeout(30):
            await held.wait()
        await asyncio.to_thread(
            subprocess.run, ["docker", "restart", "-t", "5", container],
            check=True, capture_output=True, timeout=120,
        )
        restarted.set()
        async with asyncio.timeout(120):
            while await _statuses(store, user, first, second) != ["done", "done"]:
                if task.done():
                    await task
                    pytest.fail("the drain exited")
                await asyncio.sleep(0.2)
        assert not task.done(), "the drain exited"
    finally:
        restarted.set()
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    try:
        assert runs == [first, first, second]
        rows = {r["job_id"]: r for r in await store.list_jobs(user)}
        assert rows[first]["ok"] is True and rows[second]["ok"] is True
        out = capsys.readouterr().out
        # The lane that met it names itself: these are `index` jobs, so the derived lane
        # waited the restart out while the canonical lane went on sweeping (`job_lanes.py`).
        assert f"[compile-worker] {DERIVED_LANE} lane: infrastructure unavailable (postgres: " in out
        assert f"(job {first} requeued)" in out
    finally:
        await store.aclose()
