# 贡献指南

[English](CONTRIBUTING.md) | **简体中文**

环境搭建与架构见 [部署指南](docs/reference/deployment.zh-CN.md) 和 [docs/architecture.zh-CN.md](docs/architecture.zh-CN.md)；本页只写发 PR 前需要知道的事。

## 按改动选择检查

在仓库根目录运行选测脚本。各 JavaScript 应用使用各自 `package.json` 指定的包管理器版本，先在对应目录执行 `pnpm install --frozen-lockfile`。原生托盘测试还需要[桌面开发指南](personal/desktop/README.zh-CN.md)中的 Rust 和 Tauri 环境。

```sh
python3 scripts/test_changes.py --list                             # 预览工作树的测试计划
python3 scripts/test_changes.py --base origin/main                 # 分支提交以及工作树改动
python3 scripts/test_changes.py apps/web/tests/i18n.test.mjs        # 指定路径
python3 scripts/test_changes.py --all                              # 常规全量
```

计划会输出选中的测试类别及命令，覆盖工作区包、仓库与脚手架、个人版、浏览器、Fold、托盘和采集器。修改 `docs/` 下的说明文档会运行仓库卫生检查，修改 `conftest.py` 会选中加载该文件的 pytest 套件。共享文件或尚未识别的路径会扩大覆盖范围。迭代中可用 `--quick` 暂缓中间件测试。构建和类型检查的独立选项见 `--help`。

集成测试会创建临时 Compose 项目，绑定空闲回环端口，结束后删除该项目的容器和卷。请使用支持 `!override` 标签的 Docker Compose。仓库卫生测试还可以使用操作员本地的 `local/hygiene-denylist.txt`。以下两项单独选择：

```sh
python3 scripts/test_changes.py --include scaffold-docker tests/test_scaffold_demo_docker.py
PNEUMA_KNOWLEDGE_TEST_LIVE_AGENT=codex python3 scripts/test_changes.py --include live tests/live
```

第一项构建并恢复生成的项目。第二项调用已登录的编程代理，会消耗订阅额度。命令与依赖关系以[选测脚本](scripts/test_changes.py)中的定义为准。

测试、文档和程序不一致时，先从正常入口复现。只重复源码写法或已有行为覆盖的测试可以删除，文档里的精确参数应指向实现。保护用户可见契约和数据不变量的行为测试应当保留。

## 改动必须保住的东西

新增或改动编译行为需要测试守住四条承重性质：正本/派生边界、`user_id` 隔离、来源引用、合成诚实。[架构 §9](docs/architecture.zh-CN.md#9-不变量) 的七条不变量优先于任何局部取舍。

claim 写入是有界的：`create_document` / `append_block` 添加主张，`edit_claim` 修正一条主张，`supersede_claim` 记录状态变化。`rewrite_overview` 替换有界的总览头部，保留账本；引用与字符预算由机械检查约束。元数据编辑以及机械的归档、分卷操作各有自己的窄检查。每条新增写入路径都必须同时带上约束它的闸门检查，提示词措辞不能替代这些检查。

## 扩展框架

两个扩展缝，扩展的不是同一件东西。**schema pack** 是追加式的契约片段，扩展的是判断力；**索引组件**（core `components/`）扩展的是结构：叠在某个契约 family 之上的业务结构，接入框架自己的那些缝（闸门检查、outline 里的附加一行、字段校验、给编译与深召回的工具、快召回的路由查询路、编译任务里每个来源下的一行前缀，`on_source_indexed` / `rebuild` 投影通道和它的逐作业 `prepare`，使用侧的 `on_recall`，以及 `evolve_evidence`）。每个面都有空操作缺省，组件只实现自己需要的那几个；自己不存投影的组件——`attention` 就是随包带的那一个——一条投影通道都不实现。新写一个组件，四件事必须成立，且每件都可测：

- **只能是派生**——它落盘的一切都能被 `scripts/ops/rebuild_derived.py` 完整重推；
- **正本面只读**——注册时交给它的正本面是 `CanonicalReadOnly`；它索引到的东西只能搭一次普通编译进入文库（I7）；
- **fail-soft**——组件抛错最多让投影变陈旧，绝不让作业失败；
- **缝上有测试**——它提供的每一面都要有，外加一条：不注册时每个缝的渲染逐字节不变。

设计权威（包括写第三个组件的清单）在 [docs/design/index-components.zh-CN.md](docs/design/index-components.zh-CN.md)。

## 数据规则

所有示例与测试数据必须是合成的——不含凭证、真实个人材料或私有品牌内容。内置的人设与旅程都标注为合成，绝不作为真实客户证据呈现。第三方数据集永不入库；它们放在 git 忽略的 `local/` 下，按需重取。

## 语言

文档双语：英文为主（`X.md`）、中文镜像（`X.zh-CN.md`）——改动成对提交。代码与注释只用英文。scaffold 的用户可见文案刻意用中文，请保持。
