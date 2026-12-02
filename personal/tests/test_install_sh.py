"""Real clean install and reinstall, plus isolated shell control-flow cases.

Shell-only cases reuse the real installed pkchome and bypass uv resolution.
Every run uses a temporary HOME and a fake Docker probe.
"""

import json
import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
INSTALLER = ROOT / "personal" / "install.sh"
LAUNCHER_TEXT = '#!/bin/sh\nexec pkchome exec -- pkc "$@"\n'
NEXT_BLOCK = (
    "== next (for the agent) ==\n"
    "skill installed: ~/.codex/skills/pkc-steward/SKILL.md\n"
    "run: pkchome status\n"
    'then: pkchome setup --answers <file>   # see the skill\'s "Cold start" section\n'
)

pytestmark = [
    pytest.mark.slow,
    pytest.mark.skipif(shutil.which("uv") is None, reason="uv is not on PATH"),
]


def _machine(tmp_path, installed_pkchome=None):
    """A temporary HOME with a Codex harness present and a fake `docker` on PATH."""
    owner = tmp_path / "owner"
    (owner / ".codex").mkdir(parents=True)
    # The console step must not depend on the network (or on whether this checkout happens
    # to carry a built dist): PKC_CONSOLE_DIST is the developer path, and it answers offline.
    console = tmp_path / "console-dist"
    console.mkdir()
    (console / "index.html").write_text("<!doctype html>\n")
    tools = owner / "fake-bin"
    tools.mkdir()
    real_home = Path(os.path.expanduser("~"))

    def docker(exit_code: int) -> None:
        fake = tools / "docker"
        fake.write_text(f"#!/bin/sh\nexit {exit_code}\n")
        fake.chmod(0o755)

    docker(0)
    if installed_pkchome is not None:
        # Only package resolution is bypassed; pkchome still renders the real skill.
        (tools / "pkchome").symlink_to(installed_pkchome)
        uv = tools / "uv"
        uv.write_text("#!/bin/sh\nexit 0\n")
        uv.chmod(0o755)

    def run(*arguments: str, expected: int = 0) -> subprocess.CompletedProcess:
        environment = {
            "HOME": str(owner),
            "PATH": os.pathsep.join([str(tools), str(Path(shutil.which("uv")).parent), "/usr/bin", "/bin"]),
            "PKC_SOURCE": str(ROOT / "personal"),
            "PKC_CONSOLE_DIST": str(console),
            # The real cache keeps a warm install warm; nothing else escapes the temporary HOME.
            "UV_CACHE_DIR": os.environ.get("UV_CACHE_DIR", str(real_home / ".cache" / "uv")),
        }
        completed = subprocess.run(["sh", str(INSTALLER), *arguments], env=environment,
                                   capture_output=True, text=True, timeout=900)
        assert completed.returncode == expected, completed.stdout + completed.stderr
        return completed

    run.launcher_directory = tools if installed_pkchome is not None else owner / ".local" / "bin"
    run.home = owner
    run.docker = docker
    return run


@pytest.fixture(scope="module")
def installed_machine(tmp_path_factory):
    machine = _machine(tmp_path_factory.mktemp("installed-machine"))
    machine.first = machine()
    return machine


@pytest.fixture
def machine(tmp_path, installed_machine):
    return _machine(tmp_path, installed_machine.home / ".local" / "bin" / "pkchome")


def _steps(stdout: str) -> list[str]:
    return [line for line in stdout.splitlines() if line and not line.startswith("== next")
            and not line.startswith(("skill installed:", "run:", "then:"))]


def _written(home: Path) -> dict:
    """What the installer itself writes — not uv's own console script, which uv rewrites."""
    skill = home / ".codex" / "skills" / "pkc-steward"
    written = {path: path.read_bytes() for path in skill.rglob("*")
               if path.is_file() and path.name != "skill-version.json"}
    # The stamp records when it was rendered; the hash is what says it is the same package.
    version = json.loads((skill / "skill-version.json").read_text(encoding="utf-8"))
    written["skill"] = {key: value for key, value in version.items() if key != "rendered_at"}
    written[home / ".local" / "bin" / "pkc"] = (home / ".local" / "bin" / "pkc").read_bytes()
    written["bin"] = sorted(path.name for path in (home / ".local" / "bin").iterdir())
    return written


def test_real_clean_install_and_reinstall_preserve_the_agent_ready_edition(installed_machine):
    machine = installed_machine
    home = machine.home
    first = machine.first

    # uv put pkchome in the temporary HOME, and the launcher sits beside it.
    launcher = home / ".local" / "bin" / "pkc"
    assert (home / ".local" / "bin" / "pkchome").is_file()
    assert launcher.read_text() == LAUNCHER_TEXT
    assert stat.S_IMODE(launcher.stat().st_mode) == 0o755

    # The skill lands in the harness that exists, and no harness is invented.
    assert (home / ".codex" / "skills" / "pkc-steward" / "SKILL.md").is_file()
    assert not (home / ".claude").exists()

    # Every step accounts for itself, and the agent's block is the last thing on stdout.
    assert all(line.startswith(("ok:", "skip:")) for line in _steps(first.stdout)), first.stdout
    assert first.stdout.endswith(NEXT_BLOCK)
    assert "skip: no ~/.claude" in first.stdout
    assert "ok: console local build" in first.stdout

    before = _written(home)

    second = machine()
    assert _written(home) == before
    assert (home / ".local" / "bin" / "pkchome").is_file()
    assert all(line.startswith(("ok:", "skip:")) for line in _steps(second.stdout)), second.stdout
    assert "skip: pkc launcher already at ~/.local/bin/pkc" in second.stdout
    assert second.stdout.endswith(NEXT_BLOCK)


def test_quiet_leaves_only_the_agent_next_steps(machine):
    # --quiet leaves the agent's block and nothing else.
    assert machine("--quiet").stdout == NEXT_BLOCK


def test_an_unreachable_docker_stops_with_exit_3_after_the_skill_is_installed(machine):
    skill = machine.home / ".codex" / "skills" / "pkc-steward"

    machine.docker(1)
    failed = machine(expected=3)

    # The skill step ran before the probe, and what it wrote stays written.
    assert (skill / "SKILL.md").is_file()
    assert "docker" in failed.stderr and "OrbStack" in failed.stderr
    assert "== next" not in failed.stdout


def test_a_pkc_that_is_not_ours_is_refused_rather_than_replaced(machine):
    launcher = machine.launcher_directory / "pkc"
    launcher.write_text("#!/bin/sh\necho somebody else's command\n")

    refused = machine(expected=1)

    assert launcher.read_text() == "#!/bin/sh\necho somebody else's command\n"
    assert "refused" in refused.stderr
