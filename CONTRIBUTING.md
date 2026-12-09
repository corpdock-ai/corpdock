# Contributing to CorpDock（企坞）

感谢你关注并参与 CorpDock 开源项目！为了保证仓库历史清晰、可自动生成 Release Notes，所有提交与版本发布均遵循以下规范。

## 1. Commit Message 规范（Conventional Commits）

所有 Git 提交信息必须符合以下格式：

```text
<type>(<scope>): <subject>

[optional body]
```

### 允许的 `type`
- `feat`: 新增业务功能或可插拔驱动
- `fix`: 修复缺陷或安全边界问题
- `arch`: 核心架构、接口定义或数据模型演进
- `docs`: 文档更新（README / ARCHITECTURE / API / PLUGINS / CHANGELOG）
- `ui`: 前端界面样式、交互体验与组件优化
- `refactor`: 代码重构（不改变外部行为）
- `test`: 补充单元测试、集成测试或端到端测试
- `chore`: 构建脚本、依赖升级、Docker 编排或 CI 配置

### 常用 `scope`
- `core` / `eino` / `sandbox` / `rag` / `mcp` / `channel` / `gov` / `db` / `api` / `web` / `deploy`

### 示例
```text
feat(sandbox): implement Docker SDK persistent workspace runtime driver
feat(eino): integrate CloudWeGo Eino tool-calling agent with SSE streaming
ui(chat): add collapsible thinking block and clickable tool-call inspector
docs(plugins): document how to implement custom DocParser and EmbeddingProvider
```

## 2. 版本号规范（Semantic Versioning）

遵循 `vMAJOR.MINOR.PATCH`：
- `v0.1.x`: M1 核心底座（独立 Web 工作台 + 企业治理模型 + Eino + Docker 沙箱 + 基础 RAG）
- `v0.2.x`: M2 三端 IM（飞书 / 钉钉 / 企业微信）长连接无感接入与统一通讯录
- `v0.3.x`: M3 企业 MCP 凭据网关 + 高危审批卡片（HITL）+ 定时任务三端推送
- `v1.0.0`: 面向 100 人以下企业的首个生产稳定版

## 3. 提交前自检清单

1. 后端：`cd server && go vet ./... && go test ./...` 通过
2. 前端：`cd web && npm run build` 零类型与打包错误
3. 文档：新增接口、配置项或插件能力须同步更新 `ARCHITECTURE.md`、`docs/` 与 `CHANGELOG.md`
