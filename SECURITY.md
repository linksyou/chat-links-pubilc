# Security Policy

## Supported Version

安全修复只面向 `main` 分支的最新版本。当前项目是自托管作品，不提供正式响应 SLA 或长期维护版本承诺。

## Reporting a Vulnerability

请不要在公开 issue、discussion、pull request 或 RAG 示例数据中披露未修复漏洞、密钥或个人文档。

优先使用 GitHub 仓库的私密漏洞报告入口：

[Report a vulnerability](https://github.com/linksyou/chat-link/security/advisories/new)

报告应包含：

- 受影响的 commit、模块和环境；
- 最小复现步骤或 proof of concept；
- 实际影响与攻击前置条件；
- 已尝试的缓解方式；
- 可安全共享的日志，且所有 token、路径和个人数据已脱敏。

如果 GitHub 页面提示私密漏洞报告尚未启用，请先通过仓库所有者的 GitHub 主页发起不含漏洞细节的联系请求。仓库公开前，维护者应在 Settings > Security > Private vulnerability reporting 中启用该功能。

## Deployment Notes

公开部署前至少应完成以下工作：

- 更换所有示例密码和 JWT secret，并使用独立的 secret manager；
- 在反向代理终止 TLS，设置严格 CSP 和其他浏览器安全响应头；
- 将 refresh token 迁移到 Secure、`HttpOnly`、合适 `SameSite` 的 Cookie；
- 只允许明确的 `CORS_ORIGINS`，限制上传大小并隔离文件处理；
- 使用对象存储和数据库备份，配置日志保留、监控、告警和恢复演练；
- 固定并审计依赖版本，定期运行依赖与容器漏洞扫描。
