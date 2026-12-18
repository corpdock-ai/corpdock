<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock">
    <img src="./docs/images/readme/hero-cn.svg" alt="CorpDock 企坞：面向 100 人以下中小企业的轻量开源企业级 AI Agent 办公工作台，单机 Docker 3 分钟部署，融合知识库、断网沙箱、MCP 与飞书/钉钉/企业微信三端办公群" width="100%">
  </a>
</p>

<h1 align="center">CorpDock（企坞）— 专为中小企业打造的轻量开源企业级 AI Agent 工作台</h1>

<p align="center">
  <b>简体中文</b> · <a href="./README_EN.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock/releases/tag/v0.1.214"><img alt="版本" src="https://img.shields.io/badge/release-v0.1.214-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="./LICENSE"><img alt="开源协议" src="https://img.shields.io/badge/license-Apache%202.0-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/corpdock-ai/corpdock/ci.yml?style=flat-square&label=CI&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/corpdock-ai/corpdock?style=flat-square&labelColor=18181b&color=0d9468"></a>
  <br/>
  <a href="https://go.dev"><img alt="Go" src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&labelColor=18181b&logo=go&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React" src="https://img.shields.io/badge/React-19%20%2B%20AntD%20v6-61DAFB?style=flat-square&labelColor=18181b&logo=react&logoColor=white"></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?style=flat-square&labelColor=18181b&logo=postgresql&logoColor=white"></a>
  <a href="#3-分钟单机部署"><img alt="低配可跑" src="https://img.shields.io/badge/6%E5%AE%B9%E5%99%A8%E9%9D%99%E7%BD%AE-730%20MiB-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="#实测硬核基准战果40-套内置开源评测集--7900-题真实落库"><img alt="PDF E2E" src="https://img.shields.io/badge/14%20Complex%20PDF%20E2E-95.3%25%20(10%2F14%20100%25)-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="#实测硬核基准战果40-套内置开源评测集--7900-题真实落库"><img alt="Built-in Benchmarks" src="https://img.shields.io/badge/Benchmarks-40%20Suites%20%C2%B7%202641%20Cases-0d9468?style=flat-square&labelColor=18181b"></a>
</p>

> **别再让员工把公司机密粘贴进个人 ChatGPT / Codex，也不用一年花十几万买被大厂锁死的云端商业版。**
>
> **一台 2核4G / 4核8G 普通小主机 + 一条 `docker compose up -d`**，3 分钟拥有属于自己公司的私有 AI 办公工作台：**飞书 / 钉钉 / 企业微信三端融合** · **内置 RBAC MCP Server（Cursor / Claude Code 直连）** · **14 套复杂多模态 PDF 全链路 E2E 95.3%（10 套 100% 满分）** · **实测 79% KV 缓存真省钱** · **全链路 10 大接口可插拔** · **数据与密钥 100% 留在企业内网**。

<p align="center">
  <a href="#为什么企业需要自己的-ai-agent">为什么选企坞</a> ·
  <a href="#硬核对比个人工具-vs-商业企业版-vs-企坞">硬核对比</a> ·
  <a href="#实测硬核基准战果40-套内置开源评测集--7900-题真实落库">实测基准战果</a> ·
  <a href="#6-大差异化核心优势">核心优势</a> ·
  <a href="#3-分钟单机部署">3 分钟部署</a> ·
  <a href="#实机界面展示">实机截图</a> ·
  <a href="#多模型支持与-10-接口可插拔架构">可插拔架构</a> ·
  <a href="#文档与开发">文档与开发</a>
</p>

---

## 为什么企业需要自己的 AI Agent？

很多 10～100 人的中小企业想用 AI 提效，往往会掉进以下 **三个真实大坑**：

1. **让员工自己用 ChatGPT / Claude / Codex 或个人开源 Agent → 管不住人，也留不住资产**
   - 个人 AI 工具是为“单人”设计的，不是为“公司”设计的：员工把报价单、客户名单、财务报表直接粘到公网，存在严重数据泄密风险；
   - 谁都能问、谁都没权限边界，财务制度和销售数据混在一起；
   - 员工一离职，积累的提示词、业务流程和对话经验全部带走；月底报销几十个个人会员账单，老板根本看不清 ROI。
2. **直接买商业大厂的云端企业版 Agent SaaS → 贵、锁生态、数据在别人云上**
   - 商业企业版动辄 **198 元/人/月** 或 **百席起购**，50 人团队一年光席位费就要 **10～12 万元**，还不算额外的算力积分包；
   - 大厂阵营画地为牢：公司里销售用企业微信、研发用飞书、行政用钉钉，商业版绝不会帮你把三端融进同一个企业大脑；
   - 底层模型、RAG 解析和执行策略全是黑盒，模型不好用、解析表格出错也只能干等官方升级。
3. **上重型 Kubernetes 开源企业 AI 平台 → 机器扛不住、运维玩不转**
   - 很多企业级开源项目强依赖 K8s 集群 + 多套独立数据库，起步就要 16核32G + 专职运维，中小团队还没跑起来就被环境劝退。

**CorpDock（企坞）就是为打穿这三个痛点而生的**：用「单机 Docker Compose」的极简门槛，交付不输商业版的企业级 AI Agent 治理能力，把年成本直接打到商业版的 **1/10**。

---

## 硬核对比：个人工具 vs 商业企业版 vs 企坞

| 对比维度 | 个人 AI / 开源单人 Agent<br/><sub>（ChatGPT / Codex / 个人工具）</sub> | 商业云端企业版 Agent SaaS<br/><sub>（大厂闭源席位方案）</sub> | 重型 K8s 开源平台<br/><sub>（集群部署方案）</sub> | **CorpDock（企坞）开源企业版**<br/><sub>（Apache-2.0 · 私有部署）</sub> |
| --- | --- | --- | --- | --- |
| **50 人年综合成本** | 各自买会员约 7 万+/年，无法统一管控 | 席位费 **10～12 万+/年** + 另购积分包 | 免费，但集群机器 + 运维人力极贵 | **按量 API + 79% KV 缓存复用，约 0.5～1.5 万/年** |
| **机器配置与部署** | 单人电脑安装，无法多人协同 | 云端托管，无法私有化落地 | 需 K8s + 16C32G+，部署数天 | **单机 2C4G / 4C8G，Docker Compose 3 分钟跑起（6 容器静置仅 730 MiB）** |
| **数据隐私与密钥** | 机密直接发往公网，无审计 | 制度文档与密钥存第三方云端 | 内网可控，但配置复杂 | **100% 留企业内网 · AES-256 托管密钥 · 断网零密钥沙箱执行** |
| **三端办公群融合** | 不支持企业群聊协同 | 阵营锁定，飞书/钉钉/企微互不打通 | 偏欧美 Slack/Telegram，本土弱 | **飞书 + 钉钉 + 企业微信 + Web 四端融合同一套大脑** |
| **部门隔离与离职治理** | 无部门 RBAC，离职带走经验 | 依赖单一厂账号体系 | 支持，但权限配置繁琐 | **三级 RBAC + 部门 SQL 硬隔离 + 离职一键全端停权与资产交接** |
| **多模型厂家支持** | 单一模型绑定或手动折腾 | 强推自家模型，跨厂切换受限 | 需改配置重启 | **全 OpenAI 协议模型直连（DeepSeek/千问/智谱/Kimi/豆包/OpenAI/Claude/Ollama）+ 主备容灾** |
| **底层生态可插拔** | 不可插拔 | 完全黑盒，无法按需替换 | 耦合度高 | **10 大 Go 核心接口热插拔（RAG / 解析 / 精排 / 存储 / 沙箱 / IM 不好用直接换）** |
| **AI 干活可控性** | 容易跑飞、改错文件无拦截 | 循环上限与上下文黑盒不可控 | 偏开发者 API，缺办公体验 | **5 档权限模式（问答/规划/确认/智能/全权）+ 通用人工确认卡 + 循环守卫 + `/compact`↔`/uncompact`** |

---

## 实测硬核基准战果（40 套内置开源评测集 · 7,900 题真实落库）

> **不靠 PPT 吹牛，全部成绩均在真实 6 容器 Docker 底座 + `BAAI/bge-m3` 向量 + `BAAI/bge-reranker-v2-m3` 精排 + 真实 Eino Agent 流式问答下实弹跑通，并全量持久化至 PostgreSQL 评测中心（120 批次 / 7,900 题），仓库内 `benchmarks/` 可一键复现。**

| 核心硬指标 | 真实实测成绩 | 测试场景与对比参考 |
| --- | --- | --- |
| **复杂多模态 PDF 全链路 E2E** | **95.3%（205 / 215）· 10/14 套 100% 满分** | 覆盖 SEC 10-K 财报、82.7MB/560图超大 PDF、196页公式书、112页纯图 PPT |
| **超大规模检索（XL 级别）** | **全部 9 套 XL Recall@5 = 100.0%** | 500 篇大海捞针 E2E **100%** · 300 篇中英混排 E2E **100%** · ConvFinQA **200/200（MRR 99.4%）** |
| **学术与对抗硬核题** | **SciFact 91.5% · 企业对抗陷阱 100%** | SciFact 超越同类开源 RAG 常规基线（72%–82%）**+9.5~19.5 pp** |
| **生产并发、安全与融合** | **37.6 QPS · 246/246 浸泡 · 0 越权** | 500 篇入库 7.64s（65.5 docs/s）· 部门 IDOR **17/17 零泄漏** · RAG+MCP+联网三路融合 **4/4** |

### 1. 14 套复杂多模态 PDF 全链路 Eino Agent 端到端实测（解析 → 切片 → VLM 识图 → 向量化 → 精排 → Agent 溯源回答）

| 公开复杂 PDF 评测集 | 文档特征与规模 | Agent E2E 通过率 | Recall@5 | 均响应耗时 |
| --- | --- | --- | --- | --- |
| `complex_pdf_financebench_10k` | 美股上市公司 SEC 10-K（9.4MB / **4,192 切片**） | **100.0% (14/14)** | 100.0% | 22.0s |
| `complex_pdf_mega_44mb` | 超大图文 PDF（**82.7MB / 560 张内嵌图**） | **100.0% (12/12)** | 100.0% | 33.2s |
| `complex_pdf_cn_report` | 196 页中文公式专著《南瓜书》 | **100.0% (16/16)** | 100.0% | 38.1s |
| `complex_pdf_enterprise_manuals` | 256 页企业产品与运维手册（22MB） | **100.0% (12/12)** | 100.0% | 11.8s |
| `complex_pdf_zh_caict_whitepapers` | 122 页信通院中文行业白皮书（7.5MB） | **100.0% (12/12)** | 100.0% | 26.2s |
| `complex_pdf_tech_specs` | DeepSeek-R1 86 页技术报告 + Docling 论文 | **100.0% (14/14)** | 100.0% | 11.2s |
| `complex_pdf_rag_surveys` | Self-RAG + RAPTOR 英文长篇综述 | **100.0% (14/14)** | 100.0% | 10.2s |
| `complex_pdf_graphrag_qwen` | Microsoft GraphRAG + Qwen 双技术论文（8.6MB） | **100.0% (12/12)** | 100.0% | 9.6s |
| `complex_pdf_enterprise_domains` | 政企/汽车/合规多领域混合 PDF | **100.0% (15/15)** | 100.0% | 18.0s |
| `complex_pdf_mineru_lab` | 复杂公式 + B 站多模态 PPT 实测集 | **100.0% (14/14)** | 91.7% | 7.9s |
| `complex_pdf_formulas` | 24MB / **279 张公式与图表**论文集 | **95.8% (23/24)** | 95.5% | 12.9s |
| `complex_pdf_financebench_4industries` | 四大行业财报跨表推理 | **94.4% (17/18)** | 100.0% | 14.2s |
| `complex_pdf_visual_slidedecks` | **112 页纯图片 PPT**（全靠 VLM 视觉理解） | **93.3% (14/15)** | 100.0% | 13.7s |
| `complex_pdf_visual_infographics` | 4 份 Pew 数据图表与信息图报告 | **88.9% (16/18)** | 92.9% | 26.5s |

### 2. 核心文本、企业对抗与 XL 超大规模评测成绩

| 评测集 | 场景与规模 | 端到端 E2E / 检索精度 | Recall@5 | MRR |
| --- | --- | --- | --- | --- |
| `enterprise_haystack_500_xl` | 500 篇企业文档大海捞针（入库仅 7.64s） | **E2E 100.0% (25/25)** | 100.0% | 93.8% |
| `bilingual_mixed_300_xl` | 300 篇中英双语混排知识库 | **E2E 100.0% (25/25)** | 100.0% | 100.0% |
| `rag_adversarial_stress` | 5 类企业对抗陷阱（诱导编造/过时版本/冲突条款） | **E2E 100.0% (16/16)** | 100.0% | 100.0% |
| `finqa_zh_reports` / `legal_contract_rag` | 中文财报数值计算 + 法务合同精检 | **E2E 100.0% (26/26)** | 100.0% | 100.0% |
| `drcd_zh` / `rgb_zh_fact` / `webqa_zh` | 中文三大事实问答集（60 题） | **E2E 100.0% (60/60)** | 100.0% | 100.0% |
| `convfinqa_xl` | S&P 500 财务问答 XL（200 题） | **检索 100.0% (200/200)** | 100.0% | **99.4%** |
| `scifact_ir_xl` | 学术事实验证（超越常见开源基线 72%–82%） | **检索 91.5%** | 91.5% | **87.4%** |

<details>
<summary><b>一键复现全部 40 套内置开源基准集（CLI + Web 可视化评测中心）</b></summary>

<br/>

CorpDock 内置 **40 套公开基准评测集（3,212 篇文档 · 2,641 道用例）** 与可视化「系统评测中心」（支持跨模型 / 跨向量 / 跨版本一键 A/B 对比与历史曲线留存）：

```bash
# 列出内置 40 套评测集
python3 benchmarks/runner.py --list

# 跑通复杂 PDF 端到端评测（自动入库、切片、VLM 识图、Agent 问答并写入 PostgreSQL 评测历史）
python3 benchmarks/runner.py --suite complex_pdf_financebench_10k,enterprise_haystack_500_xl --mode e2e --label my-baseline
```

</details>

---

## 6 大差异化核心优势

<p align="center">
  <img src="./docs/images/readme/capabilities-cn.svg" alt="01 知识检索与溯源问答：多格式解析、混合重排、原文溯源、部门硬隔离。02 自主干活与文件交付：34 项工具、断网沙箱、人工确认与审批。03 团队文档与三端融合：团队文档、三端群聊、预算熔断。" width="100%">
</p>

### 1. 极致轻量：低配小主机 3 分钟跑起，不依赖 K8s
- 后端采用纯 **Go 1.26** 编译单二进制，静置常驻内存仅 **40 MiB**（8 协程）；完整 6 容器底座（Go 控制面 + React Web + PostgreSQL 17 `pgvector` + RustFS 对象存储 + 多格式文档解析 + 内网 SearXNG）静置总内存仅 **~730 MiB**。
- 一台几百块钱的 **2核4G / 4核8G 云服务器** 或公司闲置 Mac / MiniPC 即可稳定服务 50～100 人团队；实测 80 并发 3,200 请求吞吐 **`2,861.9 req/s`**、0 错误、P99 延迟 `73.6ms`。

### 2. 真省钱黑科技：静态前缀 79% KV 缓存复用 + 超额自动降级
- **静态前缀优先上下文编排**：把跨员工、跨轮次不变的助手指令、技能规范与知识库画像严格锁定在提示词前缀，实测真实工作区跨轮 **KV 缓存命中率高达 79%**（多轮单步最高 **99%**，对外 OpenAI 网关实测 **84.6%**），直接砍掉大头输入 Token 账单。
- **预算熔断与省钱不断工**：可给部门和个人设置月度额度，用量达 **80%** 时可自动平滑降级到更便宜的经济模型继续干活，超额自动熔断并支持员工自助发起提额申请。

### 3. 多模型厂家开箱直连 + 10 大核心接口全链路可插拔
- **不锁任何模型厂家**：管理后台可视化配置 **DeepSeek、通义千问、智谱 GLM、Kimi、豆包、OpenAI、Claude、Gemini、vLLM 及本地 Ollama**，支持对话主备模型自动故障转移，还能用「多模型同题擂台」横向实测速度、成本与质量。
- **全链路 10 大 Go 接口热插拔**：遵循“用市面上最好的开源能力做融合，不好用就一键换掉”的原则——内置 PG17 混合检索不够用可直接外接 **LightRAG / RAGFlow**；文档解析内置 **8 引擎矩阵**（按需切 MinerU / PaddleOCR-VL）；本地 RustFS 一键切换 **阿里云 OSS / 腾讯云 COS / AWS S3 / Cloudflare R2**。

### 4. 让 Agent 真正“干得好、管得住”：通用人工确认 + 循环控制 + 三层上下文引擎
- **通用人工确认门控（Universal HITL）**：像给 AI 装上“银行 U 盾”——不只外部 MCP，连**单个技能（`SKILL.md`）**与**内置写文件/跑脚本工具**都能配置执行前暂停审批；确认卡片直观展示人类可读意图，支持**批准前在线修改工具 JSON 参数**、**批准并本会话免确认**、**拒绝并附修改建议让 AI 重规划**；底层 PostgreSQL 原子 CAS 防并发连点重复执行，同步推送飞书/钉钉/企微交互卡片。
- **可配循环上限与防死循环守卫**：每个助手支持 2～30 轮可视化配置与 3 套中小企业场景预设（合规审慎 / 日常办公 / 深度攻坚）；触达上限先温和收口并弹出「一键继续 +5 轮」，内置规范化 JSON 指纹防死循环守卫与运行中实时纠偏（`⚡ 加快收尾` / `表格汇总`）。
- **三层上下文自愈与无损撤销**：工具大输出头尾截断 + 旧结果微剪枝 + 四段式 `/compact` 结构化压缩 + **一键 `/uncompact` 无损恢复完整原文** + 压缩永不丢失的 **`/pin` 固定会话规则**（Web 与三端 IM 全通），并支持第 34 号工具 **`delegate_subagent`** 委派隔离只读子专家做重度调研，绝不撑爆主会话上下文。

### 5. 飞书 + 钉钉 + 企业微信三端融合 + 网页工作台 + OpenAI 兼容网关
- **飞书 + 钉钉 + 企业微信三端融合 + 内置 MCP Server + OpenAI 兼容网关**：
  - 飞书支持**免公网 IP 真实 WebSocket 长连接**、钉钉支持 **Stream 真实长连接**、企业微信支持自建应用验签回调与群机器人；员工在日常聊天窗里 `@助手` 发文件、查制度、审操作，全部落入同一套企业大脑。
  - **内置部门 RBAC MCP Server（`POST /api/v1/mcp`）**：基于 Streamable HTTP JSON-RPC 2.0，直接向 Cursor、Claude Code、Dify 等外部工具暴露知识库与团队文档检索能力，自动继承密钥部门隔离与审计。
  - 同时提供 Web 工作台（支持语音听写输入、全局搜索 `⌘K` 段落高亮定位、对话任意节点分叉、网页嵌入挂件）与标准 **`/v1/chat/completions` OpenAI 兼容网关**。

### 6. 企业级安全、合规与老板经营驾驶舱开箱即用
- **大脑在外、沙箱在内**：所有数据库密码、API Key、第三方凭据由 Go 控制面 **AES-256-GCM** 加密托管；Python/DuckDB 数据分析与图表/Excel/HTML 报告运行在**完全断网、零密钥的 Docker 隔离沙箱**，闲置自动销毁。
- **一键合规与 ROI 透明**：内置 **ROI 省钱经营驾驶舱**、**7 维 AI 安全合规自检与 A4 PDF 证明**、**防篡改 6 文件合规举证打包 ZIP（`SHA256SUMS.txt`）**、**知识库 × 部门权限矩阵**、**员工离职秒停与资产交接**以及 **零密钥配置快照与一键灾备恢复**。

---

## 3 分钟单机部署

### 硬件配置建议（小白选机参考）

| 团队规模 | 推荐服务器配置 | 6 容器常驻内存 | 说明 |
| --- | --- | --- | --- |
| **1～15 人体验 / 个人工作室** | **2 核 4G**（甚至闲置 Mac / 旧电脑） | ~730 MiB | 调云端 API（如 DeepSeek/千问），丝滑运行 |
| **15～60 人主力团队（推荐）** | **4 核 8G** | ~730–850 MiB | 轻松扛住多人并发问答、文档解析与沙箱出图 |
| **60～100 人满配企业** | **4 核 16G / 8 核 16G** | ~1.0–1.5 GiB | 支持高频并发沙箱数据分析、知识图谱与团队文档 |

### 一键启动步骤

仅需安装 [Docker](https://www.docker.com/)、[Docker Compose](https://docs.docker.com/compose/) 与 [Git](https://git-scm.com/)：

```bash
# 1. 克隆仓库并生成配置文件
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env          # 生产环境请修改 CORPDOCK_MASTER_KEY 并开启登录鉴权

# 2. 构建内置数据处理沙箱镜像（预装 Python / DuckDB / pandas 与中文字体）
docker build -t corpdock/sandbox:latest ./sandbox

# 3. 启动完整 6 容器企业底座（自动执行 21 个数据库迁移与索引构建）
make up
# 或：docker compose up -d --build
```

打开 **[http://localhost:3000](http://localhost:3000)**，点击右上角「设置 → 模型管理」填入任意模型 API Key（如 DeepSeek / 通义千问 / OpenAI）或填入内网 Ollama 地址，即可直接开始使用！

> [!TIP]
> 运行 `make doctor` 可一屏查看中文健康体检（版本、Go 运行态、10 大可插拔驱动、34 项工具、KV 缓存命中率、7 维合规评级、6 维企业就绪度与 6 容器状态）；运行 `make smoke` 可 5 秒完成 **236 项** 零残留全栈与安全自检。

| 服务入口 | 默认地址 | 说明 |
| --- | --- | --- |
| Web 工作台与管理后台 | `http://localhost:3000` | 桌面端与手机端自适应办公工作台 |
| 后端 Go 控制面 API | `http://localhost:8080` | RESTful 控制面与 `/metrics` 指标 |
| OpenAI 兼容 API 网关 | `http://localhost:3000/v1` | 标准 `/v1/models` 与 `/v1/chat/completions`（含 `cached_tokens`） |
| 本地对象存储控制台 | `http://localhost:9001` | RustFS S3 兼容文件管理后台 |

<details>
<summary><b>版本平滑升级与生产安全建议</b></summary>

<br/>

```bash
make backup                   # 1. 升级前一键备份数据库与 SHA-256 校验清单
git pull origin main          # 2. 拉取最新版本
make rebuild                  # 3. 重建 server 与 web 容器（数据库自动平滑迁移）
make doctor                   # 4. 核验健康状态
```

> [!WARNING]
> 对外正式启用前建议：① 优先部署在企业内网或 VPN 保护环境中；② 在 `.env` 替换 32 位随机 `CORPDOCK_MASTER_KEY`；③ 为企业超管设置密码并启用 `CORPDOCK_AUTH_MODE=required`；④ 定期执行 `make backup` 并用 `bash scripts/restore.sh --dry-run <备份目录>` 演练恢复。

</details>

---

## 实机界面展示

> 以下全部为 `v0.1.214`（Ant Design v6 + `@ant-design/x` 全新企业级界面）`1440×900` 真实运行环境实机截图，零 PS 修饰。

### 1. 极简办公工作台：多模型切换 + 四档权限模式（`规划 / 确认 / 智能 / 全权`）

员工打开即用，告别复杂参数界面：支持 `@` 资料/技能、`/` 团队指令、拖入 Excel/PDF/截图提问、内联联网开关、三档深度思考，并可一键切换只读规划（`/plan`）、写入必确认（`/ask`）与智能安全（`/auto`）。

<a href="./docs/images/readme/spotlight-home.webp">
  <img src="./docs/images/readme/spotlight-home.webp" alt="CorpDock v0.1.214 极简办公工作台，支持多模型切换与四档运行权限模式" width="100%">
</a>

### 2. 溯源问答、上下文仪表盘与实测 88% KV 缓存透明透出

制度问答自动带 `[1][2]` 原文出处悬停预览与结构化表格；顶栏实时显示上下文窗口水位并支持一键 `/compact` ↔ `/uncompact`；点击回答右下角 `ⓘ` 即可查看模型、字数消耗、**`⚡ 12,928 tok (88%)` KV 缓存命中**、响应耗时并一键复制 Trace ID。

<a href="./docs/images/readme/spotlight-chat.webp">
  <img src="./docs/images/readme/spotlight-chat.webp" alt="CorpDock 知识溯源问答、上下文水位仪表盘与 88% KV 缓存命中详情浮窗" width="100%">
</a>

### 3. 智能体运行守卫、通用人工确认 (HITL) 与单助手 KV 缓存监控

在「助手管理 → 运行与上下文」中，管理员可一键套用中小企业场景预设（合规审慎 / 日常办公 / 深度攻坚），可视化调节最大循环轮数（2–30 轮）、技能与写入人工确认门控、上下文自动压缩阈值与静态前缀预算预估；在「数据监控」中一屏掌握循环深度、HITL 放行率与 **83% KV 缓存命中率**。

<a href="./docs/images/readme/spotlight-runtime.webp">
  <img src="./docs/images/readme/spotlight-runtime.webp" alt="CorpDock 智能体运行与上下文守卫、3 套中小企业预设与静态前缀预算预估" width="100%">
</a>

<a href="./docs/images/readme/spotlight-runtime-metrics.webp">
  <img src="./docs/images/readme/spotlight-runtime-metrics.webp" alt="CorpDock 单助手循环深度、HITL 审批与 83% KV 缓存命中监控大盘" width="100%">
</a>

### 4. 全链路调用瀑布图（单步 `⚡99%` 缓存徽章）与一键零密钥「会话诊断包」

管理员在「对话追踪与审计」可按慢响应、含人工确认、含子专家委派、含上下文压缩多维筛选，直接查看每一步 LLM 与工具的耗时归因、单步 KV 缓存命中率（`⚡99%` / `⚡79%`），并一键下载自动脱敏的「会话诊断包」或把优质回答固化为标准 FAQ。

<a href="./docs/images/readme/spotlight-traces.webp">
  <img src="./docs/images/readme/spotlight-traces.webp" alt="CorpDock Trace 全链路瀑布图、单步 99% KV 缓存徽章与零密钥会话诊断包" width="100%">
</a>

### 5. 10 大可插拔 Go 驱动实时状态、多模型容灾与团队省钱模拟器

一屏查看当前在线的 **10 大可插拔 Go 驱动**、6 容器健康状态与 PostgreSQL 17 活跃索引（129 个 + HNSW）；在模型中心支持多厂家主备容灾雷达与 5～100 人 SMB 团队月度成本实时测算。

<a href="./docs/images/readme/spotlight-drivers.webp">
  <img src="./docs/images/readme/spotlight-drivers.webp" alt="CorpDock v0.1.214 10 大可插拔 Go 驱动、全栈服务状态与 PostgreSQL 17 实时诊断" width="100%">
</a>

<a href="./docs/images/readme/spotlight-models.webp">
  <img src="./docs/images/readme/spotlight-models.webp" alt="CorpDock 多模型厂家主备容灾雷达与中小企业团队成本估算器" width="100%">
</a>

<details>
<summary><b>查看更多企业治理实机截图（经营驾驶舱 / 权限矩阵 / 合规证明 / 文件中心）</b></summary>

<br/>

#### 企业 AI 经营驾驶舱与 7 维安全合规证明
<a href="./docs/images/readme/spotlight-executive.webp">
  <img src="./docs/images/readme/spotlight-executive.webp" alt="CorpDock 企业 AI 经营驾驶舱与省钱 ROI" width="100%">
</a>
<a href="./docs/images/readme/spotlight-compliance.webp">
  <img src="./docs/images/readme/spotlight-compliance.webp" alt="CorpDock 7 维 AI 安全合规自检与 A4 PDF 证明" width="100%">
</a>

#### 知识库 × 部门权限矩阵与文件中心（一键归档知识库）
<a href="./docs/images/readme/spotlight-kb-matrix.webp">
  <img src="./docs/images/readme/spotlight-kb-matrix.webp" alt="CorpDock 知识库与部门 RBAC 权限审计矩阵" width="100%">
</a>
<a href="./docs/images/readme/spotlight-files.webp">
  <img src="./docs/images/readme/spotlight-files.webp" alt="CorpDock 文件中心多格式在线预览与一键入知识库" width="100%">
</a>

</details>

---

## 多模型支持与 10 接口可插拔架构

### 原生支持主流模型厂家（一个后台自由组合，支持主备容灾）

| 模型类别 | 支持厂家与协议 | 企业典型用法 |
| --- | --- | --- |
| **国产高性价比主力** | **DeepSeek（V4/V3/R1）**、**通义千问（Qwen）**、**智谱 GLM**、**Kimi（Moonshot）**、**豆包（火山方舟）**、**混元 / 文心** | 搭配 79% KV 缓存，50 人团队主力日常办公极低成本 |
| **海外旗舰模型** | **OpenAI（GPT-4.1 / GPT-4o / o3）**、**Anthropic Claude（OpenAI 兼容网关）**、**Google Gemini** | 复杂研发分析、英文合同与高精度推理 |
| **100% 断网本地私有模型** | **Ollama**、**vLLM**、**LM Studio**、**LocalAI** | 财务/军工/涉密内网零外发部署 |
| **多模态与检索专用** | **Embedding 向量模型**、**VLM 视觉识图模型**、**Rerank 精排 API**、**Whisper 语音转写** | PDF 图表识图、跨模态检索与高精度重排 |

### 10 大 Go 接口全链路可插拔（`server/internal/core/interfaces.go`）

```mermaid
flowchart TD
    subgraph Ingress["四端统一入口"]
        Web["React 19 桌面/移动工作台 & 网页挂件"]
        IM["飞书 (长连接) · 钉钉 (Stream) · 企业微信"]
        OAI["OpenAI 兼容网关 (/v1/chat/completions)"]
    end

    subgraph ControlPlane["CorpDock 企业控制面 (Go 1.26 · 静置仅 40 MiB)"]
        Gov["三级 RBAC · 部门硬隔离 · AES-256 凭据库 · 预算降级/熔断 · 原子 CAS 审批"]
        Engine["自主智能体引擎 (CloudWeGo Eino · 34 项工具 · HITL · 循环守卫 · 三层上下文 · 子专家)"]
        Obs["SSE 流式交互 · 全链路瀑布追踪 · 离线回归评测 · Prometheus 指标"]
    end

    subgraph DataPlane["轻量 6 容器底座 & 10 接口热插拔扩展"]
        PG["PostgreSQL 17 + pgvector (混合检索/图谱) ⇄ 可换 LightRAG / RAGFlow"]
        SB["Docker 断网零密钥沙箱 (Python / DuckDB) ⇄ 可换 E2B / 远端沙箱"]
        S3["RustFS 本地 S3 存储 ⇄ 一键迁阿里云 OSS / 腾讯云 COS / AWS S3"]
        Parser["8 引擎文档解析服务 (gRPC) + 内网 SearXNG 联网搜索"]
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

| 可插拔 Go 接口 | 默认内置实现（开箱零依赖） | 进阶可无缝替换方案 | 解决什么问题 |
| --- | --- | --- | --- |
| `AgentEngine` | **CloudWeGo Eino（34 项工具并发）** | 自定义规划引擎 / ACP | 多步自主循环、通用 HITL、三层上下文、子专家委派 |
| `SandboxRuntime` | **Docker 断网容器（DuckDB + Python）** | E2B / 远端隔离容器 | 跑脚本、出 Excel/PDF/HTML 图表、闲置自动回收 |
| `KnowledgeEngine` | **PG17 pgvector + pg_trgm + 2-Hop 图谱** | **LightRAG / RAGFlow** | 部门权限硬隔离、混合语义检索与知识图谱推理 |
| `ChunkingStrategy` | **自适应父子分层分块** | 自定义语义分块器 | 表格防截断、标题路径上下文前缀增强 |
| `Reranker` | **三模复合精排（API / LLM / 本地）** | BGE-Reranker / Jina / 百炼 | 检索精排与自适应相关度过滤 |
| `DocParser` | **独立 gRPC 多引擎文档解析（8 引擎）** | **MinerU / PaddleOCR-VL** | PDF / Word / Excel / PPT / 扫描件高精度解析 |
| `MultimodalProcessor` | **OpenAI 兼容 VLM 识图 + Whisper** | Qwen-VL / 本地语音模型 | 文档内嵌图表理解与音视频转写 |
| `ObjectStore` | **RustFS（Apache-2.0 本地 S3）** | **阿里云 OSS / 腾讯云 COS / AWS S3 / R2** | 原件归档、产物托管与跨云一键迁移 |
| `EmbeddingProvider` | **OpenAI 兼容向量模型（带 LRU 缓存）** | **Ollama / vLLM 本地向量** | 按知识库独立配置向量模型与维度 |
| `ChannelAdapter` | **Web + 飞书 / 钉钉 / 企业微信** | Slack / Telegram / 网页挂件 | 跨 IM 统一账号映射、群上下文与交互审批卡片 |

---

## 最新版本与全栈工程质量基线

- **最新特性**：内置部门 RBAC **MCP Server（`/api/v1/mcp`）**、**5 档执行模式**（`问答 / 规划 / 确认 / 智能 / 全权`）、**零停机原子重解析**、**对话附件免沙箱直读**、**语音听写输入**、**`⌘K` 段落高亮直达**与 **40 套内置开源基准评测中心**（详见 [`CHANGELOG.md`](./CHANGELOG.md)）
- **自动化测试**：Go 全包 `gofmt + go vet + go test -race -count=1` 全绿 + **143 / 143** 前端原生单测全绿 + **236 / 236** 零残留 E2E 安全冒烟 PASS（`4.59s`）
- **高并发、安全与资源实测**：80 并发 3,200 请求压测 **`2,861.9 req/s`**、`0 / 3,200` 错、`P50 25.0ms / P99 73.6ms`；30 路并发检索 **37.6 QPS**、16 并发浸泡 **246/246 全绿（0 panic）**；部门 KB IDOR **17/17 零越权**；6 容器静置总内存仅 **`730.1 MiB`**；PG17 **129+ 活跃索引 + HNSW** 就绪；`backup.sh` + `restore.sh --dry-run` 校验 **263 个数据库对象**完整无损。

<details>
<summary><b>OpenAI 兼容 API 网关调用示例（支持 Cursor / Dify / n8n / Python SDK）</b></summary>

<br/>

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

网关自动继承该密钥所属部门的 RBAC 权限、月度限额、审计留痕与 79%+ KV 缓存复用（响应体标准返回 `usage.prompt_tokens_details.cached_tokens`）。

</details>

---

## 文档与开发

| 文档入口 | 内容说明 |
| --- | --- |
| [架构设计](./ARCHITECTURE.md) | 系统分层、数据流向、性能压测与安全隔离边界 |
| [生产部署与灾备](./docs/DEPLOYMENT.md) | 环境变量说明、生产安全加固、一键备份与恢复干跑 |
| [内置工具手册](./docs/TOOLS.md) | 34 项内置工具参数说明、风险级别、并发与 HITL 策略 |
| [API 参考文档](./docs/API.md) | REST API 端点清单、鉴权方式与运行态接口示例 |
| [可插拔驱动开发](./docs/PLUGINS.md) | 如何扩展自定义解析器、检索库、存储或 IM 通道 |
| [版本更新日志](./CHANGELOG.md) | `v0.1.1` → `v0.1.214` 完整演进记录 |

### 本地源码热重载开发

```bash
# 1. 启动数据库、对象存储、文档解析与联网搜索基础容器
docker compose up -d postgres rustfs docreader searxng

# 2. 启动 Go 1.26 后端（监听 :8080）
cd server && go run ./cmd/corpdock

# 3. 启动 React 19 前端（热更新并自动代理 API）
cd web && npm install && npm run dev
```

常用工程命令：

```bash
make test       # 后端 gofmt + go vet + 全包 -race 单测 + 前端 131 项单测
make build-web  # TypeScript 类型校验与前端生产构建
make doctor     # 中文 6 维就绪度、KV 缓存效率、7 维合规与 6 容器体检
make smoke      # 236 项零残留端到端与安全冒烟回归
make backup     # 一键导出 PG17 灾备包与 SHA-256 校验清单
```

### 贡献指南

欢迎通过 [Issue](https://github.com/corpdock-ai/corpdock/issues) 提交建议与问题，或直接发起 Pull Request 共建社区（提交遵循 [Conventional Commits](https://www.conventionalcommits.org/)，PR 前请本地运行 `make test && make build-web`）。

---

## corpdock-ai 开源生态

- **[CorpDock（企坞）](https://github.com/corpdock-ai/corpdock)** — 面向中小企业的轻量开源企业级 AI Agent 办公工作台（`Go 1.26` · `React 19` · `pgvector` · 断网容器沙箱 · 飞书/钉钉/企微三端融合）
- **[DockBridge（坞桥）](https://github.com/corpdock-ai/dockbridge)** — 100% 开源零 Hook 企业微信自托管无障碍 IM 网关（原生 `Kotlin` · `Go` WebSocket Hub · 多模态 Agent 桥接）
- **[tencent-fde-tccp-prep](https://github.com/corpdock-ai/tencent-fde-tccp-prep)** — 腾讯云人工智能前沿部署工程师（FDE / TCCP）开源刷题与模拟考试系统（800 题全开源 · Docker 一键部署）

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源，企业与个人均可自由私有化部署、二次开发及商业使用。
