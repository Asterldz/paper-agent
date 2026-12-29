# Paper Agent

[![Checks](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml/badge.svg)](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml)

**简体中文** · [English](README.en.md) · [Non-Commercial License](LICENSE)

面向学术论文深度阅读、联网文献研究与受控 Skill 自进化的本地优先 AI Agent 系统：边读边译、跨文献核证、自动构建可追溯 Wiki 知识库，并通过宿主强约束门控实现安全可控的阅读策略演进。

基于 **TypeScript、React、LangGraph、LangChain、Zod、PDF.js、IndexedDB 与 Electron**，支持独立桌面窗口与浏览器本地运行（模型服务由使用者自行配置）。

---

## 系统架构

### 1. LangGraph 文献阅读与联网研究闭环

划选翻译走独立的低延迟流式快速通道；复杂问答、参考文献查证与联网文献研究进入有界工具调用工作流：

```mermaid
flowchart LR
    Q[用户提问 / 对话式研究] --> P["LangGraph Plan<br/>(预算/轮数/超时控制)"]
    P --> T["11 类 Zod 强校验工具<br/>(本地 BM25+RRF / 外部学术源 / Wiki)"]
    T --> |"按需继续检索/精读"| P
    P --> A["流式证据作答"]
    A --> V["Citation Validation<br/>(身份/页码/段落锚点核验)"]
    V --> R["带原文定位回答 + 执行轨迹"]
```

### 2. 双 Skill 受控自进化闭环（防越权 / 防策略漂移）

```mermaid
flowchart LR
    F[用户显式反馈] --> C["反馈四分类路由<br/>(长期偏好 / 策略 / 工程故障 / 单次指令)"]
    C --> |"工程故障 / 单次 / 越权注入"| X["拦截并保持当前版本"]
    C --> |"明确偏好(本地) / 策略(单次模型)"| G["Host Guard<br/>(5 槽位枚举白名单 · 单槽位变更)"]
    G --> L["parentRevision 乐观锁审核<br/>+ 版本隔离缓存 + 一键回滚"]
```

---

## 核心技术特性

| 模块 | 实现机制与工程边界 |
| --- | --- |
| **可控工具循环（11 类工具）** | LangGraph `StateGraph` + LangChain `bindTools` + Zod `.strict()` 校验；覆盖当前论文、本地库、参考文献、Crossref/Europe PMC/arXiv 外部源与 Wiki；严格限制规划轮数（4/6 轮）、工具次数（8/12 次）与总超时（150/180s）防死循环。 |
| **Hybrid RAG 检索内核** | `services/agent/paperRetrieval.ts` 实现带文档长度归一化的 **Okapi BM25**（`k1=1.5, b=0.75`，中英双语切分 + 短语加权）与可选 OpenAI-compatible **Embedding 向量召回**，通过 **RRF（Reciprocal Rank Fusion, `k=60`）** 融合排序；无向量配置或接口异常时自动无感降级 BM25。 |
| **对话式联网文献研究** | 无需打开 PDF 即可并行检索 Crossref、Europe PMC、arXiv，DOI/版本去重，按年份/排序/篇数（1–4 篇）受控预算精读开放全文或摘要，生成带原文锚点的多篇对比表与覆盖缺口报告；服务端严格校验学术域名白名单、逐跳重定向、响应体上限与 arXiv 限频日缓存。 |
| **可追溯 Wiki 知识库** | 基于 IndexedDB 将单篇论文、核心概念与专题对比沉淀为支持双向关联、版本恢复与 Markdown 导出的 Wiki 页面；草稿须审核发布，复用前强制重新核对原文，防止底层文献变更导致的过期引用。 |
| **双 Skill 受控自进化** | 宿主代码强制锁定 5 个白名单枚举槽位（`answerStyle`、`referenceDepth`、`termDetail`、`citationStrictness`、`comparisonLayout`），单次提案最多修改 1 个槽位；主动拦截工程 Bug、单次指令与 Prompt 注入/越权请求；采用 `parentRevision` 乐观锁防并发覆盖、不可变请求快照、按版本隔离缓存与一键回滚。 |
| **离线安全与回归门控** | 提供可执行评测套件 `npm run eval:evolution`（基于 `feedback-baseline.md`），覆盖反馈分流、越权/原型链污染拦截、Prompt 注入免疫、并发乐观锁、缓存/回滚隔离与 Hybrid RRF 检索 6 大维度共 **14 项确定性门控用例**，接入 CI 自动运行。 |

---

## 自动化验证矩阵（CI 全量通过）

| 检查命令 | 覆盖范围 |
| --- | --- |
| `npm run typecheck` / `npm run lint` | 全仓 TypeScript 严格类型检查与 ESLint 静态检查 |
| `npm run test:agent` | **64 项** Agent 机制测试（工具循环、引用防伪、联网研究、SSRF/跳转拦截、Wiki 乐观锁、Hybrid BM25+RRF 检索与 Skill 演进） |
| `npm run eval:evolution -- --markdown` | **14/14（100%）** Skill 自进化安全边界与混合检索回归门控评测 |
| `npm run test:desktop` / `npm run test:pet` | Electron 桌面运行时与角色动画测试 |
| `npm run desktop:build` | 生产构建验证 |

---

## 快速开始

需要 **Node.js 22.13 或更新版本及 npm**。项目不附带模型、API Key 或免费额度，请在设置中配置支持 Tool Calling 的 OpenAI 兼容模型。

### Electron 桌面窗口

```bash
npm ci
npm run desktop:dev
```

打包桌面应用（产物位于 `release/`）：

```bash
npm run desktop:pack  # 本机测试目录
npm run desktop:dist  # 当前平台分发包
```

### 浏览器本地运行（跳过 Electron 下载）

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run local:build
npm run local:start
```

启动后自动打开 [http://127.0.0.1:43187](http://127.0.0.1:43187)（Windows PowerShell 使用 `$env:ELECTRON_SKIP_BINARY_DOWNLOAD = "1"`；也提供 `启动本地阅读器.command` / `.cmd`）。

---

## 开发与测试命令

```bash
npm run dev                         # 浏览器开发服务
npm run typecheck                   # TypeScript 类型检查
npm run lint                        # ESLint 检查
npm run test:agent                  # 64 项 Agent 与混合检索单元测试
npm run eval:evolution -- --markdown # Skill 自进化与检索门控回归评测
npm run test:desktop                # 桌面运行时测试
npm run test:pet                    # 动画状态测试
npm run desktop:build               # 生产构建
```

| 目录 | 用途 |
| --- | --- |
| `services/agent/` | LangGraph 编排、11 类工具、BM25+RRF 混合检索、Skill 策略与回归评测 |
| `services/llm/`、`services/pdf/`、`services/storage/` | 模型流式适配、PDF 解析、IndexedDB 持久化与版本隔离缓存 |
| `components/`、`hooks/`、`stores/` | 阅读器、对话助手、Wiki 面板、Zustand 策略/状态管理 |
| `agent-skills/` | 阅读 Skill 与反馈进化 Skill 指令及基线文档 |
| `desktop/`、`scripts/`、`tests/` | Electron 包装、评测 CLI 与自动化测试套件 |

详细设计文档：[Agent 架构](docs/agent-project.md) · [联网文献研究](docs/online-literature-research.md) · [Skill 演进设计](docs/agent-evolution-design.md) · [Wiki 知识库](docs/llm-wiki.md) · [桌面版说明](docs/desktop-app.md)。

## 数据边界与许可

- 文献、Wiki、历史及缓存保存在本地 IndexedDB；模型凭据保存在本机浏览器/Electron 配置中（未接入系统钥匙串，不建议在共享设备保存长期密钥）。
- PDF 解析依赖文字层（暂无通用 OCR）；外部全文支持 Europe PMC 开放 XML 与 arXiv PDF，不绕过付费墙；自动化测试验证软件机制与安全边界，不代表真实模型答题准确率。
- 安全报告见 [SECURITY.md](SECURITY.md)。项目源码、文档及自有猫素材采用 [Paper Agent 非商业许可](LICENSE)（source-available，非商业学习/教学/研究免费使用，商业用途须另行书面授权）。
