# Paper Agent

[![Checks](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml/badge.svg)](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml)

**简体中文** · [English](README.en.md)

一个以本地文献为中心的 AI 论文阅读助手：边读边译，追踪参考文献，把阅读结果整理成可回溯的知识笔记。

基于 **TypeScript、React、LangGraph、LangChain、Zod、PDF.js 和 Electron**。支持独立桌面窗口，也支持浏览器本地运行；使用者自行配置模型服务。

> 持续开发中。macOS arm64 已完成本地打包与启动检查；Windows、Linux 安装包尚未实机验证。项目不附带模型、API Key 或免费模型额度。

## 核心功能

- **阅读与翻译**：PDF 浏览、划选翻译、解释、总结、术语延伸，独立缩放和可调分栏。
- **文献助手**：可拖动的动画猫与可调整大小的对话窗口，支持当前论文及多文献问答。
- **参考文献追踪**：查找本地参考论文，按需调用外部检索、原文读取工具，区分全文、摘要、题录并展示来源位置。
- **联网研究**：不打开 PDF 也可按主题查找文献；支持年份筛选、文献洞察、多篇对比表、候选与实际阅读记录，以及 Markdown 结果导出。
- **文献管理**：本地文献库、用户文件夹、阅读历史及恢复阅读；属于应用内整理，不是任意移动系统文件。
- **阅读知识库**：论文、概念、对比笔记草稿，经用户审核保存；支持检索、来源核对、版本记录和 Markdown 导出。
- **受控偏好适配**：阅读 Skill 执行核心任务，进化 Skill 根据反馈提出受限策略调整，支持审核、版本检查和回滚。
- **缓存与转换**：翻译/解释缓存、术语记忆；提取 PDF 文字并导出 TXT 或 Markdown。

## 工作方式

划选翻译使用独立的快速流式通道；复杂问题进入文献助手的工具调用流程。

```text
用户提问
   ↓
LangGraph 规划 ←─────────────────┐
   ↓                            │
选择工具 → Zod 校验 → 执行工具 ──┘ 按需继续检索
   ↓
基于证据生成回答 → 检查引用来源位置 → 展示回答与执行记录
```

LangGraph 管理流程和停止条件，LangChain 适配模型工具调用，Zod 校验工具参数。当前封装 11 类工具，覆盖当前论文、本地文献库、参考文献、外部学术源（Crossref、Europe PMC、arXiv）和知识笔记。普通问答限制最多 4 轮规划、8 次工具、150 秒；联网研究限制最多 6 轮规划、12 次工具、180 秒。

### 检索与受控策略演进

- **本地检索（`services/agent/paperRetrieval.ts`）**：默认采用带长度归一化的 Okapi BM25（`k1=1.5, b=0.75`，支持中英文切分与短语加权）；配置 OpenAI 兼容 Embedding 接口时，自动切换为 BM25 + 向量召回的 RRF（`k=60`）混合排序，接口不可用或离线时回退到 BM25。
- **阅读策略（`services/agent/skillPolicy.ts`、`evolutionRules.ts`）**：宿主代码只开放 5 个白名单枚举槽位（`answerStyle`、`referenceDepth`、`termDetail`、`citationStrictness`、`comparisonLayout`），模型提案每次最多修改 1 个槽位且需审核；工程故障、单次指令与越权/注入请求由宿主规则拦截。采用 `parentRevision` 校验防并发覆盖，响应缓存按策略版本隔离，支持回滚。
- **引用检查**：核对证据 ID 与来源位置，不能保证每一句自然语言结论正确；重要结论仍需对照原文。

## 快速开始

需要 **Node.js 22.13 或更新版本及 npm**。

### Electron 桌面窗口

```bash
npm ci
npm run desktop:dev
```

打包桌面应用（产物位于 `release/`）：

```bash
npm run desktop:pack  # 本机测试用应用目录
npm run desktop:dist  # 当前平台分发包
```

### 浏览器本地运行

不使用 Electron 时可以跳过它的二进制下载：

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run local:build
npm run local:start
```

Windows PowerShell 使用 `$env:ELECTRON_SKIP_BINARY_DOWNLOAD = "1"`。启动后自动打开 [本地阅读器](http://127.0.0.1:43187)（也提供 `启动本地阅读器.command` / `.cmd`）。

在设置中填写兼容 OpenAI 格式且支持 **Tool Calling** 的模型服务地址、模型名和 API Key 后即可开始使用。

## 数据、隐私与边界

- 文献、笔记、历史及缓存保存在当前设备的 IndexedDB；设置与模型凭据保存在本机浏览器/Electron 配置数据中（**未接入系统钥匙串加密**，请勿在共享设备保存长期密钥）。
- PDF 解析依赖文字层，暂无通用 OCR；外部全文支持 Europe PMC 开放文章和 arXiv PDF，不绕过付费墙，arXiv 元数据请求采用进程内串行间隔与日缓存。
- 尚未实现无人值守持续进化、跨设备同步或模型权重训练；自动化测试验证软件机制与安全边界，不代表真实问答准确率。

## 开发与测试

```bash
npm run dev                         # 浏览器开发服务
npm run typecheck                   # TypeScript 检查
npm run lint                        # ESLint 检查
npm run test:agent                  # 64 项 Agent 与混合检索测试
npm run eval:evolution -- --markdown # 14 项反馈路由、越权拦截与混合检索回归检查
npm run test:desktop                # 桌面运行时测试
npm run test:pet                    # 动画测试
npm run desktop:build               # 生产构建
```

| 目录 | 用途 |
| --- | --- |
| `components/`、`hooks/`、`stores/` | 阅读器、助手、知识库界面与状态管理 |
| `services/agent/` | LangGraph 流程、工具、BM25/RRF 检索、Skill 策略与回归检查 |
| `services/llm/`、`services/pdf/`、`services/storage/` | 模型调用、PDF 解析、本地持久化 |
| `agent-skills/` | 阅读及反馈进化指令资源 |
| `desktop/`、`scripts/`、`tests/` | Electron 包装、评测脚本与测试 |

更多说明：[Agent 架构](docs/agent-project.md) · [联网文献研究](docs/online-literature-research.md) · [Skill 演进设计](docs/agent-evolution-design.md) · [知识库原理](docs/llm-wiki.md) · [桌面版](docs/desktop-app.md) · [开源检查](docs/open-source-readiness.md)。

## 许可

安全问题参阅 [SECURITY.md](SECURITY.md)。项目代码、文档及自有猫素材采用 [Paper Agent 非商业许可](LICENSE)：允许个人学习、教学及非商业研究使用、修改和再分发；**商业使用须事先取得书面授权**。第三方依赖遵循各自许可证。
