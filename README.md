<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock">
    <img src="./docs/images/readme/hero-cn.svg" alt="CorpDock 企坞：面向中小企业的开源 AI 办公工作台，融合知识检索、自主任务执行、团队文档与飞书/钉钉/企业微信三端办公群。" width="100%">
  </a>
</p>

<h1 align="center">CorpDock（企坞）— 开源企业级 AI Agent 办公工作台</h1>

<p align="center">
  <b>简体中文</b> · <a href="./README_EN.md">English</a>
</p>

<p align="center">
  <a href="./CHANGELOG.md"><img alt="版本" src="https://img.shields.io/badge/release-v0.1.205-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="./LICENSE"><img alt="开源协议" src="https://img.shields.io/badge/license-Apache%202.0-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/corpdock-ai/corpdock/ci.yml?style=flat-square&label=CI&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/corpdock-ai/corpdock?style=flat-square&labelColor=18181b&color=0d9468"></a>
  <br/>
  <a href="https://go.dev"><img alt="Go" src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&labelColor=18181b&logo=go&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&labelColor=18181b&logo=react&logoColor=white"></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?style=flat-square&labelColor=18181b&logo=postgresql&logoColor=white"></a>
</p>

<p align="center">
  <a href="#项目介绍">项目介绍</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#最新更新">最新更新</a> ·
  <a href="#功能展示">功能展示</a> ·
  <a href="#架构设计">架构设计</a> ·
  <a href="#渠道与集成">渠道与集成</a> ·
  <a href="#文档">文档</a> ·
  <a href="#开发指南">开发指南</a> ·
  <a href="#贡献指南">贡献指南</a>
</p>

## 项目介绍

**[CorpDock（企坞）](https://github.com/corpdock-ai/corpdock)** 是一款专为 **100 人以下中小企业与成长型团队** 打造的开源 AI 办公工作台。它将公司分散的文档资料、业务工具、团队文档以及飞书 / 钉钉 / 企业微信多个办公群统一收口到一套轻量私有部署环境中，让员工在熟悉的工具里直接让 AI 查资料、算数据、出文件，同时让管理者牢牢守住数据权限与预算红线。

查制度用知识库，办复杂任务用自主助手，沉淀经验用团队文档——三大能力共享同一套部门权限与数据底座。

<p align="center">
  <img src="./docs/images/readme/capabilities-cn.svg" alt="01 知识检索与溯源问答：多格式解析、混合重排、原文溯源、部门硬隔离。02 自主干活与文件交付：34 项工具、断网沙箱、人工确认与审批。03 团队文档与三端融合：团队文档、三端群聊、预算熔断。" width="100%">
</p>

**开箱即用的工具箱与安全边界。** 系统采用「大脑在外、沙盒在内」的隔离设计：企业密钥、组织权限与审批状态全部留在受信任的 Go 控制面；数据分析、图表绘制与表格生成运行在断网隔离的容器环境中，容器内零密钥，闲置自动回收。

除此之外：

- **知识与文档**：支持 PDF、Word、Excel、PPT、图片、Markdown 与结构化 FAQ 解析；父子分层分块、混合语义检索、关联图谱与原文定位引用，并可一键将零散文档整理为互链的团队文档。
- **技能与外部连接**：支持导入团队标准作业技能（`SKILL.md`）、接入标准 MCP 外部业务系统（ERP / CRM / 内部接口）以及只读企业 SQL 数据库，高危写操作自动触发人工审批拦截。
- **三端办公群融合**：同一套后台同时接入**飞书、钉钉、企业微信**与响应式 Web 工作台，员工在哪个软件里发消息都能共用同一套知识与上下文，人员离职后一键停权即全端生效。
- **模型与扩展自由插拔**：兼容所有 OpenAI 协议大模型（DeepSeek、通义千问、智谱、Kimi、OpenAI、Ollama 本地模型等），底层 10 大核心引擎全部面向接口抽象，可按需热替换向量、解析、存储与检索组件。
- **轻量私有化运维**：不依赖 Kubernetes 与重型集群，单台 4 核 8G 服务器通过 Docker Compose 3 分钟即可拉起全栈服务，内置健康检查、月度预算熔断、操作审计与一键数据备份脚本。

## 快速开始

<table>
  <tr>
    <td width="33%" valign="top">
      <sub>推荐方式</sub><br/>
      <b>Docker Compose 单机部署</b><br/>
      一条命令拉起完整 6 容器企业底座，无需 K8s，3 分钟进入工作台。<br/><br/>
      <a href="#使用-docker-compose-部署">查看部署步骤 ↓</a>
    </td>
    <td width="33%" valign="top">
      <sub>二次开发</sub><br/>
      <b>本地源码热重载开发</b><br/>
      Go 1.26 后端与 React 19 前端分离开发，支持 IDE 断点与即时预览。<br/><br/>
      <a href="#开发指南">查看开发指南 ↓</a>
    </td>
    <td width="33%" valign="top">
      <sub>系统集成</sub><br/>
      <b>三端办公群与 API 网关</b><br/>
      接入飞书 / 钉钉 / 企业微信，或签发作用域密钥对接现有应用。<br/><br/>
      <a href="#渠道与集成">查看集成方式 ↓</a>
    </td>
  </tr>
</table>

### 使用 Docker Compose 部署

运行环境仅需 [Docker](https://www.docker.com/)、[Docker Compose](https://docs.docker.com/compose/) 与 [Git](https://git-scm.com/)（建议 4 核 8G 及以上配置）。

```bash
# 1. 克隆仓库并生成环境配置
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env          # 按需修改密钥与端口配置

# 2. 构建内置数据处理沙箱镜像（预装 Python / DuckDB / pandas 与中文字体）
docker build -t corpdock/sandbox:latest ./sandbox

# 3. 启动完整企业底座（默认自动拉起全部 6 个容器并执行数据库迁移）
make up
# 或：docker compose up -d --build
```

启动完成后打开 **[http://localhost:3000](http://localhost:3000)**，在右上角「设置 → 模型管理」填入你的大模型 API Key（或本地 Ollama 地址）即可立即开始对话。

> [!TIP]
> 运行 `make doctor` 可查看中文可视化服务健康、Go 运行态、10 驱动、34 项内置工具、KV 缓存命中效率、7 维合规评级、6 维生产就绪度体检与 6 容器状态；运行 `make smoke` 可一键完成 **236 项** 零残留全栈与安全自检。

| 服务 | 默认地址 | 说明 |
| --- | --- | --- |
| Web 工作台与管理后台 | `http://localhost:3000` | 桌面端与移动端自适应工作台 |
| 后端 REST API | `http://localhost:8080` | Go 控制面接口服务 |
| OpenAI 兼容 API 网关 | `http://localhost:3000/v1` | 标准 `/v1/models` 与 `/v1/chat/completions` |
| 对象存储控制台 | `http://localhost:9001` | 本地 S3 兼容文件归档管理界面 |

### 版本升级

拉取最新代码后直接重建应用容器，数据库表结构与索引将随启动自动平滑迁移：

```bash
git pull origin main
make rebuild                  # 重建并重启 server 与 web 容器
make doctor                   # 核验升级后健康状态
```

> [!NOTE]
> 升级前建议先运行 `make backup` 一键导出数据库快照与校验清单，详见 [生产部署与灾备文档](./docs/DEPLOYMENT.md)。

> [!WARNING]
> CorpDock 内置登录鉴权、部门隔离与安全防护，但在生产环境上线时仍强烈建议：
> - 优先部署在企业内网或受 VPN / 防火墙保护的私有网络中，避免直接裸奔暴露在公网；
> - 在 `.env` 中替换默认加密主密钥，并启用严格登录鉴权模式（`CORPDOCK_AUTH_MODE=required`）；
> - 定期执行 `make backup` 异地留存数据库与对象存储备份。

## 最新更新

### v0.1.205 <sub>· 2026-12-14 · [版本说明](./CHANGELOG.md#01205---2026-12-14)</sub>

- **企业级智能体运行引擎、通用人工确认 (HITL)、循环控制与三层上下文引擎全面升级**：
  - **全覆盖人工确认门控 (Universal HITL)**：打破“只有 MCP 才能暂停审批”的限制，覆盖 **单个技能（`SKILL.md` 执行前人工确认 + 自定义提示词）**、**内置写入工具** 与 **外部 MCP 连接器**；确认卡片提供**人类可读操作意图 + 实时等待计时器**，支持**批准前在线修改工具 JSON 参数**、**同意并本会话免确认**（可随时清空）、**拒绝并附修改建议让助手重规划**；底层采用 PostgreSQL 原子 CAS 防重入状态机，同步打通飞书 / 钉钉 / 企业微信三端原生审批卡片与定时任务 `awaiting_approval` 挂起通知。
  - **可配最大自主循环、优雅续跑与防死循环守卫**：每个智能体可在「运行与上下文」可视化调节**最大循环轮数（2–30 轮）**、温度、输出上限与工具超时，并提供「合规审慎型 / 日常办公均衡型 / 深度攻坚分析型」**一键企业场景预设**；触达轮次上限不再报错丢进度，自动总结阶段性成果并弹出**「一键继续 +5 轮」**；内置规范化 JSON 指纹防重复死循环守卫、对话中 `/max N` 单轮放宽、运行中快捷纠偏（`⚡ 加快收尾` / `表格汇总`）以及备模型故障转移精准计费归因。
  - **三层上下文窗口引擎 + 实测 79% KV 缓存命中 + 无损 `/uncompact`**：采用静态前缀优先的系统提示词编排（`BasePrompt → 技能 → 知识画像 → 记忆 → 固定规则 → 当轮覆写`），实测工作区跨轮 KV 缓存命中率达 **79%**（多轮对话最高 **95%–98%**），并在对话气泡、Traces 瀑布图、账单大盘与经营驾驶舱全面呈现缓存省钱数据；支持工具大输出头尾截断、旧工具结果微剪枝、超阈值四段式结构化压缩（`/compact`）、**一键无损撤销压缩恢复原文（`/uncompact`）**、永不随压缩丢失的**会话固定规则（`/pin`）**，且 `/compact`、`/uncompact`、`/pin` 全量打通 Web 与飞书 / 钉钉 / 企业微信三端；新增上下文透明检视浮窗与静态前缀预算预估器。
  - **第 34 号工具 `delegate_subagent` 隔离只读子专家与互动分屏画布**：新增 `delegate_subagent`（最多 6 步独立只读调研、严格只读白名单防写操作、深度=1 防无限递归），只把精炼结论回传主会话、不污染主上下文窗口；彻底修复分屏 HTML 报告预览并新增 **`网页 | 源码` 切换与「边看边改」交互闭环**；零密钥助手蓝图导入与克隆完整保留全部 14 项运行策略参数。
- **质量与验证基线**：全栈自动化验证升级至 **236 项**零残留 E2E 冒烟回归 + **108 项**前端原生单元测试 + Go 全包 `-race` 竞态单测；已通过真机实测 5 并发原子审批防重入、单技能 HITL 暂停/信任、在线改参执行、`delegate_subagent` 隔离调研与计费归因、`/compact` ↔ `/uncompact` 无损往返及三角色桌面/移动端浏览器 0 警告验收。

<details>
<summary><b>更早版本（v0.1.1 – v0.1.200）</b></summary>

<br/>

- **v0.1.151 – v0.1.200**：零信任 JWT `token_version` 强制全端吊销、知识库 × 部门 RBAC 权限审计矩阵、7 天安全异常雷达、审批 SLA 逾期导出、6 维企业生产就绪度体检、7 信号优先级通知中心、零 Grafana 实时遥测与零密钥配置快照、飞书 WebSocket & 钉钉 Stream 原生长连接、对话分屏画布与 80 并发 4,000 请求 2,740–3,364 req/s 压测通过。

- **v0.1.91 – v0.1.150**：上线企业 AI 经营驾驶舱与 10～100 人省钱模拟器、7 维 AI 合规评级与防篡改 6 文件举证 ZIP（`SHA256SUMS.txt`）、企业外链管控与全员熔断、个人月度额度 80% 自动降级经济模型、新员工一键配齐与离职资产交接、生产追踪一键固化标准 FAQ、多模型同题擂台、文件中心批量 ZIP 与零密钥助手蓝图导入导出；前端主入口体积瘦身 68%。

- **v0.1.89 – v0.1.90**：亮色代码高亮、KaTeX 公式、交互式图片灯箱、Word/PDF/Excel 多表预览；纯白清爽办公视觉与去技术化文案；60 项零残留安全冒烟与零依赖 Prometheus `/metrics`。

- **v0.1.85 – v0.1.88**：核心安全与鉴权测试覆盖率大幅提升；新增原生前端单元测试与 CI 流水线；OpenAI 兼容网关支持流式用量尾包与限流头；全站 CSV 导出防公式注入与内联下载 XSS 降级加固。
- **v0.1.70 – v0.1.84**：上线只读企业 SQL 数据库查询、Excel 纯 Go 多表在线预览、运行中实时补充纠偏、同轮只读工具并发执行、长对话两阶段无损压缩与移动端响应式抽屉布局。
- **v0.1.50 – v0.1.69**：上线组织架构与 HR CSV 批量导入、部门级数据硬隔离、月度预算额度熔断、凭据加密托管与一键轮换、脱敏只读分享链接及定时推送任务。
- **v0.1.1 – v0.1.49**：确立 Go 1.26 + React 19 + PostgreSQL 17 轻量 6 容器底座，完成 10 大可插拔接口抽象、自主规划循环、多格式文档解析矩阵、关联图谱与团队文档空间。

完整版本演进记录见 [`CHANGELOG.md`](./CHANGELOG.md)。

</details>

## 功能展示

### 极简办公工作台与统一模板中心

打开即进入干净的无干扰对话工作台，支持多行自适应输入（`Shift+Enter` 换行 + 中文输入法防误触）、全屏拖拽上传文档/截图、`@` 引用知识库、`/` 呼出团队指令、统一「办公模板与团队指令」浮层，以及一键切换联网搜索与三档深度思考。

<a href="./docs/images/readme/spotlight-home.webp">
  <img src="./docs/images/readme/spotlight-home.webp" alt="CorpDock 极简办公工作台与统一模板中心" width="100%">
</a>

### 知识问答、原文溯源与上下文追问

针对规章制度、项目资料与常见问题，助手自动检索本部门有权限的知识库，以清晰表格与结构化结论作答；回答下方附带可悬停预览的「参考来源」标签、「复制带出处」一键群发落款、「存入团队文档」沉淀按钮，以及 3 条零成本上下文追问建议。

<a href="./docs/images/readme/spotlight-chat.webp">
  <img src="./docs/images/readme/spotlight-chat.webp" alt="CorpDock 知识问答与原文溯源引用" width="100%">
</a>

### 文件中心、多格式预览与一键入知识库

助手在断网沙箱中生成的 Excel 报表、CSV 明细、HTML 可视化报告、Word 文档、PDF 与图表统一归档在文件中心，支持交互式表格筛选预览、图片灯箱缩放、一键「带此文件问数分析」与 **一键「入知识库」**，形成「对话产出 → 沉淀入库 → 全员溯源复用」完整知识飞轮。

<a href="./docs/images/readme/spotlight-files.webp">
  <img src="./docs/images/readme/spotlight-files.webp" alt="CorpDock 文件中心与一键入知识库" width="100%">
</a>

### 智能体运行守卫、人工确认 (HITL) 与 KV 缓存监控

在「助手管理 → 运行与上下文」中，管理员可一键套用中小企业场景预设（合规审慎型 / 日常办公均衡型 / 深度攻坚分析型），可视化调节最大自主循环轮数、技能与写入级人工确认门控、上下文自动压缩阈值与静态前缀预算；并在「数据监控」中实时查看单助手的平均循环深度、HITL 放行率、上下文压缩节流与高达 **80%+ 的跨轮 KV 缓存命中率**。

<a href="./docs/images/readme/spotlight-runtime.webp">
  <img src="./docs/images/readme/spotlight-runtime.webp" alt="CorpDock 智能体运行与上下文策略配置及静态前缀预算预估" width="100%">
</a>

<a href="./docs/images/readme/spotlight-runtime-metrics.webp">
  <img src="./docs/images/readme/spotlight-runtime-metrics.webp" alt="CorpDock 单智能体循环深度、HITL 与 KV 缓存命中率监控大盘" width="100%">
</a>

### 企业 AI 经营驾驶舱与 7 维安全合规证明

专为中小企业老板与管理者打造：实时核算 API 实耗与商业席位省钱 ROI、追踪 5 步上线落地进度与部门活跃度，并可一键导出部门对账单 CSV、推送管理群日报，或在安全中心实时出具 7 维 AI 合规评级与 A4 可打印 PDF 合规证明。

<a href="./docs/images/readme/spotlight-executive.webp">
  <img src="./docs/images/readme/spotlight-executive.webp" alt="CorpDock 企业 AI 经营驾驶舱" width="100%">
</a>

<a href="./docs/images/readme/spotlight-compliance.webp">
  <img src="./docs/images/readme/spotlight-compliance.webp" alt="CorpDock 企业 AI 7 维安全合规自检证明" width="100%">
</a>

### 权限审计矩阵、模型容灾成本估算与零 Grafana 运行态遥测

管理员无需外接重型监控套件即可在一套界面内全局掌控：一屏核验全部知识库 × 部门的只读/读写权限矩阵并导出审计 CSV、实时查看模型池主备容灾状态与 5～100 人团队成本模拟器，以及查看 Go 协程、内存、数据库池水位并一键导出零密钥配置快照。

<a href="./docs/images/readme/spotlight-kb-matrix.webp">
  <img src="./docs/images/readme/spotlight-kb-matrix.webp" alt="CorpDock 知识库与部门 RBAC 权限审计矩阵" width="100%">
</a>

<a href="./docs/images/readme/spotlight-models.webp">
  <img src="./docs/images/readme/spotlight-models.webp" alt="CorpDock 模型池容灾雷达与中小企业团队成本估算器" width="100%">
</a>

<a href="./docs/images/readme/spotlight-telemetry.webp">
  <img src="./docs/images/readme/spotlight-telemetry.webp" alt="CorpDock 零 Grafana 实时系统遥测与零密钥配置快照" width="100%">
</a>

### 团队文档与企业治理

- **团队文档与双链图谱**：将零散制度文档或私有代码库一键整理为结构化团队文档，支持分屏编辑、`[[双向链接]]`、版本差异对比回滚与关系图谱浏览。
- **细粒度权限与预算管控**：支持企业管理员、部门主管、普通员工三级角色与部门数据硬隔离；为部门与个人设置月度积分上限，超额自动熔断；员工离职停用后三端权限即时失效。
- **全链路审计与评测**：记录每一次模型调用、工具执行与审批动作，支持按满意度筛选并将真实线上问答一键转为回归评测用例，持续保障回答质量。

## 架构设计

CorpDock 将所有重型 AI 与存储组件抽象为 `server/internal/core/interfaces.go` 中的 **10 个标准 Go 接口**，业务治理与前端交互完全解耦，单机轻量起步，未来随团队成长可按需无缝替换任意底层模块。

```mermaid
flowchart TD
    subgraph Ingress["多端入口层"]
        Web["React 19 响应式 Web 工作台 / 移动端 / 只读分享"]
        IM["飞书 / 钉钉 / 企业微信三端统一接入"]
        OAI["OpenAI 兼容 API 网关 (/v1/chat/completions)"]
    end

    subgraph ControlPlane["CorpDock 企业控制面 (Go 1.26)"]
        Gov["身份鉴权 · 部门隔离 · 凭据托管 · 预算熔断 · 高危审批"]
        Engine["自主任务引擎 (CloudWeGo Eino · 34 项内置工具并发 · HITL · 三层上下文压缩)"]
        Obs["流式交互 · 调用追踪 · 质量评测 · Prometheus 指标"]
    end

    subgraph DataPlane["轻量 6 容器底座与可插拔扩展"]
        PG["PostgreSQL 17 + pgvector (向量检索 · 全文检索 · 关联图谱)"]
        SB["Docker 断网沙箱 (Python / DuckDB / 中文字体 / 代码检索)"]
        S3["RustFS 本地对象存储 (一键切换 S3 / 阿里云 OSS / R2)"]
        Parser["多引擎文档解析服务 (gRPC) + 自部署联网搜索 (SearXNG)"]
    end

    Web --> Gov
    IM --> Gov
    OAI --> Gov
    Gov --> Engine
    Engine --> Obs
    Engine --> PG
    Engine --> SB
    Engine --> Parser
    Parser --> S3
```

| 可插拔接口 | 默认内置实现 | 进阶可替换方案 | 核心职责 |
| --- | --- | --- | --- |
| `AgentEngine` | **CloudWeGo Eino（34 项工具并发）** | 自定义规划引擎 / ACP | 多步规划、循环守卫、通用人工确认、三层上下文压缩与子专家委派 |
| `SandboxRuntime` | **Docker 断网容器（DuckDB + Python）** | E2B / 远端隔离容器 | 脚本执行、数据分析制图、闲置自动回收 |
| `KnowledgeEngine` | **PG17 pgvector + pg_trgm + 图谱** | LightRAG / RAGFlow | 部门权限硬隔离、混合检索与关联推理 |
| `ChunkingStrategy` | **自适应父子分层分块** | 自定义语义分块器 | 表格防截断、上下文前缀增强 |
| `Reranker` | **三模复合精排（API / LLM / 本地）** | BGE-Reranker / Jina / 百炼 | 检索结果精排与自适应阈值过滤 |
| `MultimodalProcessor` | **OpenAI 兼容视觉模型 + Whisper** | Qwen-VL / 本地语音模型 | 文档插图语义理解与音频转写 |
| `DocParser` | **多引擎文档解析服务（8 引擎）** | MinerU / PaddleOCR-VL | PDF / Office / 图片全格式解析 |
| `ObjectStore` | **RustFS（Apache-2.0 本地 S3）** | 阿里云 OSS / AWS S3 / R2 | 原件归档、生成文件托管与跨云迁移 |
| `EmbeddingProvider` | **OpenAI 兼容向量模型** | Ollama / vLLM 本地向量 | 按知识库独立配置语义向量模型 |
| `ChannelAdapter` | **Web + 飞书 / 钉钉 / 企业微信** | Slack / Telegram / 网页挂件 | 账号统一映射、群聊上下文与审批卡片 |

## 渠道与集成

| 接入方式 | 适用场景 | 核心能力 |
| --- | --- | --- |
| **Web 工作台** | 桌面浏览器与手机端日常办公 | 完整对话、文件预览、知识库管理与团队文档协作 |
| **飞书 / 钉钉 / 企业微信** | 团队日常群聊与私聊无感调用 | Webhook 验签防重、群上下文记忆、高危操作交互式审批卡片 |
| **网站嵌入挂件** | 接入公司内网门户、OA 或帮助中心 | 域名白名单隔离、一键复制嵌入脚本 |
| **OpenAI 兼容 API 网关** | 对接内部脚本、Cursor、Dify、n8n | 签发 `cd_sk_...` 作用域密钥，自动继承部门权限、限流与计费 |

通过 OpenAI 兼容网关调用示例：

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer cd_sk_your_scoped_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "agent-default",
    "stream": true,
    "messages": [{"role": "user", "content": "查询公司北京出差住宿和餐补标准"}]
  }'
```

## 文档

| 文档入口 | 说明 |
| --- | --- |
| [架构设计](./ARCHITECTURE.md) | 系统分层、数据流向与安全隔离边界 |
| [生产部署与灾备](./docs/DEPLOYMENT.md) | 环境变量说明、生产安全加固、备份与恢复演练 |
| [内置工具手册](./docs/TOOLS.md) | 34 项内置工具的参数说明、权限级别与并发策略 |
| [API 参考文档](./docs/API.md) | REST API 端点清单、鉴权方式与调用示例 |
| [可插拔驱动开发](./docs/PLUGINS.md) | 如何扩展自定义解析器、检索库、存储或 IM 通道 |
| [版本更新日志](./CHANGELOG.md) | 历史版本变更详情 |

## 开发指南

二次开发时无需反复构建镜像，直接在本机启动前后端热重载即可：

```bash
# 1. 仅启动数据库、对象存储与文档解析等基础依赖容器
docker compose up -d postgres rustfs docreader searxng

# 2. 启动 Go 后端（新终端，监听 :8080）
cd server && go run ./cmd/corpdock

# 3. 启动 React 19 前端开发服务（新终端，热更新并自动代理 API）
cd web && npm install && npm run dev
```

常用工程命令：

```bash
make test       # 运行后端 go vet + 全量竞态单测 + 前端单元测试
make build-web  # 执行 TypeScript 类型校验与前端生产构建
make doctor     # 输出中文可视化 6 维生产就绪度、KV 缓存效率、7 维合规评分与 6 容器体检
make smoke      # 执行 236 项零残留端到端与安全冒烟回归
make backup     # 一键备份数据库并生成 SHA-256 校验文件
```

## 贡献指南

欢迎通过 [Issue](https://github.com/corpdock-ai/corpdock/issues) 提交建议与问题，或直接发起 Pull Request 共建社区。

- **协作流程**：Fork 仓库 → 创建特性分支 → 提交代码 → 发起 PR
- **提交规范**：Go 代码统一使用 `gofmt` 格式化，提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)（如 `feat:` / `fix:` / `docs:` / `refactor:` / `test:`）

<details>
<summary><b>提交前验证方式</b></summary>

<br/>

提交 PR 前请在本地执行以下检查，确保后端竞态测试、前端构建与安全护栏全部通过：

```bash
# 后端格式化、静态检查与竞态单测
cd server && gofmt -w . && go vet ./... && go test -race -count=1 ./...

# 前端类型校验、单元测试与生产打包
cd web && npx tsc --noEmit && npm test && npm run build

# 如已启动本地 Docker 环境，建议追加在线全栈冒烟验证
make smoke
```

</details>

## corpdock-ai 开源生态

欢迎关注 **[corpdock-ai](https://github.com/corpdock-ai)** 开源组织的全部自托管 AI 基础设施项目：

- **[CorpDock（企坞）](https://github.com/corpdock-ai/corpdock)** — 开源企业级 AI Agent 办公工作台（`Go 1.26` · `React 19` · `pgvector` · 断网容器沙箱 · 飞书/钉钉/企业微信三端融合）
- **[DockBridge（坞桥）](https://github.com/corpdock-ai/dockbridge)** — 100% 开源零 Hook 企业微信自托管无障碍 IM 网关（原生 `Kotlin` · `Go` WebSocket Hub · 多模态 Agent 桥接）
- **[tencent-fde-tccp-prep](https://github.com/corpdock-ai/tencent-fde-tccp-prep)** — 腾讯云人工智能前沿部署工程师（FDE / TCCP）开源刷题与模拟考试系统（800 题全开源 · Docker 一键部署）

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源，企业与个人均可自由部署、二次开发及商用。
