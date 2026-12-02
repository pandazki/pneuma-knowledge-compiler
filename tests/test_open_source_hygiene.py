"""Hygiene checks for what this repository publishes."""

from __future__ import annotations

import gzip
import os
import re
import subprocess
import tarfile
import zlib
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {
    "",
    ".css",
    ".example",
    ".html",
    ".ini",
    ".js",
    ".json",
    ".jsonl",
    ".md",
    ".mjs",
    ".py",
    ".sh",
    ".sql",
    ".toml",
    ".ts",
    ".tsx",
    ".txt",
    ".yaml",
    ".yml",
}
SKIP_PARTS = {
    ".git",
    ".pytest_cache",
    ".venv",
    "node_modules",
    "dist",
    "__pycache__",
}
SKIP_NAMES = {".env", "pnpm-lock.yaml"}


DENYLIST_PATH = ROOT / "local" / "hygiene-denylist.txt"

_DENYLIST_MISSING = (
    f"no private denylist at {DENYLIST_PATH.relative_to(ROOT)} — content-specific hygiene "
    "is enforced only where that file exists. The terms a repository must never publish are "
    "themselves private: writing them into a tracked test would publish the very list it "
    "guards. Keep them in that git-ignored file, one regex per line."
)


def _denylist_pattern() -> re.Pattern[str] | None:
    """The private terms this repository must never publish, loaded from outside the repository.

    Deliberately NOT a literal list in tracked code. A denylist names what has to stay
    unpublished, so committing one publishes it — and obfuscating the entries by splicing
    string literals fools a grep, not a reader. The tracked half of this file therefore keeps
    only shape-based checks (secret-shaped strings, absolute local paths, embedded archives),
    which need no knowledge of anyone's private vocabulary; the content-specific half reads
    an operator-local file and skips when it is absent, so an outside contributor is never
    failed by a rule they cannot see.
    """
    if not DENYLIST_PATH.exists():
        return None
    terms = [
        line.strip()
        for line in DENYLIST_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    if not terms:
        return None
    return re.compile("|".join(terms), re.IGNORECASE)


def _public_files(*pathspecs: str) -> list[Path]:
    """Tracked and publishable untracked files, including names with arbitrary bytes."""
    output = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", *pathspecs],
        cwd=ROOT,
    )
    paths = (Path(os.fsdecode(name)) for name in output.split(b"\0") if name)
    return [ROOT / path for path in paths
            if not SKIP_PARTS.intersection(path.parts) and (ROOT / path).is_file()]


def _public_text_files() -> list[Path]:
    return [path for path in _public_files()
            if path.name not in SKIP_NAMES and path.suffix.lower() in TEXT_SUFFIXES]


def test_publishable_files_follow_git_even_before_commit(tmp_path, monkeypatch):
    monkeypatch.setitem(globals(), "ROOT", tmp_path)
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / ".gitignore").write_text("*.local\n")
    for name in ("notes.local", "tracked.local", "new\t\u6587\u6863.md"):
        (tmp_path / name).write_text("synthetic")
    subprocess.run(["git", "-C", str(tmp_path), "add", "-f", "tracked.local"], check=True)
    assert {path.name for path in _public_files()} == {".gitignore", "tracked.local", "new\t\u6587\u6863.md"}


def test_no_provider_key_shapes_in_tracked_files() -> None:
    """No file git tracks may carry a real provider-key-shaped string.

    Shape-based and public-safe (no private vocabulary needed). This exists because a
    `.env.keyed` variant with a real OpenRouter key was once committed and reached the
    brink of a public push — caught by GitHub push protection, not by this suite, since
    suffix-filtered scans skipped the file. Tracked files are scanned regardless of
    suffix. The length floor (40) deliberately clears the short fake keys test fixtures
    use to prove key-rejection behavior."""
    key_shape = re.compile(r"sk-(?:or-v\d+-)?[A-Za-z0-9]{40,}")
    tracked = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True
    ).stdout.decode("utf-8", errors="surrogateescape")
    violations: list[str] = []
    for name in tracked.split("\0"):
        if not name:
            continue
        path = ROOT / name
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for match in key_shape.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            violations.append(f"{name}:{line}")
    assert not violations, "provider-key-shaped strings in tracked files:\n" + "\n".join(violations)


def test_no_source_file_is_secretly_binary() -> None:
    """A source file with a NUL byte in it is a source file nobody can review.

    Git decides text-vs-binary by looking for a NUL in the first few kilobytes, so ONE
    stray control character — a mistyped escape, a bad paste — turns a whole module into
    `Bin 0 -> 5098 bytes` in every diff, review and blame from then on. The code still
    compiles and every test still passes, which is exactly why nothing else catches it.

    Scoped to the text suffixes this file already enumerates: a `.png` is legitimately
    binary and is not a source file.
    """
    violations: list[str] = []
    for path in _public_text_files():
        try:
            data = path.read_bytes()
        except OSError:
            continue
        at = data.find(b"\0")
        if at != -1:
            line = data.count(b"\n", 0, at) + 1
            violations.append(f"{path.relative_to(ROOT)}:{line}")
    assert not violations, (
        "NUL byte in a text source file — git will treat it as binary and every diff of "
        "it becomes unreadable:\n" + "\n".join(violations)
    )


def test_the_eval_package_is_a_leaf_and_cannot_leak_into_what_it_judges() -> None:
    """Invariant I6, as a fact about the import graph rather than a discipline.

    An eval dataset holds the answers, the rubrics and the expected evidence. Nothing in a
    compile or a recall input may come from there, and the mechanism is the package
    direction: `eval` depends on `core`, and neither `core` nor `service` — nor the ops
    scripts, nor the scaffold — may name it. A leak would need an import that does not
    exist, and this test is what keeps it from being added by accident.
    """
    watched = [
        ROOT / "packages" / "pneuma-knowledge-core" / "src",
        ROOT / "packages" / "pneuma-knowledge-service" / "src",
        ROOT / "packages" / "pneuma-knowledge-strategies" / "src",
        ROOT / "scripts",
        ROOT / "scaffold",
    ]
    offenders: list[str] = []
    for root in watched:
        for path in root.rglob("*.py"):
            text = path.read_text(encoding="utf-8", errors="ignore")
            for line_no, line in enumerate(text.splitlines(), 1):
                stripped = line.strip()
                if not (stripped.startswith("import ") or stripped.startswith("from ")):
                    continue
                if "pneuma_knowledge_eval" in stripped:
                    offenders.append(f"{path.relative_to(ROOT)}:{line_no}")
    assert not offenders, (
        "the eval package must stay a leaf (I6); imported from:\n" + "\n".join(offenders)
    )
    # …and the dependency it declares runs the other way.
    manifest = (
        ROOT / "packages" / "pneuma-knowledge-eval" / "pyproject.toml"
    ).read_text(encoding="utf-8")
    assert "pneuma-knowledge-core" in manifest


def test_private_brand_language_is_absent_from_paths_and_text() -> None:
    pattern = _denylist_pattern()
    if pattern is None:
        pytest.skip(_DENYLIST_MISSING)
    violations: list[str] = []
    for path in _public_files():
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        relative = path.relative_to(ROOT).as_posix()
        if pattern.search(relative):
            violations.append(f"path:{relative}")
        text = path.read_text(encoding="utf-8", errors="ignore")
        for match in pattern.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            violations.append(f"text:{relative}:{line}")
    assert not violations, "private terms in published files:\n" + "\n".join(violations[:100])


def test_retired_stream_feature_term_is_absent_from_public_text() -> None:
    """The open-source product uses Live Context as its only public feature language.

    Verbatim agent transcripts under build-record/trace/ are historical records, not
    product copy — random ids and ordinary English words trip a substring scan,
    and redacting a record to satisfy a grep would falsify it. Product-language
    surfaces (docs, code, README, the build log itself) stay fully covered.
    """
    retired = "c" + "ue"
    pattern = re.compile(re.escape(retired), re.IGNORECASE)
    violations: list[str] = []
    for path in _public_text_files():
        relative = path.relative_to(ROOT).as_posix()
        if "/build-record/trace/" in f"/{relative}":
            continue
        if pattern.search(relative):
            violations.append(f"path:{relative}")
        text = path.read_text(encoding="utf-8", errors="ignore")
        for match in pattern.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            violations.append(f"text:{relative}:{line}")
    assert not violations, "retired stream feature term:\n" + "\n".join(violations[:100])


def test_private_brand_language_is_absent_from_compressed_presets() -> None:
    """Release fixtures are public source too; hiding residue under gzip is still residue."""
    pattern = _denylist_pattern()
    if pattern is None:
        pytest.skip(_DENYLIST_MISSING)
    violations: list[str] = []
    for path in _public_files("examples/data/preset/*.gz", "examples/opc/prebuilt/*.gz"):
        try:
            payload = gzip.decompress(path.read_bytes()).decode("utf-8", errors="ignore")
        except (OSError, EOFError):
            continue
        if pattern.search(payload):
            violations.append(path.relative_to(ROOT).as_posix())
    assert not violations, "private brand residue in compressed presets:\n" + "\n".join(
        violations
    )


def test_private_residue_is_absent_from_tar_members_and_embedded_git_objects() -> None:
    """A canonical tar contains compressed loose Git objects; scan their real payloads."""
    pattern = _denylist_pattern()
    if pattern is None:
        pytest.skip(_DENYLIST_MISSING)
    violations: list[str] = []
    for archive in _public_files("*.tar.gz"):
        with tarfile.open(archive, mode="r:gz") as tar:
            for member in tar.getmembers():
                if not member.isfile():
                    continue
                stream = tar.extractfile(member)
                if stream is None:
                    continue
                payload = stream.read()
                if re.search(r"(?:^|/)\.git/objects/[0-9a-f]{2}/[0-9a-f]{38}$", member.name):
                    try:
                        payload = zlib.decompress(payload)
                    except zlib.error:
                        pass
                text = payload.decode("utf-8", errors="ignore")
                if pattern.search(text):
                    violations.append(
                        f"{archive.relative_to(ROOT).as_posix()}::{member.name}"
                    )
    assert not violations, "private residue in tar payloads:\n" + "\n".join(violations)




#: The one content-specific list this repository keeps in tracked code, and the exception
#: proves the rule stated in `_denylist_pattern` above: a denylist is normally private
#: because committing it publishes the very terms it guards. These terms are different —
#: they ALREADY leaked into this tree (real people's names, nicknames and one address from
#: a private corpus, carried in through task specs), and they have been replaced by
#: synthetic equivalents everywhere. Publishing them once more as a five-line regression set
#: costs nothing they have not already cost, and it is the only thing that stops the same
#: scrub from having to be done twice. The synthetic replacements, for anyone adding a
#: fixture: Hao WEN, Lan LIU, Tian QIAO, Yong BAI, Kun YAO / 姚昆 / kun.yao@example.com,
#: 阿宝, momo, 周总, 文哥, 白哥, Jie WANG, Fan WANG, and Acme for the company name.
#:
#: Matched case-sensitively and as plain substrings: every entry is a name as it was
#: actually written, and case-insensitive matching would fire on random base64 inside the
#: verbatim agent transcripts under `build-record/trace/`.
SCRUBBED_IDENTIFIERS = (
    "Huazheng",
    "Ling LV",
    "Tianqiao",
    "Yingbo",
    "KunLun",
    "Kunlun",
    "yaokunlun",
    "姚昆仑",
    "花花",
    "koko",
    "Koko",
    "KOKO",
    "陈总",
    "华哥",
    "江哥",
    "Jack WANG",
    "Evermind",
    "EverMind",
    "evermind",
    "Frank WANG",
    "Hua ZHANG",
    "Junjie WU",
    "Jiang WANG",
    "Yafeng DENG",
    "Cody SONG",
    "Frank WANG",
    "Tanka",
    "TANKA",
    "tanka",
)


def test_scrubbed_private_identifiers_never_come_back() -> None:
    """Always on — unlike the operator-local denylist above, this list ships with the repo.

    It is the "never again" set of a one-time scrub: these strings reached the tree through
    earlier task specs, were replaced with synthetic equivalents, and must not reappear when
    someone writes the next people/alias fixture from memory of the old one.
    """
    this_file = Path(__file__).resolve()
    violations: list[str] = []
    for path in _public_text_files():
        if path.resolve() == this_file:  # the list itself is not a violation of the list
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for term in SCRUBBED_IDENTIFIERS:
            index = text.find(term)
            if index >= 0:
                line = text.count("\n", 0, index) + 1
                violations.append(f"{path.relative_to(ROOT).as_posix()}:{line}: {term}")
    assert not violations, (
        "scrubbed private identifiers are back — replace them with the synthetic "
        "equivalents listed beside SCRUBBED_IDENTIFIERS:\n" + "\n".join(violations[:100])
    )


def test_personal_imports_only_its_package_the_library_and_external_dependencies():
    import ast
    import sys
    from importlib.metadata import packages_distributions

    allowed = sys.stdlib_module_names | {"pkc_personal", "pneuma_knowledge_core", "pneuma_knowledge_service"}
    third_parties = set(packages_distributions())
    violations = []
    for path in _public_files("personal"):
        if path.suffix != ".py":
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                names = [node.module or ""]
            for name in names:
                top = name.split(".")[0]
                if top in allowed:
                    continue
                if top in third_parties and not top.startswith("pneuma_knowledge_"):
                    continue
                if (path.parent / f"{top}.py").is_file():
                    continue  # a sibling helper module (a test importing its fixtures)
                violations.append(f"{path.relative_to(ROOT)}:{node.lineno}: {name}")
    assert not violations, "personal edition dependency violations:\n" + "\n".join(violations)


def test_personal_assets_do_not_reach_into_other_applications():
    import tomllib

    manifest = ROOT / "personal" / "pyproject.toml"
    sources = tomllib.loads(manifest.read_text())["tool"]["uv"]["sources"]
    allowed_paths = {entry["path"] for entry in sources.values()}
    assert allowed_paths == {"../packages/pneuma-knowledge-core", "../packages/pneuma-knowledge-service"}
    violations = []
    for path in _public_files("personal"):
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue  # an icon or another binary asset names no path
        if path == manifest:
            # Exactly the source declarations, not an exception for the whole manifest.
            text = re.sub(r"(?ms)^\[tool\.uv\.sources\]\n.*?(?=^\[|\Z)", "", text)
        elif path.name == "uv.lock":
            # uv repeats the declared editable sources AND publishes PyPI URLs containing
            # '/packages/'. Validate those generated values; authored text gets no exemption.
            lock = tomllib.loads(text)
            for package in lock["package"]:
                source = package["source"]
                assert set(source) <= {"editable", "registry"}, source
                if "editable" in source:
                    assert source["editable"] in allowed_paths | {"."}, source
                if "registry" in source:
                    assert source["registry"] == "https://pypi.org/simple", source
                for artifact in [*package.get("wheels", []), *([package["sdist"]] if "sdist" in package else [])]:
                    assert artifact["url"].startswith("https://files.pythonhosted.org/packages/"), artifact
                    text = text.replace(artifact["url"], "")
            for declared in allowed_paths:
                text = text.replace(declared, "")
        # A path segment, not a substring: `@tauri-apps/api` is an npm scope and
        # `files.pythonhosted.org/packages/` a registry, neither a reach into this repository.
        reach = re.compile(r"(?<![\w@.-])(?:scaffold|apps|examples|packages)/")
        for line_number, line in enumerate(text.splitlines(), 1):
            if reach.search(line):
                violations.append(f"{path.relative_to(ROOT)}:{line_number}")
    assert not violations, "personal edition reads another application's paths:\n" + "\n".join(violations)


def test_the_library_and_other_applications_do_not_depend_on_personal():
    violations = []
    for path in _public_files("packages", "apps", "scaffold"):
        text = path.read_text(encoding="utf-8", errors="ignore")
        for number, line in enumerate(text.splitlines(), 1):
            if "pkc_personal" in line or "personal/" in line:
                violations.append(f"{path.relative_to(ROOT)}:{number}")
    assert not violations, "dependency direction must remain personal -> library:\n" + "\n".join(violations)
