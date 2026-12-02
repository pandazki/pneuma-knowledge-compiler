# Pneuma Knowledge Compiler

[English](README.md) | **简体中文**

Pneuma Knowledge Compiler（PKC）是一个面向开发者的知识库工具。它把会议、文档、对话和编程代理会话编译成可追溯的正本。打开一条断言，可以沿引用读到原文，也可以从版次记录看它何时发生了变化。

**当前运行 PKC 需要 Docker。** 个人版提供命令行、浏览器控制台和可选的桌面托盘。PostgreSQL、Meilisearch、Qdrant 和 RustFS 以独立服务运行。未来希望交付可单独安装的本地应用，届时采用什么存储、怎样打包，仍待选型。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/library-zh-dark.png">
  <img alt="正本阅读页，每条断言可通过编号引用回到来源原文" src="docs/assets/library-zh-light.png">
</picture>

*图中为合成数据。[截图来源和复现方式](docs/assets/README.zh-CN.md)。*

## 先读一座现成的库

准备好 Python 3.12+、uv 并启动 Docker，在仓库根目录运行：

```sh
python3 scaffold/init.py --demo
```

生成器会创建临时项目、启动容器、恢复随仓库提供的合成知识库，并打印控制台地址。打开「正本」，任选一篇文档，点引用回到原文，再到「变更版次」查看一次修改。浏览演示库无需模型密钥。用完后，在生成器打印的项目目录执行 `docker compose --profile console down` 即可停服。[演示库和构建记录](examples/opc/README.zh-CN.md)。

## 选择使用方式

| 想做什么 | 从哪里开始 |
| --- | --- |
| 为多个项目维护自己的知识库 | 按[个人版安装说明](personal/README.zh-CN.md)完成设置，再用 `pkchome up` 和 `pkchome console` 打开。可以选择要同步的本机 Codex 或 Claude Code 项目。托盘提供搜索和服务状态，Fold 用于回顾库中的长期主题。 |
| 为某个领域单独建库 | 运行 `python3 scaffold/init.py`。生成的项目自带引擎配置、编译契约和启动命令。可以按[项目生成指南](scaffold/README.zh-CN.md)操作，也可以把[引导流程](scaffold/AGENT-GUIDE.md)交给编程代理。 |
| 收集另一台机器上的会话 | 使用可选的[远端采集器](apps/collector-cloud/README.zh-CN.md)配对设备。库主的电脑离线时，远端仍可采集；知识编译在本机完成。 |
| 开发框架或接入自己的应用 | 从[本地开发环境](docs/reference/deployment.zh-CN.md)、[服务 API](docs/reference/http-api.zh-CN.md) 和[贡献指南](CONTRIBUTING.zh-CN.md)开始。 |

## 一份来源怎样变成可追溯的回答

1. **保存原文。** 导入时为原文块分配稳定地址。即使某份来源没有进入编译，仍可读取原文和全文搜索。是否建立语义索引、是否编译，由接收方案决定。[输入契约](docs/reference/source-contracts.zh-CN.md)。
2. **按契约编译。** 编译契约约定这个领域的页面该记录什么。模型或编程代理提出修改，写入时检查引用，再提交到库主的 Git 正本。读者可以打开证据，自行判断断言是否准确。[契约编写指南](docs/guides/compile-contract.zh-CN.md) · [写入闸门实现](packages/pneuma-knowledge-core/src/pneuma_knowledge_core/compile/gate.py)。
3. **阅读、提问和复核。** 可以搜索原文、检索语义片段，或基于已编译的断言提问。在引擎控制台可以查看当前配置，修改先进入草稿，审阅后再应用。用到模型的操作另需相应凭据。[检索策略](docs/guides/recall-strategies.zh-CN.md) · [引擎控制台](docs/design/engine-console.zh-CN.md)。

来源原文和 Git 正本独立保存。搜索索引等派生视图可以根据留存的输入重建。[架构说明](docs/architecture.zh-CN.md)。

## 开发时怎样跑测试

在仓库根目录，先看本次改动会选中哪些测试，再执行：

```sh
python3 scripts/test_changes.py --list
python3 scripts/test_changes.py
```

用 `--base origin/main` 纳入分支上已经提交的改动，用 `--all` 跑常规全量。集成测试会启动用完即删的 Docker 服务。脚手架端到端测试和消耗订阅额度的真实代理测试均需显式选择。[环境与测试命令](CONTRIBUTING.zh-CN.md) · [选测脚本](scripts/test_changes.py)。

## 致谢与许可证

控制台使用 LXGW WenKai Screen（OFL 1.1），排版参考了 [kami](https://github.com/tw93/kami)。语义切分的边界识别思路来自 [nemori](https://github.com/nemori-ai/nemori)。项目采用 [MIT 许可证](LICENSE)。
