# CorpDock 架构设计文档（v0.1）

## 1. 核心设计原则

1. **纯自主 Agent，不做拖拉拽工作流**：以强模型 ReAct 规划循环 + `SKILL.md` 标准化 SOP + MCP 工具调用 + 沙箱执行交付为核心。
2. **大脑在外，沙盒在内（Brain Outside Sandbox）**：
   - **受信任控制面（Go Server）**：保存大模型 API Key、MCP 外部系统凭据、组织架构 RBAC、月度预算限额、会话事件流（Session-as-Event-Log）与审批状态机。
   - **隔离执行面（Sandbox Runtime）**：断网/白名单受控的独立 Linux 容器，挂载会话持久化卷 `/workspace`（`uploads/` 收附件，`outputs/` 吐产物），容器内**零密钥**。
3. **Monorepo 同仓 + 前后端独立分离部署**：`server/`（Go）与 `web/`（React + Nginx）在同一仓库协同演进，但各自独立构建容器，互不阻塞发版，Nginx 层显式关闭 SSE 缓冲确保流式输出顺滑。
4. **全链路 5 大可插拔接口**：所有重型 AI/基建能力通过 `server/internal/core` 下的极简 Go Interface 解耦，默认提供 2 核 4G 服务器 3 分钟跑起的轻量实现，随时可热替换更强开源方案。

---

## 2. 系统总体架构

```mermaid
flowchart LR
    subgraph Ingress["多端入口层"]
        Web["React 独立 Web 工作台 / 管理后台"]
        IM["飞书 / 钉钉 / 企业微信 (WebSocket 长连接)"]
    end

    subgraph Server["CorpDock Server (Go 1.26)"]
        API["HTTP / SSE API & Channel Hub"]
        Gov["企业治理: 部门 RBAC / BYOK 额度 / 审批 / 审计"]
        Engine["AgentEngine 接口 (默认: CloudWeGo Eino)"]
        MCP["ToolProvider 接口 (mcp-go + 凭据保险库)"]
    end

    subgraph Infra["可插拔执行与存储底座"]
        PG["PostgreSQL 17 + pgvector (业务表 + 向量同库)"]
        SB["SandboxRuntime 接口 (默认: Docker / 可换 OpenSandbox, E2B)"]
        Parser["DocParser 接口 (默认: MarkItDown / 可换 MinerU, Docling)"]
    end

    Web --> API
    IM --> API
    API --> Gov
    Gov --> Engine
    Engine --> MCP
    Engine --> SB
    Engine --> PG
    Parser --> PG
```

---

## 3. 5 大可插拔接口规范（`server/internal/core`）

| 接口名 | 职责 | 默认驱动（v0.1） | 进阶可替换驱动 |
| --- | --- | --- | --- |
| `AgentEngine` | 多轮自主规划、工具调度、流式事件、断点暂停/恢复 | `eino`（CloudWeGo Eino ADK） | `adk-go` / `acp`（连 Claude Code/Pi 容器） |
| `SandboxRuntime` | 创建持久化工作区容器、执行命令、文件收发、空闲回收 | `docker`（Docker Go SDK） | `opensandbox` / `e2b` / `microsandbox` |
| `KnowledgeEngine` | 文档分块入库、按部门权限硬隔离的混合检索 | `pgvector`（PG 向量 + 全文） | `lightrag` / `ragflow` |
| `DocParser` | 将 PDF / Word / Excel / PPT 解析为高质量 Markdown | `markitdown`（沙箱内免 GPU） | `mineru` / `docling` |
| `ChannelAdapter` | 统一三端 IM 长连接收发消息、文件回传、审批卡片交互 | `feishu` / `dingtalk` / `wecom` | `slack` / `telegram` |

---

## 4. 核心数据模型规划（PostgreSQL 17）

- `departments` / `users` / `user_im_bindings`：部门树、角色（SuperAdmin / DeptAdmin / Member）、飞书/钉钉/企微多端 ID 到唯一企业账号的映射（离职禁用 `users.status` 即三端瞬停）。
- `model_providers` / `user_quotas` / `usage_logs`：企业集中 BYOK 模型配置、按人/按月预算上限、Token 与费用实时记账熔断。
- `agents` / `runtimes` / `sessions` / `session_events`：复刻 `Agent → Runtime → Session` 模型，所有思考、工具调用、产物记录以追加事件流落库，支持断点恢复与审计。
- `skills` / `skill_policies` / `playbooks`：企业私有 `SKILL.md` 包、黑白名单下发策略（`黑名单 > 白名单 > 默认允许`）、开箱即用 Playbook 模板。
- `connectors` / `approval_requests`：MCP Server 配置、AES-256-GCM 加密凭据、高危写入型工具审批单与回调状态。
- `knowledge_bases` / `kb_documents` / `kb_chunks`：带 `department_ids` 访问控制的知识库与 `vector(1536)` 嵌入表。
- `audit_logs`：操作人、操作端（Web / 飞书 / 钉钉 / 企微）、动作类型、目标资源、IP、秒级时间戳。
