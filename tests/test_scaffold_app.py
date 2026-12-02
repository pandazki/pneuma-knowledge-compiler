"""Unit tests for the scaffold machinery driver (scaffold/templates/app.py).

The driver is a template, not a package: only the framework-free helpers that carry
real judgment — locale detection parsing, provenance stamping, stack isolation, and the
material-file grammar — are worth pinning. The module is loaded by path; its top level is
stdlib-only by design, so this import must never pull the framework in.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
APP_PATH = ROOT / "scaffold" / "templates" / "app.py"


def _load_by_path(name: str, path: Path):
    # Never write bytecode into the scaffold: it is a template shipped by copy, and a
    # __pycache__/ written here by the test run would ride along into every generated
    # project.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


app = _load_by_path("scaffold_app_under_test", APP_PATH)


def _compile_job(ok, completed_at, sources=("source-a",), **payload):
    return {
        "kind": "compile", "status": "done", "ok": ok, "completed_at": completed_at,
        "payload": {"source_ids": list(sources), **payload},
    }


@pytest.mark.parametrize("committed_with_error", [False, True])
def test_earlier_success_cannot_resolve_a_later_failed_compile(committed_with_error):
    old = _compile_job(not committed_with_error, "2026-01-01T10:00:00+00:00")
    if committed_with_error:
        old["snapshot_ref"] = "already-committed"
    failed = _compile_job(False, "2026-01-01T11:00:00+00:00")
    assert app._unresolved_failures([failed, old]) == [failed]
    assert app._unresolved_failures([old, failed]) == [failed]


def test_only_later_matching_retries_resolve_every_source_of_a_failure():
    failed = _compile_job(False, "2026-01-01T10:00:00Z", ("source-a", "source-b"))
    first = _compile_job(True, "2026-01-01T19:00:00+08:00")
    second = _compile_job(True, "2026-01-01T12:00:00Z", ("source-b",))
    assert app._unresolved_failures([first, failed]) == [failed]
    assert app._unresolved_failures([second, failed, first]) == []


@pytest.mark.parametrize("completed_at", [None, "invalid", "2026-01-01T10:00:00Z"])
def test_missing_invalid_or_equal_retry_time_is_not_proof_of_recovery(completed_at):
    failed = _compile_job(False, "2026-01-01T10:00:00Z")
    retried = _compile_job(True, completed_at)
    assert app._unresolved_failures([retried, failed]) == [failed]


@pytest.mark.parametrize("retry_payload", [
    {},
    {"challenge_compensation": True, "challenge_guidance": "Different gap."},
    {"challenge_compensation": True, "challenge_guidance": "Record the location.",
     "treatments": {"source-a": "digest"}},
])
def test_success_for_different_work_does_not_resolve_compensation(retry_payload):
    failed = _compile_job(
        False, "2026-01-01T10:00:00Z", challenge_compensation=True,
        challenge_guidance="Record the location.", treatments={"source-a": "distil"},
    )
    unrelated = _compile_job(True, "2026-01-01T11:00:00Z", **retry_payload)
    assert app._unresolved_failures([unrelated, failed]) == [failed]


def test_retry_preserves_guidance_and_deduplicates_only_identical_work():
    failed = _compile_job(
        False, "2026-01-01T10:00:00Z", challenge_compensation=True,
        challenge_guidance="Record the location.", treatments={"source-a": "distil"},
    )
    regular = _compile_job(False, "2026-01-01T09:00:00Z")
    payloads = app._compile_retry_payloads([failed, failed, regular])
    assert payloads == [failed["payload"], regular["payload"]]
    assert payloads[0] is not failed["payload"]
    recovered = _compile_job(True, "2026-01-01T11:00:00Z", **{
        k: v for k, v in payloads[0].items() if k != "source_ids"
    })
    assert app._unresolved_failures([recovered, failed, regular]) == [regular]


def test_non_compile_and_unfinished_jobs_cannot_count_as_successful_retries():
    failed = _compile_job(False, "2026-01-01T10:00:00Z")
    unfinished = _compile_job(True, "2026-01-01T11:00:00Z") | {"status": "running"}
    indexed = _compile_job(True, "2026-01-01T11:00:00Z") | {"kind": "index"}
    failed_index = _compile_job(False, "2026-01-01T09:00:00Z") | {"kind": "index"}
    assert app._unresolved_failures([unfinished, indexed, failed, failed_index]) == [failed, failed_index]


def test_scaffold_app_top_level_is_framework_free():
    # Loading the module must not import the framework: the bootstrap path (system
    # python, before the uv re-exec) depends on it. Checked in a fresh interpreter —
    # inside the suite, sys.modules is already polluted by other tests.
    import subprocess

    script = (
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('scaffold_app', {str(APP_PATH)!r})\n"
        "module = importlib.util.module_from_spec(spec)\n"
        "spec.loader.exec_module(module)\n"
        "assert 'pneuma_knowledge_service' not in sys.modules\n"
        "assert 'pneuma_knowledge_core' not in sys.modules\n"
        "assert 'yaml' not in sys.modules\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr


def test_machinery_speaks_english_only():
    # The machinery files are language-neutral by contract: all user-facing copy is
    # English, and localization lives in the generated docs / the guiding agent. The one
    # allowed Han occurrences are functional Unicode ranges inside regex patterns.
    import re

    for name in (
        "app.py",
        "start.sh",
        "docker-compose.yml",
        "gitignore",
        "server.py",
        "worker.py",
    ):
        text = (ROOT / "scaffold" / "templates" / name).read_text(encoding="utf-8")
        lines = [
            line
            for line in text.splitlines()
            if re.search(r"[一-鿿]", line) and "一-鿿" not in line
        ]
        assert not lines, f"Chinese text left in machinery {name}: {lines[:3]}"


def test_timezone_from_localtime_link_parses_macos_and_linux_shapes():
    assert (
        app.timezone_from_localtime_link("/var/db/timezone/zoneinfo/Asia/Shanghai")
        == "Asia/Shanghai"
    )
    assert (
        app.timezone_from_localtime_link("../usr/share/zoneinfo/Europe/Berlin")
        == "Europe/Berlin"
    )
    assert (
        app.timezone_from_localtime_link("/usr/share/zoneinfo.default/UTC") == "UTC"
    )
    assert app.timezone_from_localtime_link("/etc/somewhere-else") is None


def test_locale_from_lang_parses_bcp47_and_region():
    assert app.locale_from_lang("zh_CN.UTF-8") == ("zh-CN", "CN")
    assert app.locale_from_lang("en_US") == ("en-US", "US")
    assert app.locale_from_lang("C") == (None, None)
    assert app.locale_from_lang("") == (None, None)


def test_split_frontmatter_round_trip():
    front, body = app.split_frontmatter("---\ndate: 2026-07-06\n---\n正文\n")
    assert front == "date: 2026-07-06"
    assert body == "正文\n"
    front, body = app.split_frontmatter("没有 frontmatter\n")
    assert front == ""
    assert body == "没有 frontmatter\n"


def test_strip_html_comments_removes_editor_guidance_only():
    text = "# 标题\n<!-- 单行引导 -->\n正文一\n<!-- 跨行\n引导 -->\n正文二\n"
    assert app.strip_html_comments(text) == "# 标题\n正文一\n正文二\n"


def test_example_contract_has_operative_body_after_comment_stripping():
    # The bundled demo contract must still teach the model something once the
    # human-facing guidance comments are stripped.
    _front, body = app.split_frontmatter(
        (ROOT / "scaffold" / "example" / "contract.md").read_text(encoding="utf-8")
    )
    stripped = app.strip_html_comments(body).strip()
    assert "主体族" in stripped
    assert "<!--" not in stripped
    assert "TODO" not in stripped  # the example is filled, not a skeleton
    assert len(stripped) > 500


def test_starter_contracts_are_executable_without_placeholder_admission():
    templates = ROOT / "packages/pneuma-knowledge-service/src/pneuma_knowledge_service/engine/templates"
    for name in ("contract.zh.md", "contract.en.md"):
        text = (templates / name).read_text(encoding="utf-8")
        assert "{{SKILL_ID}}" in text
        assert "TODO" not in text
        assert "subjects/{slug}.md" in text
        assert "aurora-planner" not in text  # no demo residue in the skeleton


def test_parse_conversation_turns_grammar():
    turns = app.parse_conversation_turns("甲：第一句。\n乙: second\n跨行续上。\n")
    assert turns == [("甲", "第一句。"), ("乙", "second\n跨行续上。")]
    assert app.parse_conversation_turns("只有叙述，没有冒号行\n") == []


def test_parse_conversation_turns_accepts_multi_word_capitalized_speakers():
    # Found by the EverMemBench full run: "Weihua Zhang: …" was folded into the previous
    # turn, dissolving whole English transcripts. Capitalized multi-token names are
    # speakers; lowercase prose before a colon still folds as continuation.
    turns = app.parse_conversation_turns(
        "Weihua Zhang: kickoff at nine.\n"
        "Mary Jane Watson: noted.\n"
        "note that: this is prose, not a speaker\n"
    )
    assert turns[0] == ("Weihua Zhang", "kickoff at nine.")
    assert turns[1][0] == "Mary Jane Watson"
    assert "note that: this is prose" in turns[1][1]  # folded, not a new speaker


def _render_turn(speaker: str, text: str) -> str:
    """How a conversation material renders one message: the first line beside the speaker,
    every continuation line indented by two spaces so it can never read as a speaker turn."""
    head, *rest = text.split("\n")
    return "\n".join([f"{speaker}: {head}", *(f"  {part}" for part in rest)])


def test_a_blank_line_inside_a_message_survives_the_round_trip():
    """A paragraph break inside one message renders as an INDENTED blank line, and the
    parser used to drop every whitespace-only line — so parse(render(text)) silently lost
    it. Found by a full-corpus run, where a handful of messages in six thousand came back
    with their paragraphs run together."""
    text = "para1\n\npara2"
    body = _render_turn("Ada", text)
    assert app.parse_conversation_turns(body) == [("Ada", text)]

    # …and it stays one message: the blank line must not start a second turn, and the
    # speaker after it is still detected.
    body = _render_turn("Ada", text) + "\n" + _render_turn("Bo", "noted")
    assert app.parse_conversation_turns(body) == [("Ada", text), ("Bo", "noted")]


def test_blank_lines_that_are_document_structure_still_separate_turns():
    """An EMPTY line is the file's own structure — the gap after the context line, between
    sessions, at the end. It carries no message text and is dropped exactly as before; only
    an indented blank belongs to the message above it."""
    body = "\n\nAda: first\n\nBo: second\n\n"
    assert app.parse_conversation_turns(body) == [("Ada", "first"), ("Bo", "second")]
    # Leading and trailing blanks around a message's own text round-trip through the
    # indented form as well.
    assert app.parse_conversation_turns(_render_turn("Ada", "\nmid\n")) == [("Ada", "\nmid\n")]


def test_the_parsers_other_grammar_is_unchanged_by_the_blank_line_fix():
    """[images] / [caption] / [query] lines are indented continuations that fold into the
    message above them, and an unindented prose line still folds too."""
    body = (
        "Ada: look at this\n"
        "  [images] https://example.invalid/a.png\n"
        "  [caption] a photo of a whiteboard\n"
        "still folding, no colon\n"
    )
    assert app.parse_conversation_turns(body) == [
        (
            "Ada",
            "look at this\n[images] https://example.invalid/a.png\n"
            "[caption] a photo of a whiteboard\nstill folding, no colon",
        )
    ]


def test_isolation_accepts_the_projects_own_ports():
    assert (
        app.isolation_problems(
            "postgresql://u:p@localhost:15436/db",
            "http://localhost:16373",
            "http://localhost:17704",
            str(app.PROJECT_ROOT / "data" / "canonical"),
        )
        == []
    )


def test_isolation_refuses_ports_that_are_not_this_projects():
    # Ports are project-private (probed at generation): any URL pointing elsewhere —
    # which is exactly what pointing at some other stack on the machine looks like —
    # is refused before anything connects.
    problems = app.isolation_problems(
        "postgresql://u:p@localhost:15432/db",
        "http://localhost:16333",
        "http://localhost:17700",
        str(app.PROJECT_ROOT / "data" / "canonical"),
    )
    assert len(problems) == 3
    assert all("does not point at this project's own port" in p for p in problems)


def test_isolation_refuses_canonical_root_outside_project(tmp_path):
    problems = app.isolation_problems(
        "postgresql://u:p@localhost:15436/db",
        "http://localhost:16373",
        "http://localhost:17704",
        str(tmp_path / "canonical"),
    )
    assert any("canonical_root" in p for p in problems)


PROFILE_TEMPLATE = """display_name: "示例"
locale:
  city: ""
  country: ""         # 注释保留
  timezone: ""
  language: ""
provenance:
  timezone: unstated
  language: unstated
  region: unstated
"""


def test_stamp_writes_detected_values_with_deployment_default_provenance():
    detected = {"timezone": "Asia/Shanghai", "language": "zh-CN", "region": "CN"}
    new_text, stamped = app.stamp_profile_text(PROFILE_TEMPLATE, detected)
    assert set(stamped) == {"timezone", "language", "region"}
    assert 'timezone: "Asia/Shanghai"' in new_text
    assert 'language: "zh-CN"' in new_text
    assert 'country: "CN"         # 注释保留' in new_text  # comments survive stamping
    provenance = app.current_provenance(new_text)
    # The exact core vocabulary (domain/time_context.py ZoneSource), not an invented term.
    assert provenance == {
        "timezone": "deployment_default",
        "language": "deployment_default",
        "region": "deployment_default",
    }


def test_init_records_detected_locale_without_declaring_owner_facts(tmp_path, monkeypatch):
    profile = tmp_path / "profile.yaml"
    profile.write_text(PROFILE_TEMPLATE)
    monkeypatch.setattr(app, "PROFILE_PATH", profile)
    monkeypatch.setattr(app, "detect_timezone", lambda: "Asia/Shanghai")
    monkeypatch.setenv("LANG", "zh_CN.UTF-8")
    assert app.cmd_init(None) == 0
    assert 'language: "zh-CN"' in profile.read_text()
    assert set(app.current_provenance(profile.read_text()).values()) == {"deployment_default"}


def test_stamp_never_touches_a_user_confirmed_field():
    confirmed = PROFILE_TEMPLATE.replace('timezone: ""', 'timezone: "Asia/Tokyo"').replace(
        "timezone: unstated", "timezone: profile"
    )
    detected = {"timezone": "America/New_York", "language": "en-US", "region": "US"}
    new_text, stamped = app.stamp_profile_text(confirmed, detected)
    assert "timezone" not in stamped
    assert 'timezone: "Asia/Tokyo"' in new_text
    assert app.current_provenance(new_text)["timezone"] == "profile"


def test_stamp_restamps_a_deployment_default_field():
    once, _ = app.stamp_profile_text(
        PROFILE_TEMPLATE, {"timezone": "Asia/Shanghai", "language": None, "region": None}
    )
    twice, stamped = app.stamp_profile_text(
        once, {"timezone": "Europe/Berlin", "language": None, "region": None}
    )
    assert "timezone" in stamped
    assert 'timezone: "Europe/Berlin"' in twice


def test_skip_unparseable_detection_leaves_file_unchanged():
    new_text, stamped = app.stamp_profile_text(
        PROFILE_TEMPLATE, {"timezone": None, "language": None, "region": None}
    )
    assert stamped == []
    assert new_text.rstrip("\n") == PROFILE_TEMPLATE.rstrip("\n")


# ------------------------------------------------------- material-language heuristic


def test_dominant_script_calls_the_obvious_cases():
    zh = "把第一个里程碑定下来了：八月十五日，内部可用版。内容就两块：周视图与拖拽排程。"
    en = (
        "We agreed the first milestone is the internal build on August 15. "
        "It covers the week view and drag-based scheduling only."
    )
    assert app.dominant_script(zh * 2) == "zh"
    assert app.dominant_script(en * 2) == "en"
    # Too little signal, or genuinely mixed → no verdict, so no prompt fires on it.
    assert app.dominant_script("ok 好") is None
    assert app.dominant_script(zh + en * 3) is None


def test_material_language_reads_md_files_and_skips_readme(tmp_path):
    (tmp_path / "2026-07-01-笔记.md").write_text(
        "今天把排程器的第一个原型跑通了，下一步是把周视图接上真实数据。" * 5,
        encoding="utf-8",
    )
    (tmp_path / "README.md").write_text(
        "This folder holds demo notes for the sample application. " * 30,
        encoding="utf-8",
    )
    assert app.material_language(tmp_path) == "zh"
    assert app.material_language(tmp_path / "missing") is None


def test_material_language_of_bundled_example_data_is_chinese():
    assert app.material_language(ROOT / "scaffold" / "example" / "data") == "zh"


def test_language_agrees_compares_primary_subtags():
    assert app.language_agrees("zh-CN", "zh")
    assert not app.language_agrees("en-US", "zh")
    # Missing either side → agree (nothing to confront the user with).
    assert app.language_agrees(None, "zh")
    assert app.language_agrees("en-US", None)


def test_set_profile_language_updates_value_and_provenance_keeping_comments():
    text = PROFILE_TEMPLATE.replace('language: ""', 'language: ""      # 注释在')
    updated = app.set_profile_language(text, "zh", "profile")
    assert 'language: "zh"      # 注释在' in updated
    assert app.current_provenance(updated)["language"] == "profile"
    assert app.profile_language(updated) == "zh"
    # Timezone/region lines untouched.
    assert app.current_provenance(updated)["timezone"] == "unstated"


# ------------------------------------------------------------------ citation legend


def test_cited_handles_are_ordered_and_deduped():
    answer = (
        "里程碑定在 8 月 15 日 [cite: s02 ¶3-5]。分工先前谈妥 "
        "[cite: s01 ¶1-2, s02 ¶7]，后来又确认过一次 [cite: s01 ¶4]。"
    )
    assert app.cited_handles(answer) == ["s02", "s01"]
    assert app.cited_handles("没有引用的回答。") == []


def test_citation_legend_maps_handles_to_titles_and_dates():
    answer = "答案 [cite: s01 ¶1-3] 和 [cite: s02 ¶2] 以及 [cite: s03 ¶9]。"
    handle_map = {"s01": "uuid-aaa", "s02": "uuid-bbb"}
    source_info = {
        "uuid-aaa": ("2026-07-12-里程碑.md", "2026-07-12"),
        "uuid-bbb": ("与林知远定分工", ""),
    }
    lines = app.citation_legend_lines(answer, handle_map, source_info)
    assert lines[0] == "s01 = 2026-07-12-里程碑.md（2026-07-12）"
    assert lines[1] == "s02 = 与林知远定分工"  # no date → no empty parens
    assert lines[2] == "s03 = (unknown source)"  # an unresolvable handle is not guessed


def test_claims_from_detail_parses_projection_payload():
    assert app.claims_from_detail('projection:{"total":9,"upserted":4,"deleted":0,"unchanged":5}') == 4
    assert app.claims_from_detail("noop") is None
    assert app.claims_from_detail(None) is None
    assert app.claims_from_detail("projection:not-json") is None


def test_demo_questions_ride_with_the_data_not_the_machinery(tmp_path, monkeypatch):
    # No demo-questions.txt → no questions, and that is not an error.
    monkeypatch.setattr(app, "DEMO_QUESTIONS_PATH", tmp_path / "missing.txt")
    assert app.demo_questions() == []
    path = tmp_path / "demo-questions.txt"
    path.write_text("问题一？\n\n问题二？\n", encoding="utf-8")
    monkeypatch.setattr(app, "DEMO_QUESTIONS_PATH", path)
    assert app.demo_questions() == ["问题一？", "问题二？"]


# ------------------------------------------------------------------- CLI surface


def test_glance_command_exists_in_the_cli():
    import subprocess

    result = subprocess.run(
        [sys.executable, str(APP_PATH), "--help"], capture_output=True, text=True
    )
    assert result.returncode == 0
    assert "glance" in result.stdout
    assert "preflight" in result.stdout
    assert "restore" in result.stdout


# ------------------------------------------------- the browsing layer (console profile)


def test_console_profile_starts_api_worker_and_web_over_this_project():
    """One `--profile console up` must give a browser the whole project.

    The three services build from the framework repository, and the API/worker run THIS
    project's entrypoints so its compile contract is registered — an API without it can serve
    sources but never a skill."""
    import yaml

    compose = yaml.safe_load(
        (ROOT / "scaffold" / "templates" / "docker-compose.yml").read_text(encoding="utf-8")
    )
    services = compose["services"]
    assert services["rustfs"]["image"].startswith("rustfs/rustfs@sha256:")
    assert services["rustfs"]["ports"] == [
        "127.0.0.1:${PNEUMA_APP_RUSTFS_PORT:-19004}:9000",
        "127.0.0.1:${PNEUMA_APP_RUSTFS_CONSOLE_PORT:-19005}:9001",
    ]
    for name in ("api", "worker", "web"):
        assert services[name]["profiles"] == ["console"], name
        assert "${PNEUMA_APP_FRAMEWORK_REPO" in services[name]["build"]["context"], name

    assert services["api"]["command"] == ["python", "/project/server.py"]
    assert services["worker"]["command"] == ["python", "/project/worker.py"]
    # The whole project is mounted: server.py, app.py, engine/ and data/ are all one unit.
    for name in ("api", "worker"):
        assert services[name]["volumes"] == ["./:/project"]
        env = services[name]["environment"]
        assert env["PNEUMA_KNOWLEDGE_ENGINE_DIR"] == "/project/engine"
        assert env["PNEUMA_KNOWLEDGE_CANONICAL_ROOT"] == "/project/data/canonical"
        assert env["PNEUMA_KNOWLEDGE_MEDIA_S3_ENDPOINT_URL"] == "http://rustfs:9000"
        assert env["LANGFUSE_SECRET_KEY"] == "${LANGFUSE_SECRET_KEY:-}"
        assert env["LANGFUSE_PUBLIC_KEY"] == "${LANGFUSE_PUBLIC_KEY:-}"
        assert env["LANGFUSE_BASE_URL"] == (
            "${PNEUMA_APP_LANGFUSE_BASE_URL_CONTAINER:-${LANGFUSE_BASE_URL:-}}"
        )
        assert services[name]["extra_hosts"] == [
            "host.docker.internal:host-gateway",
            "localhost:${PNEUMA_APP_LANGFUSE_LOCALHOST_GATEWAY:-127.0.0.1}",
        ]

    # The web image is the framework's shared compose asset, on its own probed port, and it
    # waits for a healthy API (nginx proxies /v1 to it).
    web = services["web"]
    assert web["build"]["dockerfile"] == "docker/compose-web.Dockerfile"
    assert (ROOT / "docker" / "compose-web.Dockerfile").is_file()
    assert (ROOT / "docker" / "nginx.compose.conf").is_file()
    assert web["ports"] == ["127.0.0.1:${PNEUMA_APP_WEB_PORT:-18081}:80"]
    assert web["depends_on"] == {"api": {"condition": "service_healthy"}}


def test_question_time_requires_a_valid_timezone_aware_timestamp():
    assert app.parse_as_of("2025-06-20T21:00:00Z").isoformat() == (
        "2025-06-20T21:00:00+00:00"
    )
    assert app.parse_as_of("2025-06-20T21:00:00+08:00").utcoffset().total_seconds() == 28800
    assert app.parse_as_of(None) is None
    with pytest.raises(SystemExit, match="must include a timezone offset"):
        app.parse_as_of("2025-06-20T21:00:00")
    with pytest.raises(SystemExit, match="timezone-aware ISO 8601"):
        app.parse_as_of("not-a-time")


def test_the_compose_web_image_talks_to_the_real_engine_routes():
    """The console UI defaults to mock fixtures so it could be built before the API existed.
    A project image always has the API beside it, so its build states the real routes."""
    dockerfile = (ROOT / "docker" / "compose-web.Dockerfile").read_text(encoding="utf-8")
    assert "ARG VITE_ENGINE_FIXTURES=false" in dockerfile
    assert "docker/nginx.compose.conf" in dockerfile
    nginx = (ROOT / "docker" / "nginx.compose.conf").read_text(encoding="utf-8")
    # The upstream is a VARIABLE on purpose: a literal hostname is resolved once at
    # startup and goes stale when the api container is recreated (502s until restart).
    assert "set $api_upstream http://api:8080" in nginx
    assert "proxy_pass $api_upstream" in nginx
    assert "resolver 127.0.0.11" in nginx
    # The SPA document must not be cached: it navigates by hash and would otherwise keep
    # running a stale bundle in a long-lived tab, against a freshly deployed API.
    #
    # The header has to sit on the FALLBACK location, not on `location = /index.html`. A
    # visitor lands on `/`, and an exact-match block for the literal path never fires for
    # anyone — which is how a stale bundle survived a reload despite the rule existing. The
    # assertion therefore pins where the header lives, not merely that it appears somewhere.
    fallback = nginx.split("location / {", 1)[1].split("}", 1)[0]
    assert "try_files $uri $uri/ /index.html" in fallback
    assert 'add_header Cache-Control "no-cache"' in fallback
    # …while the hashed assets stay immutable: they are content-addressed, so caching them
    # hard is free and re-fetching them would undo the point of hashing the filenames.
    assert 'add_header Cache-Control "public, immutable"' in nginx


def test_keyless_means_model_free_deterministic_and_stated_in_the_environment():
    """No key is a first-class state: nothing may call a model, embeddings are deterministic,
    and the values are stated in the ENVIRONMENT so the engine file keeps saying what this
    project would use with a key (env outranks the engine file by framework design)."""
    env = {"OPENROUTER_API_KEY": ""}
    notes = app.keyless_env(env)
    assert notes, "a keyless run must say so"
    assert env["PNEUMA_KNOWLEDGE_EMBEDDING_MODEL"] == app.KEYLESS_EMBEDDING
    # Chunking is deliberately NOT env-pinned: the framework's L2 dispatch degrades
    # semantic mechanically when no compile model resolves, so the engine file stays
    # the console-visible truth.
    assert "PNEUMA_KNOWLEDGE_CHUNK_STRATEGY" not in env
    # Chat-model roles are deliberately NOT blanked: dispatch-level keyless handling
    # (usable_model_name) keeps the engine file the console-visible truth.
    assert not any(k.startswith("PNEUMA_KNOWLEDGE_LLM_MODEL") for k in env)

    # A collection built with another dimension can say so.
    env = {"OPENROUTER_API_KEY": "", "PNEUMA_APP_KEYLESS_EMBEDDING": "fake:3072"}
    app.keyless_env(env)
    assert env["PNEUMA_KNOWLEDGE_EMBEDDING_MODEL"] == "fake:3072"

    # With a key it is a no-op: the engine's own models are used, untouched.
    env = {"OPENROUTER_API_KEY": "sk-or-test-not-a-real-key"}
    assert app.keyless_env(env) == []
    assert env == {"OPENROUTER_API_KEY": "sk-or-test-not-a-real-key"}


def test_restore_says_so_when_the_project_ships_no_prebuilt_library(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(app, "PREBUILT_DIR", tmp_path / "prebuilt")
    assert app.cmd_restore(None) == 1
    assert "no prebuilt library" in capsys.readouterr().err


def _run_preflight(cwd: Path, extra_env: dict[str, str]) -> "subprocess.CompletedProcess":
    import os
    import subprocess

    env = {k: v for k, v in os.environ.items() if k != "PNEUMA_APP_FRAMEWORK_REPO"}
    env.update(extra_env)
    return subprocess.run(
        [sys.executable, str(cwd / "app.py"), "preflight"],
        capture_output=True,
        text=True,
        env=env,
        cwd=cwd,
    )


def test_preflight_catches_project_generated_outside_the_repo(tmp_path):
    import shutil

    copy = tmp_path / "my-knowledge"
    copy.mkdir()
    shutil.copy(APP_PATH, copy / "app.py")

    # Outside the repo, no PNEUMA_APP_FRAMEWORK_REPO → refuse up front, friendly message.
    result = _run_preflight(copy, {})
    assert result.returncode == 1
    assert "PNEUMA_APP_FRAMEWORK_REPO" in result.stderr

    # Pointing the variable at the framework repo satisfies the check.
    result = _run_preflight(copy, {"PNEUMA_APP_FRAMEWORK_REPO": str(ROOT)})
    assert result.returncode == 0

    # Inside the repo the parent-probe finds the framework without configuration.
    result = _run_preflight(ROOT / "scaffold" / "templates", {})
    assert result.returncode == 0


# ------------------------------------------------------------------- the engine directory


ENGINE_FILES = {
    "engine.yaml": 'compile: openrouter:openai/x\nrecall: openrouter:openai/x\nanswer: openrouter:openai/x-pro\nanswer_reasoning_effort: high\ndeep: ""\nembedding: openrouter:openai/y\n',
    "intake/intake.yaml": "chunk_strategy: sentence\n",
    "compile/challenge.yaml": "enabled: true\nmax_rounds: 3\nmax_questions: 6\ncompensate: true\n",
    "evolve/evolve.yaml": "auto_trigger: false\ntrigger_topic_docs: 5\ntrigger_new_claims: 30\ndraft_ttl_hours: 24\n",
    "recall/recall.yaml": 'answer_style: concise\nevidence_strategy: select\nanswer_format: structured\nselection_reasoning_effort: medium\nclaim_candidate_cap: 100\nclaim_cap: 50\nwindow_candidate_cap: 70\nepisode_summary_cap: 30\nwindow_cap: 7\nplan_queries: 2\nrerank_model: ""\nrerank_candidates: 120\n',
    "persona/profile.yaml": 'display_name: "T"\n',
}


def _engine(monkeypatch, tmp_path, files: dict[str, str] | None = None) -> Path:
    """A generated project's engine directory, pointed at by the driver under test.

    In a real project `engine/` sits beside app.py; loaded from `templates/` there is none,
    so one is materialized here and the module's paths are redirected at it.
    """
    engine = tmp_path / "engine"
    for rel, text in (ENGINE_FILES if files is None else files).items():
        path = engine / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    monkeypatch.setattr(app, "ENGINE_DIR", engine)
    monkeypatch.setattr(app, "PROFILE_PATH", engine / "persona" / "profile.yaml")
    monkeypatch.setattr(app, "CONTRACT_PATH", engine / "compile" / "contract.md")
    monkeypatch.setenv("OPENROUTER_API_KEY", "k")
    for name in (
        "PNEUMA_KNOWLEDGE_CHUNK_STRATEGY",
        "PNEUMA_KNOWLEDGE_EMBEDDING_MODEL",
        "PNEUMA_KNOWLEDGE_RECALL_ANSWER_STYLE",
        "PNEUMA_KNOWLEDGE_RECALL_CLAIM_CANDIDATE_CAP",
        "PNEUMA_KNOWLEDGE_RECALL_CLAIM_CAP",
        "PNEUMA_KNOWLEDGE_RECALL_WINDOW_CANDIDATE_CAP",
        "PNEUMA_KNOWLEDGE_RECALL_EPISODE_SUMMARY_CAP",
        "PNEUMA_KNOWLEDGE_RECALL_WINDOW_CAP",
        "PNEUMA_KNOWLEDGE_RECALL_EVIDENCE_STRATEGY",
        "PNEUMA_KNOWLEDGE_RECALL_ANSWER_FORMAT",
        "PNEUMA_KNOWLEDGE_RECALL_SELECTION_REASONING_EFFORT",
        "PNEUMA_KNOWLEDGE_LLM_MODEL_COMPILE",
        "PNEUMA_KNOWLEDGE_LLM_MODEL_RECALL",
        "PNEUMA_KNOWLEDGE_LLM_MODEL_ANSWER",
        "PNEUMA_KNOWLEDGE_ANSWER_REASONING_EFFORT",
        "PNEUMA_KNOWLEDGE_LLM_MODEL_DEEP",
        "PNEUMA_KNOWLEDGE_PROMPT_LANGUAGE",
    ):
        monkeypatch.delenv(name, raising=False)
    return engine


def test_driver_addresses_the_contract_and_profile_inside_the_engine():
    assert app.CONTRACT_PATH == app.ENGINE_DIR / "compile" / "contract.md"
    assert app.PROFILE_PATH == app.ENGINE_DIR / "persona" / "profile.yaml"
    assert app.ENGINE_DIR == app.PROJECT_ROOT / "engine"


def test_build_settings_resolves_strategy_from_the_engine_directory(monkeypatch, tmp_path):
    _engine(monkeypatch, tmp_path)
    settings = app.build_settings()
    assert settings.engine_dir == str(tmp_path / "engine")
    assert settings.chunk_strategy == "sentence"
    assert settings.recall_answer_style == "concise"
    assert settings.recall_claim_candidate_cap == 100
    assert settings.recall_claim_cap == 50
    assert settings.recall_window_candidate_cap == 70
    assert settings.recall_episode_summary_cap == 30
    assert settings.recall_window_cap == 7
    assert settings.recall_evidence_strategy == "select"
    assert settings.recall_answer_format == "structured"
    assert settings.recall_selection_reasoning_effort == "medium"
    assert settings.recall_plan_queries == 2
    assert settings.challenge_enabled is True
    assert settings.challenge_max_rounds == 3
    assert settings.evolve_auto_trigger is False
    assert settings.llm_model_compile == "openrouter:openai/x"
    assert settings.llm_model_answer == "openrouter:openai/x-pro"
    assert settings.answer_reasoning_effort == "high"
    assert settings.embedding_model == "openrouter:openai/y"
    # `deep` empty in the engine file means "answer deep questions with the recall model".
    assert settings.llm_model_deep == "openrouter:openai/x"


def test_the_environment_still_outranks_the_engine_file_in_the_driver(monkeypatch, tmp_path):
    """The precedence rule is the framework's, and the driver uses the framework's resolver
    rather than a second reading — so a one-off experiment works the same way everywhere."""
    _engine(monkeypatch, tmp_path)
    monkeypatch.setenv("PNEUMA_KNOWLEDGE_RECALL_CLAIM_CAP", "128")
    monkeypatch.setenv("PNEUMA_KNOWLEDGE_CHUNK_STRATEGY", "semantic")
    settings = app.build_settings()
    assert settings.recall_claim_cap == 128
    assert settings.chunk_strategy == "semantic"
    assert settings.recall_answer_style == "concise"  # untouched by the environment


def test_missing_models_name_the_engine_file_not_the_env(monkeypatch, tmp_path):
    files = dict(ENGINE_FILES)
    files["engine.yaml"] = 'compile: ""\nrecall: ""\nembedding: ""\n'
    _engine(monkeypatch, tmp_path, files)
    with pytest.raises(SystemExit) as exc:
        app.require_models()
    message = str(exc.value)
    assert "engine.yaml: compile" in message
    assert "engine/engine.yaml" in message


def test_prompt_overlays_reach_the_framework_catalog(monkeypatch, tmp_path):
    from pneuma_knowledge_core.prompts import catalog, reset_prompt_overrides

    key = "compile.challenge.questions_system"
    files = dict(ENGINE_FILES)
    files["prompts/overlays.yaml"] = f'overlays:\n  {key}: "ask the hard ones"\n'
    _engine(monkeypatch, tmp_path, files)
    try:
        assert app.apply_prompt_overlays() == 1
        assert catalog()[key] == "ask the hard ones"
    finally:
        # The catalog is process-global; restore it so no later test inherits the overlay.
        reset_prompt_overrides()


def test_the_language_pack_is_the_framework_text_and_the_project_overrides_it(
    monkeypatch, tmp_path
):
    """Two layers in one call, in this order. The project's own clause has to survive the
    pack — a pack applied afterwards would take it back, silently, in the layer nobody
    re-reads."""
    from pneuma_knowledge_core.prompts import (
        catalog,
        chinese_overlay,
        reset_prompt_overrides,
    )

    key = "compile.challenge.questions_system"
    files = dict(ENGINE_FILES)
    files["prompts/overlays.yaml"] = (
        f'language: zh\noverlays:\n  {key}: "ask the hard ones"\n'
    )
    _engine(monkeypatch, tmp_path, files)
    try:
        assert app.apply_prompt_overlays() == 1
        effective = catalog()
        assert effective[key] == "ask the hard ones"
        assert effective["compile.rules_header"] == chinese_overlay()["compile.rules_header"]
    finally:
        reset_prompt_overrides()


def test_the_environment_can_pin_the_prompt_language_for_one_run(monkeypatch, tmp_path):
    from pneuma_knowledge_core.prompts import (
        catalog,
        default_catalog,
        reset_prompt_overrides,
    )

    files = dict(ENGINE_FILES)
    files["prompts/overlays.yaml"] = "language: zh\noverlays: {}\n"
    _engine(monkeypatch, tmp_path, files)
    monkeypatch.setenv("PNEUMA_KNOWLEDGE_PROMPT_LANGUAGE", "en")
    try:
        assert app.apply_prompt_overlays() == 0
        assert catalog()["compile.rules_header"] == default_catalog()["compile.rules_header"]
    finally:
        reset_prompt_overrides()


def test_an_unknown_overlay_key_is_refused_rather_than_ignored(monkeypatch, tmp_path):
    files = dict(ENGINE_FILES)
    files["prompts/overlays.yaml"] = 'overlays:\n  not.a.real.key: "x"\n'
    _engine(monkeypatch, tmp_path, files)
    with pytest.raises(ValueError, match="unknown prompt key"):
        app.apply_prompt_overlays()


def test_build_settings_carries_the_contract_version(monkeypatch, tmp_path):
    """Job kinds beyond `compile` (groom/evolve/challenge) resolve their skill from
    settings.user_schema_base_version — an empty version bricks the first groom job.
    Found by the clean-room example build: a document crossed the rollover threshold
    and the groom job died on `no skill base registered for an empty version string`."""
    _engine(monkeypatch, tmp_path)
    settings = app.build_settings(base_version="app-v7")
    assert settings.user_schema_base_version == "app-v7"
    # And the default stays deliberately empty: compile passes its skill explicitly,
    # so a version only matters when the caller registered one.
    assert app.build_settings().user_schema_base_version == ""


async def _run_step(monkeypatch, *, drafts, enqueue_codes, policy="adopt-clean"):
    """Drive _evolve_step against a scripted draft/enqueue sequence; returns
    (exit_code, enqueue_calls). `drafts` is what successive pending-draft checks see."""
    draft_seq = list(drafts)
    codes = list(enqueue_codes)
    calls: list[tuple[str, dict]] = []

    async def fake_pending():
        return draft_seq.pop(0) if draft_seq else None

    async def fake_enqueue(kind, payload):
        calls.append((kind, payload))
        return codes.pop(0) if codes else 0

    monkeypatch.setattr(app, "_evolve_pending_draft", fake_pending)
    monkeypatch.setattr(app, "_evolve_enqueue", fake_enqueue)
    return await app._evolve_step(policy), calls


async def test_evolve_step_disposes_a_stuck_pending_draft_instead_of_hammering_run(monkeypatch):
    """The observed live failure: a retry loop calling `evolve run` eight times against
    the same pending draft. `step` adopts it and never touches `run`."""
    code, calls = await _run_step(
        monkeypatch, drafts=["t-1", None], enqueue_codes=[0]
    )
    assert code == 0
    assert calls == [("evolve_adopt", {"task_id": "t-1"})]


async def test_evolve_step_runs_then_disposes_the_new_draft(monkeypatch):
    code, calls = await _run_step(
        monkeypatch, drafts=[None, "t-2", None], enqueue_codes=[0, 0]
    )
    assert code == 0
    assert calls == [("evolve", {}), ("evolve_adopt", {"task_id": "t-2"})]


async def test_evolve_step_reports_nothing_to_do_and_keep_policy(monkeypatch):
    code, calls = await _run_step(monkeypatch, drafts=[None, None], enqueue_codes=[0])
    assert code == 0 and calls == [("evolve", {})]

    code, calls = await _run_step(monkeypatch, drafts=["t-3"], enqueue_codes=[], policy="keep")
    assert code == 2 and calls == []


async def test_evolve_step_surfaces_a_failed_adopt_instead_of_claiming_progress(monkeypatch):
    # Adopt job ran (code 0) but the draft is still pending afterwards → exit 2.
    code, calls = await _run_step(
        monkeypatch, drafts=["t-4", "t-4"], enqueue_codes=[0]
    )
    assert code == 2
    assert calls == [("evolve_adopt", {"task_id": "t-4"})]


def test_compile_drain_only_reclaims_jobs_on_explicit_recovery():
    """An interrupted `./app.py compile` leaves its job 'claimed'; claim_next then skips
    that user's queue forever. For a scaffold project this in-process drain is the ONLY
    drain path (no worker restart to self-heal), so it must requeue orphans before
    draining — without this, one Ctrl-C mid-compile bricks the project permanently."""
    src = APP_PATH.read_text(encoding="utf-8")
    compile_body = src.split("async def _compile(")[1].split("\nasync def ")[0]
    assert "if recover:" in compile_body
    assert "require_cli_queue_owner()" in compile_body
    heal = compile_body.index("requeue_orphaned_jobs")
    drain = compile_body.index("_drain_with_progress")
    assert heal < drain


def test_gate_retry_carries_the_per_source_treatments():
    """The one retry round must not overrule the intake decision.

    A compile job's payload can carry `treatments` — per source, whether it is digested in
    full or only distilled. Re-enqueuing with source_ids alone drops that map, so the retry
    compiles at the plan's default and a distil-only source gets fully digested. The retry
    is a second attempt at the SAME job, not a different one."""
    failed = _compile_job(False, "2026-01-01T10:00:00Z", ("source-a", "source-b"),
                          treatments={"source-a": "distil", "source-b": "digest"})
    already_retried = _compile_job(False, "2026-01-01T11:00:00Z",
                                   treatments={"source-a": "distil"})
    assert app._compile_retry_payloads([already_retried, failed]) == [
        {"source_ids": ["source-a"], "treatments": {"source-a": "distil"}},
        {"source_ids": ["source-b"], "treatments": {"source-b": "digest"}},
    ]


# --------------------------------------------------------------------- the two answer lanes


class _StubCanonical:
    def __init__(self, documents):
        self.documents = documents
        self.reads = 0

    async def list(self, _user_id, at=None):
        self.reads += 1
        return self.documents


class _StubDocument:
    """A canonical document as the archive helpers read one: a path, and nothing else."""

    def __init__(self, path: str):
        self.path = path

    def __repr__(self) -> str:  # pragma: no cover — assertion output only
        return f"_StubDocument({self.path!r})"


class _StubContext:
    """Just enough of the wiring context for one lane selection, no middleware."""

    def __init__(self, documents=()):
        self.lexical = "lexical"
        self.vectors = "vectors"
        self.store = "store"
        self.media = "media"
        self.embeddings = "embeddings"
        self.canonical = _StubCanonical(
            [d if hasattr(d, "path") else _StubDocument(str(d)) for d in documents]
        )
        self.roles: list[str] = []

    def get_chat_model(self, role):
        self.roles.append(role)
        return f"model:{role}"

    def get_reranker(self):
        return None

    def get_evidence_scorer(self):
        return None

    async def flush_traces(self):
        return None

    async def aclose(self):
        return None


class _StubFastAnswer:
    answer = "a direct lookup"
    used_claims = ("c1",)
    used_windows = ()
    used_episode_summaries = ()
    citation_handles: dict = {}
    claim_candidates = 12
    window_candidates = 8
    stages = ()
    token_usage = {"input": 300, "output": 20}


class _StubDeepAnswer:
    answer = "assembled across three documents [cite: src-a ¶1-2]"
    used_claims = ("c1", "c2")
    used_windows = ()
    read_documents = ("people/ada.md", "projects/atlas.md")
    trail = ({"tool": "search_claims"}, {"tool": "read_document"})
    stages = ()
    token_usage = {"input": 900, "output": 120}


def _stub_ask_environment(monkeypatch, *, documents=()):
    """Point `_ask` at a stubbed context and a scripted deep lane; return what was called."""
    from pneuma_knowledge_core.recall import deep as deep_module
    from pneuma_knowledge_core.recall import fast as fast_module
    from pneuma_knowledge_service import wiring

    calls: dict = {"ctx": _StubContext(documents)}

    class _Settings:
        recall_claim_cap = 40
        recall_window_cap = 6
        recall_answer_style = "conversational"
        recall_claim_candidate_cap = 80
        recall_window_candidate_cap = 60
        recall_episode_summary_cap = 16
        recall_evidence_strategy = "ranked"
        recall_all_context_chars = 0
        recall_selection_reasoning_effort = ""
        recall_answer_format = "text"
        recall_plan_queries = 0
        recall_rerank_candidates = 120
        recall_select_score_floor = 0.5
        recall_selection_timeout_s = 30.0
        answer_reasoning_effort = ""

    class _Skill:
        version = "app-v1"

    skill = _Skill()
    calls["skill"] = skill
    calls["settings"] = _Settings()
    monkeypatch.setattr(app, "write_run_report", lambda kind, payload: calls.update(report=payload))
    monkeypatch.setattr(app, "load_contract_skill", lambda: skill)
    monkeypatch.setattr(app, "build_settings", lambda base_version="": calls["settings"])
    monkeypatch.setattr(app, "user_id", lambda: "u-test")

    async def fake_build_context(_settings):
        return calls["ctx"]

    async def fake_deep_recall(user_id, question, **kwargs):
        calls["deep"] = (user_id, question, kwargs)
        return _StubDeepAnswer()

    async def fake_fast_recall(user_id, question, **kwargs):
        calls["fast"] = (user_id, question, kwargs)
        return _StubFastAnswer()

    monkeypatch.setattr(wiring, "build_context", fake_build_context)
    monkeypatch.setattr(wiring, "llm_call_config", lambda ctx, **kw: {})
    monkeypatch.setattr(deep_module, "deep_recall", fake_deep_recall)
    monkeypatch.setattr(fast_module, "fast_recall", fake_fast_recall)
    return calls


async def test_ask_deep_reaches_the_frameworks_agentic_lane(monkeypatch, capsys):
    """`--deep` must land on `recall.deep.deep_recall` — the coroutine the service route
    runs for mode=deep — with the deep model role and the canonical documents the loop
    walks, and it must print its own cost line so choosing it is never free by accident."""
    calls = _stub_ask_environment(
        monkeypatch, documents=["work/doc-1.md", "work/doc-2.md"]
    )
    code, usage = await app._ask("who signed off on both?", deep=True)
    assert code == 0 and usage == {"input": 900, "output": 120}
    assert "fast" not in calls, "the deep flag was ignored"
    assert calls["ctx"].canonical.reads == 1
    _user, question, kwargs = calls["deep"]
    assert question == "who signed off on both?"
    assert kwargs["model"] == "model:deep"
    assert calls["ctx"].roles == ["deep"]  # the fast roles are never even built
    assert [d.path for d in kwargs["documents"]] == ["work/doc-1.md", "work/doc-2.md"]
    assert kwargs["skill"] is calls["skill"]
    out = capsys.readouterr().out
    assert "(deep, " in out and "2 tool calls" in out and "2 documents read" in out
    assert "tokens {'input': 900, 'output': 120}" in out


async def test_the_fast_lane_sees_the_library_too(monkeypatch, capsys):
    """The driver asked `fast_recall` a question with no canonical documents at all, so a
    generated project answered every fast question with the library's glance missing and the
    whole-document selection pass switched off — both additive layers the service route has
    always supplied. Both lanes now read the same canonical listing, fetched once."""
    calls = _stub_ask_environment(
        monkeypatch, documents=["work/doc-1.md", "work/doc-2.md"]
    )
    code, usage = await app._ask("when did that land?")
    assert code == 0 and usage == {"input": 300, "output": 20}
    assert "deep" not in calls
    _user, _question, kwargs = calls["fast"]
    assert [d.path for d in kwargs["documents"]] == ["work/doc-1.md", "work/doc-2.md"]
    assert kwargs["skill"] is calls["skill"]
    assert calls["ctx"].canonical.reads == 1, "one canonical listing serves whichever lane runs"


async def test_the_fast_stats_line_prices_an_evidence_scorer_apart(monkeypatch, capsys):
    """A scorer's tokens are a different currency from the answering call's, so they are
    printed BESIDE the ledger and never inside it — and with no scorer the line is the one
    every existing project already prints."""
    calls = _stub_ask_environment(monkeypatch)
    await app._ask("when did that land?")
    plain = capsys.readouterr().out
    assert "tokens {'input': 300, 'output': 20})" in plain
    assert "scorer tokens" not in plain

    from pneuma_knowledge_core.recall import fast as fast_module

    class _ScoredAnswer(_StubFastAnswer):
        scorer_input_tokens = 4321

    async def scored_fast_recall(user_id, question, **kwargs):
        calls["fast"] = (user_id, question, kwargs)
        return _ScoredAnswer()

    monkeypatch.setattr(fast_module, "fast_recall", scored_fast_recall)
    await app._ask("when did that land?")
    scored = capsys.readouterr().out
    assert "tokens {'input': 300, 'output': 20} scorer tokens 4321)" in scored
    # The scorer is telemetry, not a second ledger: the returned usage is untouched.
    assert calls["report"]["token_usage"] == {"input": 300, "output": 20}


async def test_ask_answers_out_of_the_live_library_only(monkeypatch):
    """The driver handed the WHOLE canonical listing to both lanes with no `archive_active`,
    so a generated project answered out of pages the owner had archived — the one thing
    archiving is for. The archive is decided once here, exactly as the service route decides
    it in `_glance_inputs`: the live set goes to the lane, and the fact that an archive stands
    beside it is what turns the assembly filter's pin on."""
    for deep in (False, True):
        calls = _stub_ask_environment(
            monkeypatch,
            documents=["work/live.md", "archive/work/retired.md"],
        )
        assert (await app._ask("q", deep=deep))[0] == 0
        kwargs = calls["deep" if deep else "fast"][2]
        assert [d.path for d in kwargs["documents"]] == ["work/live.md"]
        assert kwargs["archive_active"] is True


async def test_ask_says_nothing_about_an_archive_that_does_not_exist(monkeypatch):
    """Nothing archived, nothing different: the flag rides along as False and the pin never
    runs, so a library with no archive answers byte-for-byte as it did before."""
    calls = _stub_ask_environment(monkeypatch, documents=["work/live.md"])
    assert (await app._ask("q"))[0] == 0
    assert calls["fast"][2]["archive_active"] is False


async def test_an_archive_alone_still_reaches_the_lane(monkeypatch):
    """Every page archived is an answering set with no page in it — which the lane must be
    HANDED, because the pin needs it. Only a library that never had an archive passes
    nothing (`_glance_inputs`: an empty list, never an omitted one)."""
    calls = _stub_ask_environment(monkeypatch, documents=["archive/work/retired.md"])
    assert (await app._ask("q"))[0] == 0
    kwargs = calls["fast"][2]
    assert kwargs["documents"] == [] and kwargs["archive_active"] is True


async def test_an_empty_library_still_asks_the_retrieval_only_lane(monkeypatch):
    """`documents=None` is what turns the glance off — the route's `_glance_inputs` returns
    nothing for an empty library, and so does this. A project that has ingested but not yet
    compiled must not start rendering an empty glance into every prompt."""
    calls = _stub_ask_environment(monkeypatch, documents=[])
    assert (await app._ask("q"))[0] == 0
    assert "documents" not in calls["fast"][2] and "skill" not in calls["fast"][2]
    calls = _stub_ask_environment(monkeypatch, documents=[])
    assert (await app._ask("q", deep=True))[0] == 0
    assert "documents" not in calls["deep"][2]


async def test_ask_refuses_the_fast_lane_knobs_under_deep(monkeypatch):
    """`evidence_strategy` / `answer_format` compose the fast lane's one-shot context; the
    deep lane builds its own as it searches. The API answers 400 here, so the CLI exits
    rather than accepting a flag it would silently drop."""
    _stub_ask_environment(monkeypatch)
    with pytest.raises(SystemExit, match="fast-lane knobs"):
        await app._ask("q", deep=True, evidence_strategy="all")
    with pytest.raises(SystemExit, match="fast-lane knobs"):
        await app._ask("q", deep=True, answer_format="structured")


@pytest.mark.parametrize("deep", [False, True])
@pytest.mark.parametrize("images", [False, True])
async def test_ask_passes_original_images_only_when_requested(monkeypatch, deep, images):
    calls = _stub_ask_environment(monkeypatch)
    await app._ask("q", deep=deep, include_original_modalities=("image",) if images else ())
    kwargs = calls["deep" if deep else "fast"][2]
    assert kwargs["media"] == (calls["ctx"].media if images else None)
    assert kwargs["image_mode"] == ("native" if images else "caption")


@pytest.mark.parametrize("override", [False, True])
async def test_fast_ask_uses_project_composition_and_accepts_question_overrides(monkeypatch, override):
    calls = _stub_ask_environment(monkeypatch)
    settings = calls["settings"]
    settings.recall_evidence_strategy = "select"
    settings.recall_answer_format = "structured"
    settings.recall_all_context_chars = 12345
    settings.recall_selection_reasoning_effort = "medium"
    settings.recall_select_score_floor = 0.73
    settings.recall_selection_timeout_s = 7.5
    scorer = object()
    monkeypatch.setattr(calls["ctx"], "get_evidence_scorer", lambda: scorer)
    await app._ask("q", **({"evidence_strategy": "all", "answer_format": "text"} if override else {}))
    kwargs = calls["fast"][2]
    assert kwargs["evidence_strategy"] == ("all" if override else "select")
    assert kwargs["answer_format"] == ("text" if override else "structured")
    assert kwargs["all_context_chars"] == 12345
    assert kwargs["selection_reasoning_effort"] == "medium"
    assert kwargs["evidence_scorer"] is scorer
    assert kwargs["select_score_floor"] == 0.73
    assert kwargs["evidence_selection_timeout"] == 7.5


@pytest.mark.parametrize("deep", [False, True])
def test_cli_ask_dispatches_parsed_options_to_the_lane(monkeypatch, deep):
    seen = {}

    async def capture(question, **kwargs):
        seen.update(question=question, **kwargs)
        return 3, {}

    monkeypatch.setattr(app, "ensure_framework", lambda: None)
    monkeypatch.setattr(app, "_ask", capture)
    options = (["--deep"] if deep else ["--evidence-strategy", "ranked", "--answer-format", "structured"])
    monkeypatch.setattr(sys, "argv", [
        "app.py", "ask", "who signed off?", *options, "--sources", "--style", "conversational",
        "--as-of", "2025-06-20T21:00:00+08:00", "--include-original", "image",
    ])
    assert app.main() == 3
    assert seen == {
        "question": "who signed off?", "deep": deep, "show_sources": True,
        "style": "conversational", "evidence_strategy": None if deep else "ranked",
        "answer_format": None if deep else "structured",
        "as_of": app.parse_as_of("2025-06-20T21:00:00+08:00"),
        "include_original_modalities": ("image",),
    }


@pytest.mark.parametrize("option,value", [
    ("--include-original", "audio"), ("--evidence-strategy", "unknown"), ("--answer-format", "unknown"),
])
def test_cli_ask_rejects_unsupported_choices_before_dispatch(monkeypatch, option, value):
    monkeypatch.setattr(sys, "argv", ["app.py", "ask", "q", option, value])
    with pytest.raises(SystemExit) as refusal:
        app.main()
    assert refusal.value.code == 2


# ─────────────────────────────────────── the base model spec, when a coding agent compiles


def test_the_base_model_spec_is_never_an_executor():
    """`agent:codex` in the base spec is what every unnamed role falls back to, and the
    framework refuses an executor for every role but `compile` — so a project generated with
    `compiler = "codex"` died at startup on EVERY command. Recall is the fallback: the
    strongest thing left that IS a model."""
    assert app.base_model_spec({"compile": "openrouter:x/y", "recall": "openrouter:a/b"}) == (
        "openrouter:x/y"
    )
    assert app.base_model_spec({"compile": "agent:codex", "recall": "openrouter:a/b"}) == (
        "openrouter:a/b"
    )
    assert app.base_model_spec({"compile": "agent:claude-code", "recall": ""}) == ""


def _agent_project(monkeypatch, tmp_path, compile_spec: str):
    """`build_settings` over a project whose compile role is `compile_spec`, with the engine
    reads stubbed and this project's own ports in the environment."""
    monkeypatch.setattr(app, "PROJECT_ROOT", tmp_path)
    monkeypatch.setattr(app, "DATA_ROOT", tmp_path / "data")
    monkeypatch.setattr(app, "ENGINE_DIR", tmp_path / "engine")
    monkeypatch.setattr(
        app,
        "require_models",
        lambda require_key=True: {
            "compile": compile_spec,
            "recall": "openrouter:openai/gpt-x",
            "embedding": "openrouter:openai/text-embedding-3-small",
            "answer": "openrouter:openai/gpt-x",
            "deep": "openrouter:openai/gpt-x",
        },
    )
    monkeypatch.setattr(app, "apply_prompt_overlays", lambda: None)
    monkeypatch.setattr(app, "load_profile", lambda: {"locale": {"timezone": "UTC"}})
    monkeypatch.setattr(
        app,
        "engine_strategy",
        lambda: {"llm_model_compile": compile_spec, "llm_model_recall": "openrouter:openai/gpt-x"},
    )
    return app.build_settings()


@pytest.fixture(autouse=True)
def _no_inherited_connection_env(monkeypatch):
    """These tests are about what the DRIVER resolves; a developer's own shell (or the repo's
    `.env`) stating a connection would decide the answer for it."""
    for name, _field in _connection_names():
        monkeypatch.delenv(name, raising=False)


def _connection_names():
    from pneuma_knowledge_service.coding_agent.launcher import CONNECTION_SETTINGS

    return CONNECTION_SETTINGS


def test_an_agent_compiler_produces_settings_every_role_can_resolve(monkeypatch, tmp_path):
    """The acceptance blocker: `./app.py <anything>` died in `wiring.check_executors` because
    the base spec was `agent:codex`. This is that check, run over the settings the template
    actually builds."""
    from pneuma_knowledge_service.wiring import check_executors, executor_for

    settings = _agent_project(monkeypatch, tmp_path, "agent:codex")
    assert not settings.llm_model.startswith("agent:")
    check_executors(settings)  # would raise for any role resolving to an executor
    assert executor_for(settings, "compile").is_agent
    assert not executor_for(settings, "default").is_agent


def test_a_model_compiler_still_puts_compile_in_the_base_spec(monkeypatch, tmp_path):
    settings = _agent_project(monkeypatch, tmp_path, "openrouter:openai/gpt-compile")
    assert settings.llm_model == "openrouter:openai/gpt-compile"


def test_the_env_states_which_library_and_the_derivation_is_only_the_fallback(
    monkeypatch, tmp_path
):
    """`.env` is the source of truth for WHICH library this is, because `pkc` reads it and
    has no `app.py` to derive it. So the driver prefers it — and the isolation check then
    judges the value the whole project will actually use."""
    monkeypatch.setenv("PNEUMA_APP_PG_PORT", "15499")
    monkeypatch.setenv("PNEUMA_APP_QDRANT_PORT", "16499")
    monkeypatch.setenv("PNEUMA_APP_MEILI_PORT", "17499")
    monkeypatch.setenv("PNEUMA_APP_RUSTFS_PORT", "19499")
    settings = _agent_project(monkeypatch, tmp_path, "agent:codex")
    assert ":15499/" in settings.pg_dsn and ":16499" in settings.qdrant_url

    monkeypatch.setenv("PNEUMA_KNOWLEDGE_MEILI_KEY", "stated-in-env")
    monkeypatch.setenv(
        "PNEUMA_KNOWLEDGE_PG_DSN", "postgresql://u:p@localhost:15499/pneuma_knowledge"
    )
    settings = _agent_project(monkeypatch, tmp_path, "agent:codex")
    assert settings.pg_dsn == "postgresql://u:p@localhost:15499/pneuma_knowledge"
    assert settings.meili_key == "stated-in-env"


def test_a_stated_connection_that_points_elsewhere_is_still_refused(monkeypatch, tmp_path):
    """Preferring the env does not weaken the isolation check: a `.env` naming some other
    stack's port is exactly the drift the check exists for, and it now sees it."""
    monkeypatch.setenv("PNEUMA_APP_PG_PORT", "15499")
    monkeypatch.setenv(
        "PNEUMA_KNOWLEDGE_PG_DSN", "postgresql://u:p@localhost:15432/pneuma_knowledge"
    )
    with pytest.raises(SystemExit, match="isolation check failed"):
        _agent_project(monkeypatch, tmp_path, "agent:codex")


# ────────────────────────────────────── what counts as a job the drain should retry (B6)


def _job(**fields) -> dict:
    base = {
        "job_id": "j",
        "kind": "compile",
        "status": "done",
        "ok": False,
        "detail": None,
        "snapshot_ref": None,
        "payload": {"source_ids": ["s1"]},
    }
    base.update(fields)
    return base


def test_a_job_that_committed_is_never_a_gate_rejection():
    """THE RULE. A round that named a commit or a projection wrote to canonical, so re-running
    it is not a repair — it is a second compile of the same material, on the owner's own
    subscription, on every drain forever. `ok = false` alone cannot decide this: the worker's
    catch-all error path can write that flag over a round that had already finished."""
    assert app.committed(_job(snapshot_ref="deadbeef")) is True
    assert app.committed(_job(detail='projection:{"upserted": 4}')) is True
    assert app.committed(_job(detail="worker error: COALESCE could not convert type")) is False
    assert app.committed(_job()) is False


def test_the_retry_round_skips_the_jobs_that_committed():
    jobs = [
        _job(job_id="a", snapshot_ref="c0ffee", detail="worker error: something after finish"),
        _job(job_id="b", payload={"source_ids": ["s2"]}),
    ]
    unresolved = app._unresolved_failures(jobs)
    assert [j["job_id"] for j in unresolved] == ["b"]


def test_a_committed_job_also_covers_its_sources_for_the_other_failures():
    """A source whose compile committed is a source nothing is owed for, so an older failed
    job over the same source stops counting as unresolved too."""
    jobs = [
        _job(job_id="old", detail="rejected", completed_at="2026-01-01T10:00:00Z"),
        _job(job_id="new", snapshot_ref="c0ffee", detail="worker error: after the fact",
             completed_at="2026-01-01T11:00:00Z"),
    ]
    assert app._unresolved_failures(jobs) == []


def test_a_gate_rejection_is_still_a_gate_rejection():
    """Nothing written, nothing recorded to write — the case the retry round exists for."""
    jobs = [_job(job_id="r", detail="citation: claim has no provenance")]
    assert [j["job_id"] for j in app._unresolved_failures(jobs)] == ["r"]


def test_the_compile_usage_line_is_printed_only_when_a_model_of_ours_ran():
    """Under an agent executor `_compile` builds no chat model, so there is no tracker and no
    usage — and the unconditional `Compile-model tokens:` print made every unattended drain
    end in `KeyError: 'input_tokens'`, exit 1, with `Unresolved failed jobs:` never printed
    and `flush_traces()` never run."""
    src = APP_PATH.read_text(encoding="utf-8")
    body = src[src.index("async def _compile(") : src.index("def cmd_compile(")]
    guard = body.index("if usage:")
    assert guard < body.index("Compile-model tokens:")
    # The two things the traceback used to skip both happen before the failure return.
    assert body.index("await ctx.flush_traces()") < body.index("Unresolved failed jobs:")
    assert body.index("Unresolved failed jobs:") < body.index("return 1, usage")


# ──────────────────────────────── the skill's hash must keep naming the current engine


def _skill_project(tmp_path, backend: str = "codex", *, shim: bool = True):
    directory = {"codex": ".agents", "claude-code": ".claude"}[backend]
    skills = tmp_path / directory / "skills"
    skills.mkdir(parents=True)
    (skills / "skill-version.json").write_text(
        json.dumps({"backend": backend, "sha256": "deadbeef"}), encoding="utf-8"
    )
    if shim:
        bin_dir = tmp_path / "bin"
        bin_dir.mkdir()
        (bin_dir / "pkc").write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        (bin_dir / "pkc").chmod(0o755)
    return tmp_path


def test_writing_the_profile_re_renders_the_installed_skill(monkeypatch, tmp_path, capsys):
    """`app.py init` writes the owner profile, and the profile is one of the inputs a skill
    package is rendered from — so an installed skill goes stale the moment `init` runs, and
    the `Executor-Skill:` trailer stops naming a text a fresh rendering reproduces."""
    project = _skill_project(tmp_path)
    monkeypatch.setattr(app, "PROJECT_ROOT", project)
    calls: list[list[str]] = []

    class _Result:
        returncode = 0
        stdout = ""
        stderr = ""

    monkeypatch.setattr(
        app.subprocess, "run", lambda argv, **kw: calls.append(list(argv)) or _Result()
    )
    app.refresh_steward_skill()
    assert len(calls) == 1
    assert calls[0][1:] == [
        "skill",
        "install",
        "--backend",
        "codex",
        "--project",
        str(project),
    ]
    assert "re-rendered" in capsys.readouterr().out


def test_only_the_backends_the_project_already_chose_are_re_rendered(monkeypatch, tmp_path):
    """A refresh is never a decision to install a harness nobody asked for."""
    project = _skill_project(tmp_path, "claude-code")
    monkeypatch.setattr(app, "PROJECT_ROOT", project)
    calls: list[list[str]] = []

    class _Result:
        returncode = 0
        stdout = ""
        stderr = ""

    monkeypatch.setattr(
        app.subprocess, "run", lambda argv, **kw: calls.append(list(argv)) or _Result()
    )
    app.refresh_steward_skill()
    assert [a for c in calls for a in c if a in ("codex", "claude-code")] == ["claude-code"]


def test_a_project_without_a_skill_runs_nothing(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "PROJECT_ROOT", tmp_path)

    def _never(*_a, **_kw):
        raise AssertionError("a project with no skill must not shell out")

    monkeypatch.setattr(app.subprocess, "run", _never)
    app.refresh_steward_skill()


def test_a_refresh_that_fails_names_the_command_and_does_not_raise(
    monkeypatch, tmp_path, capsys
):
    """The profile is already written by then: `init` must finish."""
    project = _skill_project(tmp_path)
    monkeypatch.setattr(app, "PROJECT_ROOT", project)

    class _Result:
        returncode = 4
        stdout = ""
        stderr = "drift"

    monkeypatch.setattr(app.subprocess, "run", lambda *_a, **_kw: _Result())
    app.refresh_steward_skill()
    out = capsys.readouterr().out
    assert "bin/pkc skill install --backend codex" in out


def test_the_claim_count_survives_the_run_facts_appended_after_the_projection():
    """A finished compile's detail is `projection:{…}; rounds:1` — the projection plus the
    facts the round had to state beside it. Reading the whole string as JSON failed, so the
    drain printed `done` for every round that had a claim count to report."""
    assert app.claims_from_detail('projection:{"upserted": 6}') == 6
    assert app.claims_from_detail('projection:{"upserted": 6}; rounds:1') == 6
    assert (
        app.claims_from_detail(
            'projection:{"upserted": 0}; rounds:2; archive_refusals:["work/x.md"]'
        )
        == 0
    )
    assert app.claims_from_detail("citation: no provenance") is None
    assert app.claims_from_detail(None) is None


def _source_contract(text="Keep the launch pending until review."):
    return {
        "schema": "pneuma.source.owner-dialogue/v1", "provider": "mock",
        "dialogue_id": "dialogue-1", "owner_id": "team-owner",
        "turns": [{"turn_id": "turn-1", "role": "owner",
                   "said_at": "2026-01-10T09:15:00+08:00", "text": text}],
        "metadata": {"purpose": "test source fidelity"},
    }


def test_material_inventory_preserves_contract_structure_and_date_precision(tmp_path):
    import json

    payload = _source_contract()
    (tmp_path / "02-dialogue.json").write_text(json.dumps(payload))
    (tmp_path / "01-note.md").write_text(
        "---\ndate: 2026-01-09\nauthor: Ada\nlabels: [decision, pending]\n---\nA note.\n")
    prepared = app.prepare_materials(tmp_path)
    assert [item["file"] for item in prepared] == ["01-note.md", "02-dialogue.json"]
    assert prepared[0]["meta"] == {"date": "2026-01-09", "author": "Ada",
                                   "labels": ["decision", "pending"], "occurred_on": "2026-01-09"}
    source = prepared[1]["contract"]
    assert source.owner_id == "team-owner"
    assert source.turns[0].said_at.isoformat() == payload["turns"][0]["said_at"]
    assert source.turns[0].text == payload["turns"][0]["text"]
    assert source.metadata == payload["metadata"]
    assert all(len(item["sha256"]) == 64 for item in prepared)


@pytest.mark.parametrize("body", ["unattributed introduction\nAda: hello", "Ada: \n", "no turns"])
def test_invalid_markdown_transcript_is_rejected_before_ingestion(tmp_path, body):
    (tmp_path / "chat.md").write_text("---\ntype: conversation\n---\n" + body)
    with pytest.raises(ValueError, match="chat.md"):
        app.prepare_materials(tmp_path)


async def test_full_inventory_validation_precedes_any_context_or_ingest(tmp_path, monkeypatch):
    import json
    from pneuma_knowledge_service import wiring

    (tmp_path / "01.json").write_text(json.dumps(_source_contract()))
    (tmp_path / "02.json").write_text('{"schema": "unknown/v1"}')

    async def forbidden(*args, **kwargs):
        pytest.fail("invalid inventory opened a runtime context")

    monkeypatch.setattr(wiring, "build_context", forbidden)
    with pytest.raises(ValueError, match="02.json"):
        await app._ingest(tmp_path)


async def test_markdown_conversation_keeps_metadata_without_fabricating_turn_times(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from pneuma_knowledge_service import wiring, ingest

    (tmp_path / "chat.md").write_text(
        "---\ntype: conversation\ndate: 2026-01-10\nparticipants: [Ada, Bob]\n---\nAda: A plan.\nBob: Not yet.\n")
    seen = {}

    async def close():
        seen["closed"] = True

    async def context(*args, **kwargs):
        return SimpleNamespace(aclose=close)

    async def profile(*args):
        pass

    async def capture(ctx, uid, turns, **kwargs):
        seen.update(turns=turns, **kwargs)
        return SimpleNamespace(source_id="source-x", deduplicated=False)

    monkeypatch.setattr(app, "build_settings", lambda: object())
    monkeypatch.setattr(app, "upsert_owner_profile", profile)
    monkeypatch.setattr(app, "write_run_report", lambda kind, payload: seen.update(report=payload))
    monkeypatch.setattr(wiring, "build_context", context)
    monkeypatch.setattr(ingest, "ingest_conversation", capture)
    assert await app._ingest(tmp_path) == 0
    assert all(turn.at is None for turn in seen["turns"])
    assert seen["meta"]["participants"] == ["Ada", "Bob"]
    assert seen["meta"]["occurred_on"] == "2026-01-10"
    assert seen["report"]["status"] == "complete" and seen["closed"]


async def test_build_stops_at_first_incomplete_drain_and_preserves_receipt(tmp_path, monkeypatch):
    import json
    from types import SimpleNamespace
    from pneuma_knowledge_service import wiring, ingest_sources

    for name in ("01.json", "02.json"):
        (tmp_path / name).write_text(json.dumps(_source_contract()))
    seen = {"imports": 0, "drains": 0}

    async def close():
        seen["closed"] = True

    async def context(*args):
        return SimpleNamespace(aclose=close)

    async def profile(*args):
        pass

    async def ingest(*args):
        seen["imports"] += 1
        return SimpleNamespace(sources=[SimpleNamespace(source_id="s1", deduplicated=False)])

    async def drain():
        seen["drains"] += 1
        return 1, {}

    monkeypatch.setattr(wiring, "build_context", context)
    monkeypatch.setattr(ingest_sources, "ingest_source_contract", ingest)
    monkeypatch.setattr(app, "build_settings", lambda: object())
    monkeypatch.setattr(app, "upsert_owner_profile", profile)
    monkeypatch.setattr(app, "_compile", drain)
    monkeypatch.setattr(app, "write_run_report", lambda kind, payload: seen.update(report=payload))
    assert await app._ingest(tmp_path, compile_each=True) == 1
    assert seen["imports"] == seen["drains"] == 1
    assert seen["report"]["status"] == "incomplete"
    assert seen["report"]["failed_at"] == "01.json"
    assert len(seen["report"]["inputs"]) == 2
    assert seen["closed"]


async def test_sources_resolve_compiled_citations_and_reject_invalid_bounds():
    from types import SimpleNamespace
    from pneuma_knowledge_core.domain.source import StructureMap

    class Store:
        async def get(self, uid, sid):
            assert (uid, sid) == ("u", "raw-source")
            return SimpleNamespace(blocks=[0, 1, 2])

        async def fetch(self, uid, sid, locator):
            # Use the real locator grammar: a hand-written fake must not accept a wrong key.
            assert StructureMap().resolve(locator) == (1, 2)
            return "The exact two source paragraphs."

    answer = SimpleNamespace(
        answer="A claim [cite: s01 ¶1-2, ¶9] [cite: s01 ¶1-2]",
        citation_handles={"s01": "raw-source"}, used_windows=(),
    )
    spans = await app.cited_source_spans(Store(), "u", answer)
    assert len(spans) == 2
    assert spans[0]["text"] == "The exact two source paragraphs."
    assert "error" in spans[1] and "text" not in spans[1]


async def test_unstated_profile_does_not_invent_personal_facts_or_dates(monkeypatch):
    from types import SimpleNamespace

    seen = {}

    async def persist(uid, payload):
        seen.update(payload)

    monkeypatch.setattr(app, "load_profile", lambda: {
        "locale": {"country": "CN", "timezone": "Asia/Shanghai", "language": "zh-CN"},
        "provenance": dict.fromkeys(("region", "timezone", "language"), "deployment_default"),
    })
    await app.upsert_owner_profile(SimpleNamespace(store=SimpleNamespace(upsert_user_profile=persist)), "team-library")
    assert seen["source"] == "unstated"
    assert not seen["display_name"] and not seen["occupation"] and not seen["bio"]
    assert not seen["joined_at"] and not any(seen["workspace"].values())
    assert not seen["industry"] and not seen["role"] and not seen["level"]
    assert not seen["locale"]["timezone"] and not seen["locale"]["country"]
    assert not any(seen["preferences"].values())
    from pneuma_knowledge_core.domain.user import PROFILE_FIELDS
    assert all(seen["provenance"][key] == "placeholder" for key in PROFILE_FIELDS)


async def test_declared_industry_is_a_profile_even_without_a_name(monkeypatch):
    from types import SimpleNamespace

    seen = {}

    async def persist(uid, payload):
        seen.update(payload)

    monkeypatch.setattr(app, "load_profile", lambda: {"industry": "tech"})
    await app.upsert_owner_profile(SimpleNamespace(store=SimpleNamespace(upsert_user_profile=persist)), "team-library")
    assert seen["source"] == "user"
    assert seen["industry"] == "tech"
    assert not seen["display_name"] and not seen["locale"]["country"]
    from pneuma_knowledge_service.persona_profile import is_placeholder
    assert not is_placeholder(seen)
    assert seen["provenance"]["industry"] == "owner"
    assert seen["provenance"]["display_name"] == "placeholder"


def test_live_console_worker_blocks_cli_queue_takeover(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(app.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(stdout="postgres\nworker\n"))
    with pytest.raises(RuntimeError, match="console worker is running"):
        app.require_cli_queue_owner()


@pytest.mark.parametrize("failure, message", [
    (FileNotFoundError(), "Docker CLI was not found"),
    (app.subprocess.CalledProcessError(1, ["docker", "compose"]), "Cannot inspect queue ownership"),
])
def test_queue_owner_failures_have_actionable_cli_errors(monkeypatch, failure, message):
    def fail(*args, **kwargs):
        raise failure

    monkeypatch.setattr(app.subprocess, "run", fail)
    with pytest.raises(app.CliError, match=message):
        app.require_cli_queue_owner()


def test_main_reports_operational_error_without_a_traceback(monkeypatch, capsys):
    def fail(args):
        raise app.CliError("Start Docker before compiling.")

    monkeypatch.setattr(app, "ensure_framework", lambda: None)
    monkeypatch.setattr(app, "load_env_file", lambda path: None)
    monkeypatch.setattr(app, "cmd_compile", fail)
    monkeypatch.setattr(app.sys, "argv", ["app.py", "compile"])
    assert app.main() == 1
    assert capsys.readouterr().err == "Start Docker before compiling.\n"


def test_build_stack_start_reports_missing_docker(monkeypatch, capsys):
    def unavailable(*args, **kwargs):
        raise FileNotFoundError()

    monkeypatch.setattr(app.subprocess, "run", unavailable)
    assert app.cmd_up(None) == 1
    assert "Docker CLI was not found" in capsys.readouterr().err


async def test_status_reports_query_failure_and_closes_context(monkeypatch, capsys):
    from types import SimpleNamespace
    from pneuma_knowledge_service import wiring

    closed = []

    async def unavailable(uid):
        raise ConnectionError("private connection detail")

    async def close():
        closed.append(True)

    async def context(settings):
        return SimpleNamespace(store=SimpleNamespace(list=unavailable), aclose=close)

    monkeypatch.setattr(app.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(returncode=0))
    monkeypatch.setattr(app, "build_settings", lambda **kwargs: None)
    monkeypatch.setattr(app, "user_id", lambda: "status-test")
    monkeypatch.setattr(app, "keyless_env", lambda env: [])
    monkeypatch.setattr(wiring, "build_context", context)
    assert await app._status() == 1
    assert closed == [True]
    output = capsys.readouterr().out
    assert "Library unreachable (ConnectionError)" in output
    assert "private connection detail" not in output


async def test_audit_reports_immutable_history_without_writing_canonical(monkeypatch):
    from types import SimpleNamespace
    from pneuma_knowledge_service import wiring
    from pneuma_knowledge_core.domain.canonical import CanonicalDocument

    archived = CanonicalDocument(doc_id="retired", path="archive/topics/retired.md",
                                 frontmatter={"type": "topic", "slug": "retired"},
                                 body="Old assertion. <!-- c:aa11 -->")
    seen = {}

    async def documents(uid):
        return [archived]

    async def counts(uid):
        return {}

    async def close():
        seen["closed"] = True

    async def context(settings):
        # No write port: an accidental canonical mutation would fail this test.
        return SimpleNamespace(canonical=SimpleNamespace(list=documents),
                               store=SimpleNamespace(block_counts=counts), aclose=close)

    monkeypatch.setattr(app, "build_settings", lambda **kwargs: SimpleNamespace(overview_budget_chars=2000))
    monkeypatch.setattr(app, "user_id", lambda: "audit-test")
    monkeypatch.setattr(app, "keyless_env", lambda env: [])
    monkeypatch.setattr(app, "write_run_report", lambda kind, payload: seen.update(kind=kind, report=payload))
    monkeypatch.setattr(wiring, "build_context", context)
    assert await app._audit() == 1
    assert seen["closed"] and seen["kind"] == "audit"
    assert len(seen["report"]["findings"]) == 1
    assert seen["report"]["findings"][0]["path"] == archived.path


async def test_answer_report_retains_degradation_and_question_time(monkeypatch, capsys):
    calls = _stub_ask_environment(monkeypatch)
    monkeypatch.setattr(_StubFastAnswer, "answer_format_degraded", "invalid_citations", raising=False)
    at = app.parse_as_of("2026-01-10T09:00:00+08:00")
    await app._ask("q", as_of=at)
    assert "Degraded: answer_format_degraded=invalid_citations" in capsys.readouterr().out
    assert calls["report"]["answer_format_degraded"] == "invalid_citations"
    assert calls["report"]["as_of"] == at.isoformat()
    assert calls["fast"][2]["as_of"] == at
