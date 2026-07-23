# Contributing to ChatLinks

感谢你参与 ChatLinks。这个仓库优先保持行为可验证、架构边界清晰，以及本地开发和 CI 使用同一套命令。

## 开发环境

- Node.js 22（最低 20.19）
- npm 10+
- Docker Desktop，或 PostgreSQL 16 + pgvector

```powershell
npm ci
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
docker compose up -d postgres
npm run db:migrate
npm run dev
```

不要提交 `.env` 密钥、上传文件、生成的 Prisma Client、构建目录或真实 RAG 评测数据。

## 分支与提交

1. 从最新 `main` 创建短生命周期分支，例如 `feat/rag-filter`、`fix/session-race` 或 `docs/architecture`。
2. 每次改动保持一个明确目的；业务变化同时更新测试。
3. 提交信息建议使用 Conventional Commits，例如 `feat: add document retry` 或 `fix: preserve active message branch`。
4. 在 pull request 中说明用户可见行为、架构影响、验证结果和仍未覆盖的风险。

## 验证

提交前运行完整验收：

```powershell
npm run verify
```

局部开发可先运行：

```powershell
npm run test:api
npm run test:web
npm run test:rag-eval
npm run build
```

涉及 UI 的修改还应在桌面和移动宽度手工检查；涉及知识检索的修改应使用固定数据集保存变更前后原始结果，不能只凭聊天回答主观判断。

## 架构约束

- API provider key 不得发送到浏览器。
- 所有用户数据查询必须保留 `userId` 所有权约束。
- 浏览器工作区文件内容不得写入服务端 AgentStep 持久化记录。
- 新知识版本只有在完整处理成功后才能成为当前版本。
- rerank 降级路径必须保留绝对相关性门槛和 `degradedMode` 诊断。
- 新增运行时依赖或服务边界时，更新 [架构文档](./docs/architecture.md)；重要取舍添加 ADR。

## Pull Request Checklist

- [ ] 变更范围和原因写清楚
- [ ] 新行为有对应测试或说明无法自动化的原因
- [ ] `npm run verify` 通过
- [ ] 没有密钥、个人文件或生成产物进入 diff
- [ ] README、环境示例和架构文档仍与实现一致
