"""Owner profile persistence against disposable PostgreSQL."""

import asyncio
import os
import secrets
from urllib.parse import unquote, urlsplit

import pytest

from pneuma_knowledge_service.persona_profile import is_placeholder
from pkc_personal import infra, library as library_module
from pkc_personal.environment import home_environment
from pkc_personal.library import create_library, persist_owner_profile


def test_the_engine_placeholder_reaches_a_real_postgres(home, monkeypatch):
    """Persist a synthetic tenant only in the wrapper's disposable database."""
    dsn = os.environ.get("PKC_TEST_DISPOSABLE_PG_DSN")
    if not dsn:
        pytest.skip("requires scripts/test_middleware.py disposable stack")
    endpoint = urlsplit(dsn)
    assert endpoint.hostname == "127.0.0.1"
    assert endpoint.username == "pneuma_knowledge"
    assert endpoint.path == "/pneuma_knowledge"
    assert endpoint.port and endpoint.port != 15432
    import psycopg

    from pneuma_knowledge_service.adapters.postgres import PostgresStore

    async def prepare():
        store = PostgresStore(dsn)
        await store.open()
        try:
            await store.apply_schema()
        finally:
            await store.aclose()

    asyncio.run(prepare())
    config = home.config
    config.infra.ports.postgres = endpoint.port
    config.infra.pg_password = unquote(endpoint.password or "")
    home.save_config(config)
    monkeypatch.setattr(library_module, "render_library", lambda *_: None)
    monkeypatch.setattr(infra, "tcp_port_open", lambda *_: True)
    name = f"probe-{secrets.token_hex(6)}"
    library = create_library(home, name)
    assert home_environment(home, library)["PNEUMA_KNOWLEDGE_PG_DSN"] == dsn
    try:
        # `create_library` wrote it; the assertion is on the row, not on the return value.
        async def read():
            store = PostgresStore(dsn)
            await store.open()
            try:
                return await store.get_user_profile(library.state.tenant)
            finally:
                await store.aclose()

        record = asyncio.run(read())
        assert record is not None and record["user_id"] == library.state.tenant
        assert is_placeholder(record) is True
        # A second pass leaves the named Owner alone, and reports that it wrote nothing.
        assert persist_owner_profile(home, library, only_if_missing=True) is False
    finally:
        async def clean():
            async with await psycopg.AsyncConnection.connect(dsn) as conn:
                await conn.execute("DELETE FROM user_profiles WHERE user_id = %s",
                                   (library.state.tenant,))
                await conn.commit()

        asyncio.run(clean())
    assert asyncio.run(_absent(dsn, library.state.tenant))


async def _absent(dsn, tenant):
    from pneuma_knowledge_service.adapters.postgres import PostgresStore

    store = PostgresStore(dsn)
    await store.open()
    try:
        return await store.get_user_profile(tenant) is None
    finally:
        await store.aclose()
