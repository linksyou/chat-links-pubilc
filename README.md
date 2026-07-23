# ChatLinks

一个可自托管的 AI 知识与工作区助手：把流式对话、原生 Function Calling、浏览器本地文件工具和可评测的混合 RAG 放进同一套 Vue 3 + NestJS 应用。

[![CI](https://github.com/linksyou/chat-link/actions/workflows/ci.yml/badge.svg)](https://github.com/linksyou/chat-link/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-2563eb.svg)](./LICENSE)

![ChatLinks Agent 工作台](./docs/images/chatlinks-preview.png)

## 项目亮点

- **Agent 过程可观察**：服务端记录 run/step，通过 SSE 推送模型增量、工具调用、耗时、用量和引用。
- **本地工作区可控**：模型可读写用户选择的浏览器目录；敏感路径被阻止，写入先展示 diff，再由用户批准。
- **RAG 可解释、可降级**：pgvector 向量召回与 PostgreSQL 全文召回并行，RRF 融合后 rerank；provider 故障时走带绝对门槛的降级路径。
- **知识版本不会误覆盖**：新版本完成解析、切片和 embedding 后才事务性激活；失败版本保留诊断，旧版本继续可用。
- **验证入口统一**：`npm run verify` 同时运行 API/Web 测试、RAG 数据格式校验和两个生产构建，GitHub Actions 复用同一命令。

## 核心能力

| 领域 | 已实现能力 |
| --- | --- |
| 对话 | 流式输出、消息分支、停止生成、会话切换、附件、Markdown 与代码高亮 |
| Agent | 原生 Function Calling、多轮工具编排、超时/取消、步骤持久化、联网研究 |
| 工作区 | 浏览器 File System Access API、目录搜索、读取、创建/替换、diff 审批、安全路径策略 |
| 知识库 | PDF/TXT/Markdown、逻辑文档版本、历史激活、失败版本诊断、页码与 chunk 元数据 |
| 检索 | pgvector HNSW、PostgreSQL GIN/`tsvector`、RRF、rerank、阈值拒绝、调试分数 |
| 工程 | JWT + refresh token rotation、限流、CORS allowlist、敏感日志脱敏、CI、健康检查 |

## 架构

```mermaid
flowchart LR
  Browser["Vue 3 Web"] -->|"JWT + REST/SSE"| API["NestJS API"]
  Browser <--> Workspace["Browser workspace"]
  API --> Auth["Auth + sessions"]
  API --> Agent["Agent orchestrator"]
  API --> Knowledge["Knowledge service"]
  Agent --> Knowledge
  Agent --> Model["Chat / web research provider"]
  Knowledge --> Embed["Embedding provider"]
  Knowledge --> Rerank["Rerank provider"]
  Auth --> DB[("PostgreSQL")]
  Agent --> DB
  Knowledge --> Vector[("pgvector + tsvector")]
  Vector --- DB
  Knowledge --> Files["Local source files"]
```

当前形态是模块化单体：一个 SPA、一个 API 进程、一个 PostgreSQL + pgvector 数据库和本地文件存储。组件职责、Agent/RAG 时序、信任边界、故障模式与扩展顺序见 [架构文档](./docs/architecture.md)；关键取舍见 [ADR-0001](./docs/adr/0001-modular-monolith.md) 与 [ADR-0002](./docs/adr/0002-hybrid-rag.md)。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| Web | Vue 3, TypeScript, Vite, Pinia, Dexie, Naive UI, Vitest |
| API | NestJS, TypeScript, Prisma 7, Node test runner, REST/SSE |
| Data | PostgreSQL 16, pgvector, HNSW, GIN, `tsvector` |
| AI | OpenAI-compatible Chat/Embedding API, DashScope-compatible Rerank API |
| Content | PDF.js, unified/remark/rehype, Shiki |
| Delivery | npm workspaces, Docker Compose, GitHub Actions |

## 快速开始

前置条件：Node.js 22、npm 10+、Docker Desktop。Node.js 20.19+ 也满足当前 Vite 要求。

```powershell
git clone https://github.com/linksyou/chat-link.git
Set-Location chat-link
npm ci

Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env

docker compose up -d postgres
npm run db:migrate
npm run dev
```

macOS/Linux 将两个 `Copy-Item` 替换为：

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

至少修改 `apps/api/.env` 中的 `JWT_ACCESS_SECRET` 和 `AI_API_KEY`。聊天与 embedding 可使用任何兼容 OpenAI 请求格式的 provider；rerank 可独立配置 URL、key 和模型。

启动后访问：

- Web: [http://localhost:5173](http://localhost:5173)
- API health: [http://localhost:3001/health](http://localhost:3001/health)

> `npm run db:migrate` 面向本地开发。仓库中的 `20260713170000_version_knowledge_documents` 迁移会重建旧知识库表；已有数据的环境应先备份并审查迁移，部署时使用 `prisma migrate deploy`。

## 一键验证

```powershell
npm run verify
```

当前基线：

| 检查 | 结果 |
| --- | ---: |
| API 单元测试 | 52 passed |
| Web 单元测试 | 24 passed |
| RAG 示例数据 | 3 cases valid |
| API 生产构建 | passed |
| Web 生产构建 | passed |

同一命令由 [GitHub Actions](./.github/workflows/ci.yml) 在每次 push 和 pull request 执行。测试不调用真实 AI provider，也不要求运行数据库；完整手工演示需要 PostgreSQL 和有效的 provider 配置。

常用拆分命令：

```powershell
npm run test:api
npm run test:web
npm run test:rag-eval
npm run build
```

## RAG 评测

[`rag-eval.sample.json`](./rag-eval.sample.json) 是格式样例，不是效果基准。先复制样例并替换为真实问题、逻辑文档 ID 和期望命中：

```powershell
npm run rag:eval -- path/to/rag-eval.json --validate-only
```

正式评测需要正在运行的 API 和登录获得的 access token：

```powershell
$env:RAG_EVAL_TOKEN = 'your-access-token'
$env:RAG_EVAL_API_URL = 'http://localhost:3001'
npm run rag:eval -- path/to/rag-eval.json
```

脚本输出 `Recall@5`、MRR、无答案命中率、平均检索耗时，以及向量/关键词/RRF/rerank 各阶段的候选与降级诊断。对比结果时必须固定数据集、文档版本、模型、阈值和运行环境。

## 演示路径

1. 注册并登录，创建两个会话并验证流式回复与切换状态保持。
2. 选择一个本地目录，让 Agent 搜索/读取文件；发起写入后检查 diff，再批准或拒绝。
3. 上传多页文本型 PDF，再上传第二版并切换历史版本。
4. 在知识库调试区分别输入原词题、语义改写题和相似领域无答案题，观察召回、融合、阈值与页码引用。
5. 打开开发者指标，检查 token、延迟、工具步骤和消息渲染指标。

## 目录结构

```text
chat-link/
├── apps/
│   ├── api/          # NestJS API, Prisma schema/migrations, unit tests
│   └── web/          # Vue SPA, IndexedDB cache, browser tools, Vitest tests
├── docs/
│   ├── adr/          # Architecture Decision Records
│   └── architecture.md
├── scripts/          # RAG evaluation CLI
├── storage/          # Local uploads; contents are ignored by Git
├── compose.yaml      # PostgreSQL 16 + pgvector for local development
└── package.json      # Workspace orchestration and verification contract
```

## 已知边界

- PDF 只支持可提取文本，不包含 OCR。
- 知识 ingestion 是单 API 进程内的串行队列；多实例前需要外部任务队列。
- 原文件保存在本地磁盘；生产环境需要对象存储、校验和与备份恢复。
- refresh token 当前保存在 `localStorage`；面向互联网部署应改为 Secure + `HttpOnly` Cookie 并配置严格 CSP。
- rerank 故障时的 RRF 降级结果不等价于正常 rerank，只保证经过显式相关性门槛。
- Web 构建仍报告 ChatView 大 chunk 警告；继续演进应拆分编辑器/Markdown 高亮相关依赖。

更多限制和生产演进顺序见 [架构文档](./docs/architecture.md#deployment-and-evolution)。

## 参与项目

提交代码前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)，安全问题请按 [SECURITY.md](./SECURITY.md) 私下报告。

## License

[MIT](./LICENSE) © 2026 linksyou
