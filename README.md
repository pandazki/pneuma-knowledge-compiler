# Pneuma Knowledge Compiler

**English** | [简体中文](README.zh-CN.md)

Pneuma Knowledge Compiler (PKC) is a developer tool for turning meetings, documents, conversations and coding-agent sessions into a versioned knowledge base. Open a compiled claim, follow its citation to the original passage, and use the history to see when the claim changed.

**Running PKC today requires Docker.** The personal edition provides a CLI, a browser console and an optional desktop tray. PostgreSQL, Meilisearch, Qdrant and RustFS run as separate services. A standalone local application is a future goal. Its storage and packaging choices are open.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/library-en-dark.png">
  <img alt="A compiled page in the canonical reader, with numbered citations back to the source" src="docs/assets/library-en-light.png">
</picture>

*Canonical reader with synthetic data. [Screenshot sources and reproduction](docs/assets/README.md).*

## Try a library before building one

With Python 3.12+, uv and Docker running, execute this from a checkout:

```sh
python3 scaffold/init.py --demo
```

The generator creates a temporary project, starts its containers, restores the bundled synthetic library and prints the console URL. Open **Canonical**, choose a page and follow a citation. Then open **Edition history** to inspect a change. Browsing this example requires no model key. The generated project can be stopped with `docker compose --profile console down` in the directory printed during setup. [Demo source and build record](examples/opc/README.md).

## Choose how to use PKC

| Goal | Starting point |
| --- | --- |
| Maintain personal libraries across projects | Follow the [personal edition installation](personal/README.md). After setup, use `pkchome up` and `pkchome console`. Choose which local Codex or Claude Code sessions to sync. The tray exposes search and service status. Fold provides a retrospective over the library. |
| Build a knowledge base for one domain | Run `python3 scaffold/init.py`. The generated project contains its own engine configuration, compile contract and startup commands. Follow the [project guide](scaffold/README.md) or give a coding agent the [guided setup](scaffold/AGENT-GUIDE.md). |
| Collect sessions from another machine | The optional [collector](apps/collector-cloud/README.md) pairs a remote machine with a personal library. Collection can proceed while the owner's machine is offline. Knowledge processing happens locally. |
| Develop the framework or an integration | Start with the [local development setup](docs/reference/deployment.md), [service API](docs/reference/http-api.md) and [contribution guide](CONTRIBUTING.md). |

## From a source to an answer

1. **Import the source.** PKC stores the original blocks with stable addresses. Exact passages and full-text search remain available even when a source is never compiled. The intake plan controls semantic indexing and compilation. [Input contracts](docs/reference/source-contracts.md).
2. **Compile under a contract.** The contract describes what belongs in this domain's pages. A model or supported coding agent proposes edits. The write gate checks references before committing to the owner's Git library. You can inspect the cited passage to judge the interpretation. [Contract guide](docs/guides/compile-contract.md) · [write gate](packages/pneuma-knowledge-core/src/pneuma_knowledge_core/compile/gate.py).
3. **Read, ask and review changes.** Search source text, retrieve semantic passages or ask against the compiled claims. The engine console exposes the settings in effect and lets the owner review a draft before applying it. Model-backed operations have separate credential requirements. [Retrieval](docs/guides/recall-strategies.md) · [engine console](docs/design/engine-console.md).

Original sources and the canonical library persist independently of search indexes. Rebuilds reconstruct derived views from their recorded inputs. [Architecture](docs/architecture.md).

## Development checks

From the repository root, preview the tests relevant to your work and then run them:

```sh
python3 scripts/test_changes.py --list
python3 scripts/test_changes.py
```

Use `--base origin/main` to include committed branch changes and `--all` for the regular full suite. Integration checks start disposable Docker services. The scaffold end-to-end test and the real subscription-backed agent test are explicit options. [Setup and test commands](CONTRIBUTING.md) · [test selector](scripts/test_changes.py).

## Credits and license

The console uses LXGW WenKai Screen (OFL 1.1). Its typography draws on [kami](https://github.com/tw93/kami). Semantic chunking draws on the boundary-detection approach in [nemori](https://github.com/nemori-ai/nemori). PKC is distributed under the [MIT license](LICENSE).
