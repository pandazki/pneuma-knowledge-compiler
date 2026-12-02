#!/usr/bin/env python3
"""Select repository suites by changed ownership and dependency closure.

Test-only edits run the changed files. Production edits run owning suites and
their consumers; leaf web catalogs use conservative import dependencies. Integration runs in
disposable middleware unless --quick is passed. --base includes changes
since its merge base with HEAD, plus staged, unstaged and untracked paths. With
no --base only working-tree changes are selected. Unknown ownership runs all
ordinary suites conservatively. Use --list to review without starting anything.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import os
import re
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SERVICE = 'packages/pneuma-knowledge-service/tests'
PACKAGES = 'packages/pneuma-knowledge-'
HYGIENE = 'tests/test_open_source_hygiene.py'


@dataclass(frozen=True)
class Suite:
    command: tuple[str, ...]
    cwd: str = '.'
    optional: bool = False


def pytest(*paths: str) -> tuple[str, ...]:
    return ('uv', 'run', '--all-packages', 'pytest', '-q', *paths)


SUITES = {
    'core': Suite(pytest(PACKAGES + 'core/tests')),
    'service': Suite(pytest(SERVICE, '--ignore=' + SERVICE + '/integration',
                            '--ignore=' + SERVICE + '/test_official_import_atomic_pg.py')),
    'strategies': Suite(pytest(PACKAGES + 'strategies/tests')),
    'eval': Suite(pytest(PACKAGES + 'eval/tests')),
    'root': Suite(pytest('tests', '--ignore=' + HYGIENE, '--ignore=tests/live', '--ignore=tests/test_scaffold_demo_docker.py')),
    'hygiene': Suite(pytest(HYGIENE)),
    'personal': Suite(('uv', 'run', '--project', 'personal', 'pytest', '--confcutdir=personal/tests', 'personal/tests', '--ignore=personal/tests/integration', '--ignore=personal/tests/test_install_sh.py', '-q')),
    'personal-install': Suite(('uv', 'run', '--project', 'personal', 'pytest', '--confcutdir=personal/tests', 'personal/tests/test_install_sh.py', '-q')),
    'personal-integration': Suite(('python3', 'scripts/test_middleware.py', 'uv', 'run', '--project', 'personal', 'pytest', '--confcutdir=personal/tests', 'personal/tests/integration', '-q'), optional=True),
    'fold': Suite(('node', '--test', 'personal/tests/foldBoard.test.mjs')),
    'web': Suite(('pnpm', 'test'), 'apps/web'),
    'desktop': Suite(('pnpm', 'test'), 'personal/desktop'),
    'cloud': Suite(('pnpm', 'test'), 'apps/collector-cloud'),
    'integration': Suite(('python3', 'scripts/test_middleware.py', *pytest(
        SERVICE + '/integration', SERVICE + '/test_official_import_atomic_pg.py')), optional=True),
    'web-build': Suite(('pnpm', 'run', 'build'), 'apps/web', True),
    'desktop-build': Suite(('pnpm', 'run', 'build'), 'personal/desktop', True),
    'desktop-rust': Suite(('cargo', 'test', '--locked'), 'personal/desktop/src-tauri'),
    'cloud-check': Suite(('pnpm', 'run', 'check'), 'apps/collector-cloud', True),
    'scaffold-docker': Suite(pytest('tests/test_scaffold_demo_docker.py'), optional=True),
    'live': Suite(('python3', 'scripts/test_middleware.py', *pytest('tests/live')), optional=True),
}
ORDINARY = {name for name, suite in SUITES.items() if not suite.optional}
# Direct consumers only. Transitive closure is computed below.
CONSUMERS = {
    'core': {'service', 'eval', 'strategies', 'root'},
    'service': {'personal', 'web', 'root', 'integration'},
    'strategies': {'core', 'service', 'root'},
    'personal': {'desktop', 'desktop-rust', 'root', 'personal-integration', 'fold'},
    'web': {'web-build'}, 'desktop': {'desktop-build'},
    'cloud': {'cloud-check'}, 'root': {'hygiene', 'scaffold-docker'},
}


def owners(path: str) -> set[str]:
    path = path.removeprefix('./')
    if (ROOT / path).is_dir():
        path = path.rstrip('/') + '/'
    file = Path(path)
    if file.parent.as_posix() in {'.', 'apps/web', 'personal', 'personal/desktop', 'apps/collector-cloud'}:
        if file.suffix == '.md' and file.stem.removesuffix('.zh-CN') in {'README', 'DESIGN', 'PRODUCT', 'CONTRIBUTING'}:
            return {'hygiene'}
    if path.startswith(SERVICE + '/integration/'):
        return {'integration'}
    if path.startswith('personal/src/pkc_personal/attention/web/'):
        return {'fold', 'personal'}
    if path.startswith('docs/reference/source-contracts/'):
        return {'core'}
    if path.startswith('docs/') and file.suffix == '.md':
        return {'hygiene'}
    if path.startswith('personal/tests/integration/'):
        return {'personal-integration'}
    if path.startswith('personal/collector/') or path == 'personal/skill/scripts/agent_sessions.py':
        return {'personal', 'cloud'}
    for package in ('core', 'service', 'strategies', 'eval'):
        if path.startswith(PACKAGES + package + '/'):
            return {package}
    if path.startswith('personal/desktop/'):
        if path.startswith('personal/desktop/src/panes/') or (
            path.startswith('personal/desktop/src/') and file.suffix in {'.css', '.woff2'}
        ):
            return {'desktop'}
        return {'desktop', 'desktop-rust'}
    for prefix, suite in (('apps/web/', 'web'), ('apps/collector-cloud/', 'cloud'),
                          ('personal/', 'personal')):
        if path.startswith(prefix):
            return {suite}
    if path.startswith('tests/live/'):
        return {'live'}
    if path == 'tests/test_scaffold_demo_docker.py':
        return {'scaffold-docker'}
    if path.startswith(('scaffold/', 'examples/', 'tests/')):
        return {'root'}
    if path.startswith('docs/') or path.endswith('.md') or path in {'LICENSE', '.gitignore'}:
        return {'root'}
    # Operations, build machinery, shared configuration and unknown new surfaces
    # can affect consumers across packages. Fail broad instead of silently omitting.
    return ORDINARY | {'integration'}



def test_owner(path: str) -> str | None:
    """Only runnable test files qualify; helpers/config and deletions stay broad."""
    if path == HYGIENE and (ROOT / path).is_file():
        return 'hygiene'
    if path == 'personal/tests/test_install_sh.py' and (ROOT / path).is_file():
        return 'personal-install'
    if path == 'personal/tests/foldBoard.test.mjs' and (ROOT / path).is_file():
        return 'fold'
    file = Path(path)
    if (path.startswith('personal/desktop/src-tauri/tests/')
            and file.parent.as_posix() == 'personal/desktop/src-tauri/tests'
            and file.suffix == '.rs' and (ROOT / file).is_file()):
        return 'desktop-rust'
    if not (ROOT / file).is_file():
        return None
    if file.name.startswith('test_') and file.suffix == '.py':
        if path.startswith(SERVICE + '/integration/') or path == SERVICE + '/test_official_import_atomic_pg.py':
            return 'integration'
        if path.startswith('tests/live/'):
            return 'live'
        if path == 'tests/test_scaffold_demo_docker.py':
            return 'scaffold-docker'
        if path.startswith('personal/tests/integration/'):
            return 'personal-integration'
        for prefix, name in [('tests/', 'root'), ('personal/tests/', 'personal')]:
            if path.startswith(prefix):
                return name
        for name in ('core', 'service', 'eval', 'strategies'):
            if path.startswith(PACKAGES + name + '/tests/'):
                return name
    for directory, name, suffix in [('apps/web', 'web', '.test.mjs'),
                                     ('apps/collector-cloud', 'cloud', '.test.mjs'),
                                     ('personal/desktop', 'desktop', '.test.ts')]:
        if path.startswith(directory + '/tests/') and path.endswith(suffix):
            return name
    return None


def catalog_tests(paths: set[str]) -> list[str] | None:
    """Narrow only existing leaf catalogs; all other production changes stay broad.

    Follow local imports conservatively, including type-only imports. Tests may
    transform imports away: retaining those edges overselects safely. Literal
    source directories cover readdir. Unresolved dynamic URL/path reads always
    select their test rather than pretending the literal graph is complete.
    """
    prefix = 'apps/web/src/i18n/'
    if not paths or any(not path.startswith(prefix) or not path.endswith('.ts')
                        or Path(path).name in {'define.ts', 'index.ts'}
                        or not (ROOT / path).is_file() for path in paths):
        return None
    src = ROOT / 'apps/web/src'
    files = list(src.rglob('*.ts')) + list(src.rglob('*.tsx'))
    dependencies: dict[Path, set[Path]] = {}
    for file in files:
        refs = re.findall(r"(?:from\s*|import\s*\()(['\"])([^'\"]+)\1", file.read_text())
        dependencies[file] = set()
        for _, ref in refs:
            if ref.startswith('@/'):
                target = src / ref[2:]
            elif ref.startswith('.'):
                target = file.parent / ref
            else:
                continue
            for candidate in (target, Path(str(target) + '.ts'), Path(str(target) + '.tsx'),
                              target / 'index.ts', target / 'index.tsx'):
                if candidate.is_file():
                    dependencies[file].add(candidate.resolve())
    affected = {(ROOT / path).resolve() for path in paths}
    while True:
        enlarged = affected | {file.resolve() for file, deps in dependencies.items() if deps & affected}
        if enlarged == affected:
            break
        affected = enlarged
    selected = []
    for test in sorted((ROOT / 'apps/web/tests').glob('*.test.mjs')):
        text = test.read_text()
        refs = re.findall(r"['\"`]((?:\.\./src/|@/)[^'\"`]+)['\"`]", text)
        targets = []
        for ref in refs:
            base = src / ref[2:] if ref.startswith('@/') else test.parent / ref
            targets.extend([base.resolve(), Path(str(base) + '.ts').resolve(),
                            Path(str(base) + '.tsx').resolve(), (base / 'index.ts').resolve()])
        dynamic = bool(re.search(r'(?:new URL|readFile|readdir)\(\s*`[^`]*\$\{', text)) or bool(re.search(r'new URL\(\s*[^\s\"\'`]|(?:readFile|readdir)\(\s*(?:path\.|join\()', text))
        hit = any(target == item or target in item.parents for target in targets for item in affected)
        if test.name == 'i18n.test.mjs' or dynamic or not refs or hit:
            selected.append(test.relative_to(ROOT / 'apps/web').as_posix())
    return selected


def checked_for_personal_references(path: str) -> bool:
    return path.startswith(('apps/', 'packages/', 'scaffold/')) and Path(path).suffix != '.md'


def selected_command(name: str, reasons: set[str]) -> tuple[str, ...]:
    suite = SUITES[name]
    if name == 'hygiene' and reasons and all(checked_for_personal_references(path) for path in reasons):
        return pytest(HYGIENE + '::test_the_library_and_other_applications_do_not_depend_on_personal')
    exact = sorted(reasons) if reasons and all(test_owner(path) == name for path in reasons) else None
    if name == 'web' and exact is None:
        catalog = catalog_tests(reasons)
        if catalog is not None:
            return ('node', '--test', *catalog)
    if exact is None:
        return suite.command
    if name == 'fold':
        return suite.command
    if name in {'web', 'cloud', 'desktop'}:
        paths = [Path(path).relative_to(suite.cwd).as_posix() for path in exact]
        strip = ('--experimental-strip-types',) if name == 'desktop' else ()
        return ('node', *strip, '--test', *paths)
    if name == 'desktop-rust':
        return ('cargo', 'test', '--locked', *[arg for path in exact for arg in ('--test', Path(path).stem)])
    if name in {'personal', 'personal-integration', 'personal-install'}:
        command = ('uv', 'run', '--project', 'personal', 'pytest', '--confcutdir=personal/tests', '-q', *exact)
        return ('python3', 'scripts/test_middleware.py', *command) if name == 'personal-integration' else command
    command = pytest(*exact)
    if name in {'integration', 'live'}:
        return ('python3', 'scripts/test_middleware.py', *command)
    return command



def test_dependants(paths: list[str]) -> set[str]:
    """Include tests that import or copy changed tests, through helper modules.

    Match module/filename tokens conservatively across all test trees. Unlike a
    Python-only import parser this also sees copyfile, importlib filename strings,
    and Node test imports. Comments and duplicate module names can overselect;
    exact execution must favor extra consumers over missing shared fixtures.
    """
    roots = [ROOT / 'tests', ROOT / 'personal/tests', ROOT / 'personal/desktop/tests',
             ROOT / 'personal/desktop/src-tauri/tests', ROOT / 'apps/web/tests',
             ROOT / 'apps/collector-cloud/tests']
    roots.extend((ROOT / 'packages').glob('*/tests'))
    files = {file for root in roots for file in root.rglob('*')
             if file.is_file() and file.suffix in {'.py', '.mjs', '.ts', '.rs'}}
    by_name: dict[str, set[str]] = {}
    for file in files:
        by_name.setdefault(file.stem, set()).add(file.relative_to(ROOT).as_posix())
    reverse: dict[str, set[str]] = {}
    for file in files:
        consumer = file.relative_to(ROOT).as_posix()
        tokens = set(re.findall(r'[A-Za-z_][A-Za-z_0-9]*(?:\.test)?', file.read_text()))
        for token in tokens & by_name.keys():
            for dependency in by_name[token]:
                if dependency != consumer:
                    reverse.setdefault(dependency, set()).add(consumer)
    affected = set(paths)
    pending = list(paths)
    while pending:
        for consumer in reverse.get(pending.pop(), set()) - affected:
            affected.add(consumer)
            pending.append(consumer)
    return {path for path in affected if test_owner(path)}



def installer_affected(path: str) -> bool:
    """The real-install scenario follows packaging inputs, not all personal code."""
    return path in {
        'personal/install.sh', 'personal/pyproject.toml', 'personal/uv.lock',
        'personal/tests/test_install_sh.py',
        'personal/src/pkc_personal/skill_install.py',
        PACKAGES + 'core/pyproject.toml', PACKAGES + 'service/pyproject.toml',
    } or path.startswith(('personal/skill/', 'personal/contracts/',
                          'personal/src/pkc_personal/assets/',
                          'personal/src/pkc_personal/console/dist/'))


def fixture_suites(directory: Path) -> set[str]:
    """Which pytest invocations load a conftest from this directory?"""
    suites = set()
    for name, suite in SUITES.items():
        if 'pytest' not in suite.command:
            continue
        args = suite.command[suite.command.index('pytest') + 1:]
        targets = [Path(arg) for arg in args if not arg.startswith('-')]
        for arg in args:
            option, _, value = arg.partition('=')
            if option == '--confcutdir' and not directory.is_relative_to(value):
                break
            if option == '--ignore' and directory.is_relative_to(value):
                break
        else:
            if any(directory.is_relative_to(target) or target.is_relative_to(directory)
                   for target in targets):
                suites.add(name)
    return suites


def select(paths: list[str]) -> dict[str, set[str]]:
    reasons: dict[str, set[str]] = {}
    paths = [Path(path).as_posix() for path in paths]
    direct_paths = [path for path in paths if test_owner(path)]
    expanded = set(paths) | test_dependants(direct_paths) if direct_paths else set(paths)
    for path in sorted(expanded):
        if checked_for_personal_references(path):
            reasons.setdefault('hygiene', set()).add(path)
        file = Path(path)
        if file.name == 'conftest.py' and (suites := fixture_suites(file.parent)):
            for suite in suites:
                reasons.setdefault(suite, set()).add(path)
            continue
        if installer_affected(path):
            reasons.setdefault('personal-install', set()).add(path)
        direct = test_owner(path)
        if direct:
            reasons.setdefault(direct, set()).add(path)
            continue
        pending = [(owner, path) for owner in owners(path)]
        seen: set[str] = set()
        while pending:
            suite, reason = pending.pop()
            reasons.setdefault(suite, set()).add(reason)
            if suite in seen:
                continue
            seen.add(suite)
            pending.extend((consumer, 'depends on ' + suite)
                           for consumer in CONSUMERS.get(suite, ()))
    return reasons


def changed_paths(root: Path, base: str | None = None) -> list[str]:
    def git(*args: str) -> bytes:
        return subprocess.check_output(('git', *args), cwd=root)
    # --no-renames deliberately returns both sides of renames/copies. Paths are
    # NUL-delimited so spaces, tabs and newlines remain valid filenames.
    result = git('diff', '--name-only', '--no-renames', '-z', '--cached', 'HEAD', '--')
    result += git('diff', '--name-only', '--no-renames', '-z', '--')
    if base:
        merge_base = git('merge-base', base, 'HEAD').decode().strip()
        result += git('diff', '--name-only', '--no-renames', '-z', merge_base, 'HEAD', '--')
    result += git('ls-files', '--others', '--exclude-standard', '-z')
    return sorted({os.fsdecode(path) for path in result.split(b'\0') if path})


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('paths', nargs='*', help='explicit repo-relative paths instead of git discovery')
    parser.add_argument('--base', help='include committed changes since merge-base(REF, HEAD)')
    parser.add_argument('--all', action='store_true', help='all ordinary suites plus disposable integration')
    parser.add_argument('--quick', action='store_true', help='defer disposable middleware integration')
    parser.add_argument('--list', action='store_true', help='print plan without running commands')
    parser.add_argument('--include', action='append', choices=[n for n, s in SUITES.items() if s.optional],
                        default=[], help='explicit optional suite; repeatable')
    args = parser.parse_args(argv)
    try:
        paths = args.paths or ([] if args.all else changed_paths(ROOT, args.base))
    except subprocess.CalledProcessError as exc:
        parser.error('cannot discover changes; supply valid --base, explicit paths, or --all: ' + str(exc))
    reasons = select(paths)
    if args.all:
        reasons = {name: {'--all'} for name in SUITES}
    for name in args.include:
        reasons.setdefault(name, set()).add('--include')
    enabled = ORDINARY | set(args.include) | ({'integration', 'personal-integration'} if not args.quick else set())
    commands = []
    for name, suite in SUITES.items():
        if name not in reasons:
            continue
        run = name in enabled
        print(f'{"RUN" if run else "DEFER"} {name}: {", ".join(sorted(reasons[name]))}')
        command = selected_command(name, reasons[name])
        print(f'  (cd {suite.cwd} && {shlex.join(command)})')
        if run:
            commands.append((name, Suite(command, suite.cwd, suite.optional)))
    if not reasons:
        print('No changed paths; no suites selected.')
    if args.list:
        return 0
    if any(name == 'live' for name, _ in commands) and not os.environ.get('PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT'):
        parser.error('--include live requires PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT')
    failed = []
    for name, suite in commands:
        env = os.environ.copy()
        # Ambient opt-ins must never turn the quick path into a paid or Docker run.
        env.pop('PNEUMA_DEMO_DOCKER_TEST', None)
        env.pop('PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT', None)
        if name == 'scaffold-docker':
            env['PNEUMA_DEMO_DOCKER_TEST'] = '1'
        if name == 'live':
            backend = os.environ.get('PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT')
            if not backend:
                parser.error('--include live requires PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT')
            env['PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT'] = backend
        if name not in {'integration', 'personal-integration', 'live', 'scaffold-docker'}:
            env['PNEUMA_KNOWLEDGE_ENV_FILE'] = ''
            env['PNEUMA_KNOWLEDGE_PG_DSN'] = 'postgresql://test:test@127.0.0.1:1/pkc_test'
            env['PNEUMA_KNOWLEDGE_QDRANT_URL'] = 'http://127.0.0.1:1'
            env['PNEUMA_KNOWLEDGE_MEILI_URL'] = 'http://127.0.0.1:1'
            env['PNEUMA_KNOWLEDGE_MEDIA_S3_ENDPOINT_URL'] = 'http://127.0.0.1:1'
        with tempfile.TemporaryDirectory(prefix='pkc-selected-tests-') as temp:
            env['PKC_HOME'] = temp
            env['PNEUMA_KNOWLEDGE_CANONICAL_ROOT'] = str(Path(temp) / 'canonical')
            result = subprocess.run(suite.command, cwd=ROOT / suite.cwd, env=env)
        if result.returncode:
            if not args.all:
                return result.returncode
            failed.append(name)
    if failed:
        print("Failed suites: " + ", ".join(failed), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
