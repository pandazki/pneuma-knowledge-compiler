# Contributing

**English** | [简体中文](CONTRIBUTING.zh-CN.md)

Setup and architecture live in the [deployment guide](docs/reference/deployment.md) and [docs/architecture.md](docs/architecture.md); this page is only what you need before opening a PR.

## Select checks for a change

Run the selector from the repository root. Use the package manager pinned in each JavaScript application's `package.json` and install its dependencies with `pnpm install --frozen-lockfile`. Native tray checks also require the Rust and Tauri prerequisites in the [desktop guide](personal/desktop/README.md).

```sh
python3 scripts/test_changes.py --list                             # preview local changes
python3 scripts/test_changes.py --base origin/main                 # branch and working tree
python3 scripts/test_changes.py apps/web/tests/i18n.test.mjs        # an explicit path
python3 scripts/test_changes.py --all                              # regular full suite
```

The plan names the selected suites and prints their commands. It covers workspace packages, repository and scaffold checks, the personal edition, browser, Fold, tray and collector. For prose under `docs/`, the selector runs repository hygiene checks. For a `conftest.py` change, it selects the pytest suites that load that fixture. Shared or unrecognised inputs use broader coverage. `--quick` defers middleware tests during iteration. Build and type checks are listed separately in `--help`.

The integration runner creates a new Compose project, binds unused loopback ports and removes its containers and volumes afterwards. Use a Docker Compose version that supports the `!override` tag. The root hygiene suite can also use an operator's local `local/hygiene-denylist.txt`. Two checks require an explicit choice:

```sh
python3 scripts/test_changes.py --include scaffold-docker tests/test_scaffold_demo_docker.py
PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT=codex python3 scripts/test_changes.py --include live tests/live
```

The first builds and restores a generated project. The second uses a logged-in agent subscription and consumes quota. See the executable [suite definitions](scripts/test_changes.py) for the current commands and dependencies.

When tests or docs disagree with the program, reproduce the behaviour through its normal entry point. Remove tests that only repeat a source spelling or an already-tested outcome. Link documentation to the implementation for exact values. Keep a behavioural test when it protects a user-visible contract or a data invariant.

## What a change must preserve

New or changed compile behavior needs tests that hold the four load-bearing properties: the canonical/derived boundary, `user_id` isolation, provenance citations, and synthetic honesty. The seven invariants in [architecture §9](docs/architecture.md#9-invariants) take precedence over any local trade-off.

Claim writes are bounded: `create_document` / `append_block` add claims, `edit_claim` corrects one, and `supersede_claim` records a changed state. `rewrite_overview` replaces the bounded head while preserving the ledger; its references and character budget are checked mechanically. Metadata edits and mechanical archive/volume operations have their own narrow checks. Every new write path must land with the gate checks that bound it; prompt wording is not a substitute.

## Extending the framework

Two seams, and they extend different things. A **schema pack** is an additive contract fragment — it extends the judgement. An **index component** (core `components/`) extends the structure: business-specific structure over one contract family, contributed at the framework's own seams (gate checks, an outline line, field validation, compile and deep-recall tools, routed fast-recall paths, a source preamble line, the `on_source_indexed` / `rebuild` projection channel with its per-job `prepare`, the use-side `on_recall`, and `evolve_evidence`). Every face has a no-op default, so a component implements only the ones it needs, and one that keeps no projection of its own — `attention` is the shipped example — implements no channel at all. A new component must satisfy four things, each testable:

- **derived only** — whatever it persists is re-derived in full by `scripts/ops/rebuild_derived.py`, from the substrate it declares: L0, canonical, and for a use-side projection the kept consultation records;
- **read-only canonical** — the canonical face handed to it at registration is `CanonicalReadOnly`; what it indexes reaches the library only by riding an ordinary compile (I7);
- **fail-soft** — a component that raises costs a stale projection, never a failed job;
- **tests for the seam** — every face it contributes, plus the one that proves an unregistered component changes no seam byte.

The design authority, with the checklist for writing a third, is [docs/design/index-components.md](docs/design/index-components.md).

## Data rules

All example and test data must be synthetic — no credentials, no real personal material, no private brand content. Bundled personas and journeys are labeled synthetic and never presented as real customer evidence. Third-party datasets are never vendored; they live under git-ignored `local/` and are re-fetched.

## Language

Documentation is bilingual: English is primary (`X.md`) with a Chinese mirror (`X.zh-CN.md`) — edits move in pairs. Code and comments are English only. The scaffold's user-facing text is deliberately Chinese; leave it that way.
