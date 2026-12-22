# 参与 CorpDock（企坞）

[English](./CONTRIBUTING_EN.md) · [新人可认领](https://github.com/corpdock-ai/corpdock/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22%20no%3Aassignee%20-label%3A%22in%20progress%22) · [欢迎协助](https://github.com/corpdock-ai/corpdock/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22) · [讨论区](https://github.com/corpdock-ai/corpdock/discussions)

第一次参与？可以先验证一个例子、补一条测试，或帮我们把一段看不懂的文档改清楚。中文和英文都欢迎。

## 从选择任务到提交 PR

1. 先搜 [Issues](https://github.com/corpdock-ai/corpdock/issues) 和 [PR](https://github.com/corpdock-ai/corpdock/pulls)。遇到新问题请[选用对应表单](https://github.com/corpdock-ai/corpdock/issues/new/choose)。使用问题可以去 [Q&A](https://github.com/corpdock-ai/corpdock/discussions/categories/q-a)。请勿公开密钥、客户资料或未披露的安全问题细节。
2. `good first issue` 适合熟悉项目，`help wanted` 表示欢迎协助。先看负责人、`in progress` 标签和最新评论。可以留言「我想试试，打算先补一条失败用例，再改解析函数」。等维护者确认后再开始。大功能请先讨论范围。
3. Fork 到个人账号，克隆自己的 Fork，从最新的 `main` 创建分支，例如 `git switch -c fix/wiki-line-endings`。每个 PR 聚焦一件事。卡住时附上去敏后的命令和报错，暂时没空也请留言释放任务。
4. 先跑下面的局部检查。把分支推到自己的 Fork，向 `corpdock-ai/corpdock:main` 提交 PR。完整解决问题时用 `Closes #编号`，部分推进时用 `Refs #编号`。附验证结果，明确哪些检查没跑。需要提前讨论时可先发 Draft PR。

## 先跑一个测试

在仓库根目录使用 Node.js 22.23.1 即可运行下面任意一条命令。这两个测试不需要安装依赖、启动 Docker 或配置模型。

```sh
node --test web/tests/wikiLinks.test.ts
node --test web/tests/knowledgeUpload.test.ts
```

修改 Wiki 解析时，从 [实现](./web/src/lib/wikiLinks.ts) 和 [测试](./web/tests/wikiLinks.test.ts) 开始。先用最小输入让新测试失败，再修复并确认全部通过。

## 变更验证

- **纯文档**　预览 Markdown，验证新增链接、示例和命令。涉及新接口、配置或插件时同步维护架构、使用说明和变更日志。
- **前端**　在 `web/` 内依次运行 `npm ci`、`npm test`、`npm run build`。改界面时检查简中、英语和日语，在 1440×900 提供去敏截图。
- **后端**　在 `server/` 使用 Go 1.26，检查 `gofmt -l .` 无输出，再运行 `go vet ./...` 和 `go test -race -count=1 ./...`。
- **完整验证**　代码变更按 [工程规范](./AGENTS.md) 自检。准备好 Go、Node、Python 3、Make 和前端依赖后，从根目录运行 `make test && make build-web`。无法完成时请在 PR 说明原因并请求维护者协助。
- **隔离测试**　只在独立的测试实例上运行 `make smoke`，它会写入数据并注销测试账号会话。显式指定测试实例的 `CORPDOCK_URL` 和测试专用的 `CORPDOCK_SMOKE_PASSWORD`，或使用[脚本开头的分角色设置](./scripts/smoke-e2e.sh)。不要使用生产环境。健康检查用 `make doctor`。
- **AI 辅助**　请逐行审阅生成的内容，能解释原因、测试和边界。不要把真实业务数据、凭据或未脱敏日志提交给模型或仓库。

## 提交格式（Conventional Commits）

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

## 版本号规范（Semantic Versioning）

遵循 `vMAJOR.MINOR.PATCH`：
- `v0.1.x`: M1 核心底座（独立 Web 工作台 + 企业治理模型 + Eino + Docker 沙箱 + 基础 RAG）
- `v0.2.x`: M2 三端 IM（飞书 / 钉钉 / 企业微信）长连接无感接入与统一通讯录
- `v0.3.x`: M3 企业 MCP 凭据网关 + 高危审批卡片（HITL）+ 定时任务三端推送
- `v1.0.0`: 面向 100 人以下企业的首个生产稳定版
