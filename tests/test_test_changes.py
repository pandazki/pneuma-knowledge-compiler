"""Test ownership closure and Git discovery without running selected suites."""
import importlib.util
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('test_changes_command', ROOT / 'scripts/test_changes.py')
selector = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = selector
spec.loader.exec_module(selector)


def test_core_closure_reaches_consumers_but_eval_is_leaf():
    selected = selector.select(['packages/pneuma-knowledge-core/src/domain.py'])
    assert {'core', 'service', 'personal', 'desktop', 'desktop-rust', 'web', 'integration', 'eval'} <= selected.keys()
    assert selector.select(['packages/pneuma-knowledge-eval/src/score.py']).keys() == {'eval', 'hygiene'}


def test_frontend_checks_follow_the_changed_surface():
    assert selector.select(['apps/web/src/App.tsx']).keys() == {'web', 'web-build', 'hygiene'}
    assert selector.select(['apps/collector-cloud/src/index.ts']).keys() == {'cloud', 'cloud-check', 'hygiene'}
    for path in ['src/panes/Search.tsx', 'src/styles.css']:
        assert selector.select(['personal/desktop/' + path]).keys() == {'desktop', 'desktop-build'}
    for path in ['src/lib/commands.ts', 'src-tauri/tauri.conf.json']:
        assert selector.select(['personal/desktop/' + path]).keys() == {'desktop', 'desktop-build', 'desktop-rust'}


def test_prose_runs_hygiene_and_unknown_files_fail_broad():
    for path in ['docs/design/new.md', './README.zh-CN.md', 'CONTRIBUTING.md', 'personal/desktop/README.md']:
        assert selector.select([path]).keys() == {'hygiene'}
    assert selector.ORDINARY <= selector.select(['new-runtime/entry.py']).keys()


def test_default_integration_quick_and_all_are_reviewable(capsys):
    path = 'packages/pneuma-knowledge-service/src/adapters/new.py'
    selector.main(['--list', path])
    assert 'RUN integration:' in capsys.readouterr().out
    selector.main(['--list', '--quick', path])
    assert 'DEFER integration:' in capsys.readouterr().out
    selector.main(['--all', '--list'])
    output = capsys.readouterr().out
    assert 'RUN integration:' in output
    assert 'RUN desktop-rust:' in output
    assert 'RUN live:' not in output
    assert 'RUN scaffold-docker:' not in output


def test_git_combines_commits_staged_unstaged_untracked_renames_and_deletes(tmp_path):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=tmp_path)
    git('init', '-q')
    git('config', 'user.email', 'synthetic@example.invalid')
    git('config', 'user.name', 'Synthetic test')
    for name in ('old.py', 'deleted.py', 'unstaged.py', 'staged.py'):
        (tmp_path / name).write_text('initial\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    base = git('rev-parse', 'HEAD').decode().strip()
    (tmp_path / 'committed.py').write_text('committed\n')
    git('add', '.')
    git('commit', '-qm', 'change')
    git('mv', 'old.py', 'renamed file.py')
    (tmp_path / 'deleted.py').unlink()
    (tmp_path / 'unstaged.py').write_text('changed\n')
    (tmp_path / 'staged.py').write_text('staged\n')
    git('add', 'staged.py')
    # The index still contains a change even if the working copy matches HEAD again.
    (tmp_path / 'staged.py').write_bytes(subprocess.check_output(['git', 'show', 'HEAD:staged.py'], cwd=tmp_path))
    (tmp_path / 'untracked\tfile.py').write_text('new\n')
    assert set(selector.changed_paths(tmp_path, base)) == {
        'committed.py', 'old.py', 'renamed file.py', 'deleted.py',
        'unstaged.py', 'staged.py', 'untracked\tfile.py',
    }
    assert 'committed.py' not in selector.changed_paths(tmp_path)


def test_test_only_edits_run_exact_files_without_consumers():
    cases = {
        'apps/web/tests/i18n.test.mjs': 'web',
        'apps/collector-cloud/tests/collector.test.mjs': 'cloud',
        'personal/desktop/tests/menu.test.ts': 'desktop',
        'personal/tests/test_home.py': 'personal',
        'personal/tests/integration/test_owner_profile_pg.py': 'personal-integration',
        'packages/pneuma-knowledge-core/tests/test_draft_state.py': 'core',
        'packages/pneuma-knowledge-service/tests/test_agent_session_contract.py': 'service',
        'packages/pneuma-knowledge-service/tests/integration/test_pg.py': 'integration',
        'tests/test_test_changes.py': 'root',
        'tests/live/test_live_agent_compile.py': 'live',
    }
    for path, suite in cases.items():
        selected = selector.select([path])
        assert path in selected[suite]
        if path.startswith(('apps/', 'packages/')):
            check = selector.selected_command('hygiene', selected['hygiene'])
            assert check[-1].endswith('::test_the_library_and_other_applications_do_not_depend_on_personal')
        assert all(selector.test_owner(test) == name
                   for name, tests in selected.items() if name != 'hygiene' for test in tests)
        command = selector.selected_command(suite, {path})
        assert any(arg == path or arg == Path(path).relative_to(selector.SUITES[suite].cwd).as_posix()
                   for arg in command)
        if suite in {'integration', 'personal-integration'}:
            assert command[:2] == ('python3', 'scripts/test_middleware.py')
    assert '--confcutdir=personal/tests' in selector.selected_command('personal', {'personal/tests/test_home.py'})


def test_mixed_source_and_test_edits_restore_broad_suite_and_deleted_tests_fallback():
    paths = ['apps/web/tests/i18n.test.mjs', 'apps/web/src/App.tsx']
    plan = selector.select(paths)
    assert selector.selected_command('web', plan['web']) == ('pnpm', 'test')
    deleted = 'apps/web/tests/deleted.test.mjs'
    assert selector.test_owner(deleted) is None
    assert selector.selected_command('web', selector.select([deleted])['web']) == ('pnpm', 'test')


def test_shared_contracts_harness_and_assets_reach_consumers():
    assert {'core', 'service', 'personal', 'web'} <= selector.select(['docs/reference/source-contracts/new.schema.json']).keys()
    assert {'cloud', 'personal', 'desktop-rust'} <= selector.select(['personal/collector/collector.py']).keys()
    assert 'root' in selector.select(['scaffold/templates/app.py'])
    assert selector.ORDINARY <= selector.select(['scripts/build_collector_assets.py']).keys()
    assert '--all-packages' in selector.pytest('tests')


def test_conftest_changes_follow_pytest_collection_boundaries():
    cases = {
        'conftest.py': {'core', 'service', 'integration', 'strategies', 'eval', 'hygiene',
                        'root', 'live', 'scaffold-docker'},
        'personal/tests/conftest.py': {'personal', 'personal-install', 'personal-integration'},
        'personal/tests/integration/conftest.py': {'personal-integration'},
        selector.SERVICE + '/conftest.py': {'service', 'integration', 'hygiene'},
        selector.SERVICE + '/integration/conftest.py': {'integration', 'hygiene'},
        'tests/live/conftest.py': {'live'},
    }
    for path, suites in cases.items():
        assert selector.select([path]).keys() == suites


def test_catalog_import_graph_dynamic_reads_and_broad_fallback(tmp_path, monkeypatch):
    monkeypatch.setattr(selector, 'ROOT', tmp_path)
    source = tmp_path / 'apps/web/src'
    tests = tmp_path / 'apps/web/tests'
    (source / 'i18n').mkdir(parents=True)
    (source / 'lib').mkdir()
    tests.mkdir()
    (source / 'i18n/library.ts').write_text('export const library = {};')
    (source / 'i18n/index.ts').write_text('export { library } from "./library";')
    (source / 'lib/presentation.ts').write_text('import { library } from "@/i18n";')
    (source / 'lib/other.ts').write_text('export const other = {};')
    (tests / 'i18n.test.mjs').write_text('readdir(I18N_DIR);')
    (tests / 'affected.test.mjs').write_text('new URL("../src/lib/presentation.ts", import.meta.url);')
    (tests / 'unrelated.test.mjs').write_text('new URL("../src/lib/other.ts", import.meta.url);')
    (tests / 'dynamic.test.mjs').write_text('new URL(`../src/${name}.ts`, import.meta.url);')
    selected = selector.catalog_tests({'apps/web/src/i18n/library.ts'})
    assert set(selected) == {'tests/i18n.test.mjs', 'tests/affected.test.mjs', 'tests/dynamic.test.mjs'}
    assert selector.catalog_tests({'apps/web/src/i18n/index.ts'}) is None
    assert selector.catalog_tests({'apps/web/src/lib/other.ts'}) is None


def test_execution_pins_disconnected_storage_and_temporary_home(monkeypatch):
    from types import SimpleNamespace
    captured = []
    def run(command, *, cwd, env):
        captured.append((command, env.copy()))
        assert Path(env['PKC_HOME']).is_dir()
        assert env['PNEUMA_KNOWLEDGE_CANONICAL_ROOT'].startswith(env['PKC_HOME'] + '/')
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(selector.subprocess, 'run', run)
    monkeypatch.setenv('PNEUMA_DEMO_DOCKER_TEST', '1')
    monkeypatch.setenv('PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT', 'codex')
    assert selector.main(['apps/web/tests/i18n.test.mjs']) == 0
    command, env = next(item for item in captured if item[0][0] == 'node')
    assert command[:2] == ('node', '--test')
    assert 'tests/i18n.test.mjs' in command
    for setting in ['QDRANT_URL', 'MEILI_URL', 'MEDIA_S3_ENDPOINT_URL']:
        assert env['PNEUMA_KNOWLEDGE_' + setting] == 'http://127.0.0.1:1'
    assert env['PNEUMA_KNOWLEDGE_PG_DSN'].endswith('@127.0.0.1:1/pkc_test')
    assert env['PNEUMA_KNOWLEDGE_ENV_FILE'] == ''
    assert 'PNEUMA_DEMO_DOCKER_TEST' not in env
    assert 'PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT' not in env
    assert not Path(env['PKC_HOME']).exists()


def test_personal_integration_uses_disposable_wrapper_and_is_deferred_in_quick(capsys):
    path = 'personal/src/pkc_personal/library.py'
    assert 'personal-integration' in selector.select([path])
    assert '--ignore=personal/tests/integration' in selector.SUITES['personal'].command
    selector.main(['--list', path])
    assert 'RUN personal-integration:' in capsys.readouterr().out
    selector.main(['--list', '--quick', path])
    assert 'DEFER personal-integration:' in capsys.readouterr().out
    selector.main(['--list', '--all'])
    assert 'RUN personal-integration:' in capsys.readouterr().out


def test_shared_test_fixture_reverse_imports_and_filename_copies_are_transitive(tmp_path, monkeypatch):
    monkeypatch.setattr(selector, 'ROOT', tmp_path)
    files = {
        'personal/tests/test_fixture.py': 'def fixture(): pass\n',
        'personal/tests/_shared.py': 'from test_fixture import fixture\n',
        'personal/tests/test_consumer.py': 'from _shared import fixture\n',
        'packages/pneuma-knowledge-service/tests/test_copy.py': 'copyfile("test_fixture.py", destination)\n',
        'packages/pneuma-knowledge-service/tests/integration/test_transitive.py': 'from test_copy import fixture\n',
        'personal/tests/test_unrelated.py': 'def test_other(): pass\n',
    }
    for path, text in files.items():
        target = tmp_path / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
    changed = 'personal/tests/test_fixture.py'
    selected = selector.select([changed])
    assert selected == {
        'personal': {changed, 'personal/tests/test_consumer.py'},
        'service': {'packages/pneuma-knowledge-service/tests/test_copy.py'},
        'integration': {'packages/pneuma-knowledge-service/tests/integration/test_transitive.py'},
        'hygiene': {'packages/pneuma-knowledge-service/tests/test_copy.py',
                    'packages/pneuma-knowledge-service/tests/integration/test_transitive.py'},
    }
    command = selector.selected_command('integration', selected['integration'])
    assert command[:2] == ('python3', 'scripts/test_middleware.py')
    assert command[-1].endswith('test_transitive.py')


def test_actual_shared_fixtures_include_known_consumers():
    selected = selector.select(['personal/tests/test_agent_sessions.py'])
    assert {'personal/tests/test_sync.py', 'personal/tests/test_collector.py',
            'personal/tests/test_collector_security.py'} <= selected['personal']
    selected = selector.select(['packages/pneuma-knowledge-core/tests/test_fast_recall.py'])
    assert 'packages/pneuma-knowledge-core/tests/test_deep_recall.py' in selected['core']
    selected = selector.select(['packages/pneuma-knowledge-service/tests/test_draft_cli.py'])
    assert 'packages/pneuma-knowledge-service/tests/test_agent_session_contract.py' in selected['service']
    assert 'packages/pneuma-knowledge-service/tests/integration/test_draft_ownership_pg.py' in selected['integration']


def test_explicit_suite_directories_respect_boundaries(capsys):
    selector.main(['--list', '--include', 'live', 'tests/live'])
    output = capsys.readouterr().out
    assert 'RUN live:' in output
    assert 'RUN root:' not in output
    assert selector.select([selector.SERVICE + '/integration']).keys() == {'integration', 'hygiene'}
    assert selector.select(['apps/web']).keys() == {'web', 'web-build', 'hygiene'}
    assert selector.select(['personal/tests/integration']).keys() == {'personal-integration'}


def test_real_personal_installer_is_a_separate_packaging_suite():
    assert '--ignore=personal/tests/test_install_sh.py' in selector.SUITES['personal'].command
    assert 'personal-install' not in selector.select(['personal/src/pkc_personal/sync.py'])
    assert 'personal-install' not in selector.select(['packages/pneuma-knowledge-core/src/domain.py'])
    for path in ['personal/install.sh', 'personal/pyproject.toml', 'personal/uv.lock',
                 'personal/skill/SKILL.md', 'personal/contracts/contract.md',
                 'personal/src/pkc_personal/skill_install.py',
                 'packages/pneuma-knowledge-service/pyproject.toml']:
        assert 'personal-install' in selector.select([path])
    path = 'personal/tests/test_install_sh.py'
    selected = selector.select([path])
    assert path in selected['personal-install']
    assert selector.selected_command('personal-install', selected['personal-install'])[-1] == path
    assert 'personal-install' in selector.ORDINARY
