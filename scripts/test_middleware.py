"""Run a test command with fresh PostgreSQL, Qdrant, Meilisearch and RustFS stores."""

from __future__ import annotations

import os
import socket
from contextlib import ExitStack
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
# Allocate unused loopback ports explicitly so Docker preserves them across restarts.
PORTS = {"postgres": 5432, "qdrant": 6333, "meilisearch": 7700, "rustfs": 9000}


def main(command: list[str]) -> int:
    if not command:
        raise SystemExit("usage: python3 scripts/test_middleware.py COMMAND [ARG ...]")
    project = "pkc-test-" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix=project + "-") as folder:
        directory = Path(folder)
        override = directory / "ports.yml"
        with ExitStack() as reservations:
            host_ports = {}
            for name in PORTS:
                listener = reservations.enter_context(socket.socket())
                listener.bind(("127.0.0.1", 0))
                host_ports[name] = listener.getsockname()[1]
            override.write_text("services:\n" + "".join(
                f'  {name}:\n    labels:\n      io.pneuma.test-middleware: "{project}"\n'
                f'    ports: !override\n      - "127.0.0.1:{host_ports[name]}:{port}"\n'
                for name, port in PORTS.items()
            ))
        compose = ["docker", "compose", "--env-file", os.devnull, "-p", project,
                   "-f", str(ROOT / "infra/docker-compose.yml"), "-f", str(override)]
        env = {k: v for k, v in os.environ.items() if not k.startswith("PNEUMA_KNOWLEDGE_")}
        env.update(PNEUMA_KNOWLEDGE_PG_PASSWORD="test_postgres",
                   PNEUMA_KNOWLEDGE_MEILI_KEY="test_meili_password",
                   PNEUMA_KNOWLEDGE_MEDIA_S3_ACCESS_KEY="test_rustfs",
                   PNEUMA_KNOWLEDGE_MEDIA_S3_SECRET_KEY="test_rustfs_password")
        try:
            subprocess.run([*compose, "up", "-d", "--wait", "--wait-timeout", "150"], env=env, check=True)
            address = {}
            for name, port in PORTS.items():
                binding = subprocess.check_output([*compose, "port", name, str(port)], env=env, text=True).strip()
                if not binding.startswith("127.0.0.1:") or not binding.split(":")[1].isdigit():
                    raise RuntimeError(f"unexpected binding for {name}: {binding}")
                address[name] = binding
            env.update(PNEUMA_TEST_COMPOSE_PROJECT=project,
                       PKC_TEST_DISPOSABLE_PG_DSN=f"postgresql://pneuma_knowledge:test_postgres@{address['postgres']}/pneuma_knowledge",
                       PNEUMA_KNOWLEDGE_ENV_FILE="", PKC_HOME=str(directory / "home"),
                       PNEUMA_KNOWLEDGE_CANONICAL_ROOT=str(directory / "canonical"),
                       PNEUMA_KNOWLEDGE_PG_DSN=f"postgresql://pneuma_knowledge:test_postgres@{address['postgres']}/pneuma_knowledge",
                       PNEUMA_KNOWLEDGE_QDRANT_URL=f"http://{address['qdrant']}",
                       PNEUMA_KNOWLEDGE_MEILI_URL=f"http://{address['meilisearch']}",
                       PNEUMA_KNOWLEDGE_MEDIA_S3_ENDPOINT_URL=f"http://{address['rustfs']}",
                       PNEUMA_KNOWLEDGE_EMBEDDING_MODEL="fake:384", PNEUMA_KNOWLEDGE_CHUNK_STRATEGY="sentence",
                       OPENROUTER_API_KEY="")
            if backend := os.environ.get("PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT"):
                env["PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT"] = backend
            return subprocess.run(command, env=env).returncode
        finally:
            subprocess.run([*compose, "down", "--volumes"], env=env, check=True)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
