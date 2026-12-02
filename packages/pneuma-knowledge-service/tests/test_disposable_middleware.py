"""Outage selection cannot discover or operate a developer's middleware."""

import json
from types import SimpleNamespace

import pytest

from integration import disposable_middleware as middleware


PROJECT = "pkc-test-012345abcdef"
URL = "postgresql://pneuma_knowledge:test_postgres@127.0.0.1:45678/pneuma_knowledge"


@pytest.mark.parametrize("project,url", [("", URL), ("infra", URL), (PROJECT, URL.replace("127.0.0.1", "remote.example"))])
def test_unopted_or_remote_target_never_invokes_docker(monkeypatch, project, url):
    monkeypatch.setenv("PNEUMA_TEST_COMPOSE_PROJECT", project)
    monkeypatch.setattr(middleware.shutil, "which", lambda _: "/docker")

    def forbidden(*args, **kwargs):
        pytest.fail("unapproved target invoked Docker")

    monkeypatch.setattr(middleware.subprocess, "run", forbidden)
    assert middleware.disposable_container("postgres", url, 5432) == ""


@pytest.mark.parametrize("mismatch", [None, "project", "service", "disposable", "host", "port"])
def test_only_matching_identity_and_loopback_mapping_are_accepted(monkeypatch, mismatch):
    monkeypatch.setenv("PNEUMA_TEST_COMPOSE_PROJECT", PROJECT)
    monkeypatch.setattr(middleware.shutil, "which", lambda _: "/docker")
    labels = {
        "com.docker.compose.project": PROJECT,
        "com.docker.compose.service": "postgres",
        "io.pneuma.test-middleware": PROJECT,
    }
    if mismatch in {"project", "service", "disposable"}:
        key = {"project": "com.docker.compose.project", "service": "com.docker.compose.service",
               "disposable": "io.pneuma.test-middleware"}[mismatch]
        labels[key] = "developer-stack"
    binding = {"HostIp": "127.0.0.1", "HostPort": "45678"}
    if mismatch == "host":
        binding["HostIp"] = "0.0.0.0"
    if mismatch == "port":
        binding["HostPort"] = "15432"
    container = {"Id": "disposable-id", "Config": {"Labels": labels},
                 "NetworkSettings": {"Ports": {"5432/tcp": [binding]}}}
    calls = []

    def run(command, **kwargs):
        calls.append(command)
        output = "disposable-id" if command[1] == "ps" else json.dumps([container])
        return SimpleNamespace(stdout=output)

    monkeypatch.setattr(middleware.subprocess, "run", run)
    assert middleware.disposable_container("postgres", URL, 5432) == ("" if mismatch else "disposable-id")
    assert all(command[1] in {"ps", "inspect"} for command in calls)
