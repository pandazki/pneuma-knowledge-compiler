"""Identify only middleware allocated by scripts/test_middleware.py for outage tests."""

import json
import os
import re
import shutil
import subprocess
from urllib.parse import urlparse


def disposable_container(service: str, url: str, internal_port: int) -> str:
    """Return a labelled disposable container whose loopback mapping equals the URL."""
    project = os.environ.get("PNEUMA_TEST_COMPOSE_PROJECT", "")
    if not re.fullmatch(r"pkc-test-[0-9a-f]{12}", project) or shutil.which("docker") is None:
        return ""
    try:
        parsed = urlparse(url)
        if parsed.hostname != "127.0.0.1" or parsed.port is None:
            return ""
    except ValueError:
        return ""
    labels = {
        "com.docker.compose.project": project,
        "com.docker.compose.service": service,
        "io.pneuma.test-middleware": project,
    }
    try:
        result = subprocess.run(
            ["docker", "ps", "-q", *[
                argument for key, value in labels.items()
                for argument in ("--filter", f"label={key}={value}")
            ]], capture_output=True, text=True, check=True, timeout=30,
        )
        ids = result.stdout.split()
        if len(ids) != 1:
            return ""
        result = subprocess.run(
            ["docker", "inspect", ids[0]], capture_output=True, text=True,
            check=True, timeout=30,
        )
        container, = json.loads(result.stdout)
        actual_labels = container["Config"]["Labels"]
        bindings = container["NetworkSettings"]["Ports"].get(f"{internal_port}/tcp")
        if any(actual_labels.get(key) != value for key, value in labels.items()):
            return ""
        if bindings != [{"HostIp": "127.0.0.1", "HostPort": str(parsed.port)}]:
            return ""
        return container["Id"]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        return ""
