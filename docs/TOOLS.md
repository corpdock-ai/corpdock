# CorpDock v0.1.205 纯右路 Agentic RAG 工具全清单（34 内置工具 + 动态 MCP）

CorpDock 坚持**纯右路自主 Agent（CloudWeGo Eino ReAct 循环）**架构：不维护割裂的“静态问答流”，而是把企业知识库、图谱、Living Wiki、长期记忆、联网搜索、断网沙箱 SQL 数据分析、离线 Semble 代码检索与企业 MCP 连接器统一拆分为细粒度工具，由大模型按任务自主规划、多轮组合调用（**只读工具批处理自动并发提速**，查询向量内置 **512 条 / 15m TTL Singleflight 缓存**带来 `14.9x` 并发吞吐提升），并受**按智能体粒度的工具白名单**、**部门级 SQL 硬隔离**与**断网容器 2 MiB/流输出防 OOM + 50 MiB 上传上限 + 符号链接逃逸拦截**多重约束。

> 管理员可在「智能体 → Agent 配置 → 内置工具」中为每个智能体单独勾选允许使用的工具，或一键套用模板（`全量放行` / `纯合规只读问答` / `沙箱数据分析`）；前端 `GET /api/v1/tools/catalog` 实时输出完整工具元数据。

---

## 一、知识库检索与图谱（6 个只读工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `kb_search` | 知识库混合检索 | 只读 | pgvector 1024d 语义 + pg_trgm 中文关键词 + RRF/MMR + 父子分块还原 + HyDE + 3 模复合 Rerank（`remote/llm/local`）+ FAQ 1.25x / Wiki 1.3x 加权 |
| `kb_graph_query` | 2-Hop 图谱推理 | 只读 | PostgreSQL 17 `WITH RECURSIVE` 2-Hop 多跳关系遍历（或外接 HKUDS/LightRAG），适合“谁审批→什么额度→关联哪份制度”类跨文档推理 |
| `kb_list_docs` | 知识库文档目录 | 只读 | 列出当前员工部门及智能体授权范围内的文档清单、TOC 目录结构与自动摘要 |
| `kb_read_doc` | 文档全文精读 | 只读 | 按 `doc_id` 分页读取完整原文条款，适合全文总结或跨文档条款逐条比对 |
| `kb_grep_chunks` | 原文精准匹配 | 只读 | 类似 `grep` 按合同号、税号、SKU、错误码或精确金额字面匹配切片，弥补纯语义检索漏召回 |
| `kb_chunk_snippet` | 切片上下窗口精读 | 只读 | 支持 `chunk_id` 或 `doc_id + chunk_index` 双模定位，展开目标切片前后 `±1..4` 条连续上下文，避免跨段/跨表割裂 |

## 二、长期记忆与历史会话（3 个工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `memory_search` | 长期记忆召回 | 只读 | 按关键词或分类检索当前员工跨会话沉淀的工作偏好、岗位画像与历史事实 |
| `memory_save` | 长期记忆写入 | 写入 | 将员工长期偏好（如汇报模板、关注指标）持久化至 `user_memories`，后续对话自动复用 |
| `search_conversations` | 历史会话检索 | 只读 | 跨历史会话检索此前讨论过的业务方案、数据结论与决策背景 |

## 三、企业 Living Wiki（6 个工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `wiki_list_spaces` | 列出 Wiki 空间与目录 | 只读 | 列出当前部门有权访问的企业 Living Wiki 空间及核心页面 `slug`/`title`/版本号清单 |
| `wiki_search` | 企业 Wiki 检索 | 只读 | 检索部门授权的知识库活文档 Wiki 与私有代码仓 Semble DeepWiki 页面 |
| `wiki_read_page` | Wiki 页面精读 | 只读 | 读取指定 Wiki 页面的完整 Markdown 正文与 Mermaid 架构图 |
| `wiki_write_page` | Wiki 活文档写入 | 写入 | 由 Agent 自动新建或整页修订企业 Wiki 页面（自动提取 `[[双向链接]]` 并留存不可篡改历史快照 `wiki_revisions`） |
| `wiki_replace_text` | Wiki 精准局部修订 | 写入 | 对已有 Wiki 页面执行精确搜索替换并输出 Unified Diff，自动更新 `outbound_links` 与 `wiki_revisions` 快照 |
| `wiki_rename_page` | Wiki 重命名与断链自愈 | 写入 | 重命名 Wiki 页面标题或 `slug`，自动同步改写同空间关联页的 `[[双向链接]]` 并留存不可篡改历史快照 |

## 四、企业受控联网与网页浏览（3 个工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `web_search` | 互联网实时搜索 | 只读 | 通过可插拔驱动（默认内网自部署 `SearXNG` / `博查 Bocha` / `Tavily` / `Brave` / `DuckDuckGo`）检索公开信息，受域名黑名单与企业总开关管控 |
| `web_fetch` | 网页正文抓取 | 只读 | 经受控 Go 控制面抓取公开网页并清洗为 Markdown（支持长页面 `offset` 分页续读，**强制拦截内网 IP / localhost / 云元数据 SSRF**） |
| `browser_browse` | 受控浏览器浏览 | 只读 | SSRF 安全受控网页渲染与结构化 DOM/表格/链接提取（可选通过 `docker-compose.browser.yml` 挂接无头 Chromium CDP 边车） |

## 五、断网沙箱、企业只读 SQL、DuckDB 数据分析、产物精读与离线 Semble 代码检索（12 个工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `database_query` | 企业只读数据库查询 (SQL) | 只读 | 按部门 RBAC + 表白名单安全查询管理员托管的外部 PostgreSQL 业务库（AES-256-GCM 密文 DSN、单语句防注入校验 + PG 内核级 `READ ONLY` 事务，支持 `list_sources`/`schema`/`query`） |
| `data_schema` | 表格免 SQL 快速体检 | 只读 | 免写 SQL 一键探测 CSV（自动识别 UTF-8/GBK）、多工作表 Excel、Parquet、JSON 的编码、列名、空值率、极值与 3 行样例 |
| `data_analysis` | DuckDB SQL 数据分析 | 沙箱执行 | 在 `--network=none` 隔离容器中用真 **DuckDB** 向量化 SQL 引擎分析 CSV（自动识别 UTF-8/GBK 中文编码）、多工作表 Excel、Parquet 与 JSON（支持只读 `SELECT / WITH / SUMMARIZE / DESCRIBE`） |
| `read_artifact` | 持久化产物分页精读 | 只读 | 跨容器生命周期直接从对象存储（RustFS/S3）分页阅读当前会话生成的 Markdown/HTML/CSV/JSON/脚本产物（自动拒绝二进制文件并给出引导） |
| `sandbox_bash` | 隔离沙箱命令执行 | 沙箱执行 | 运行 Python 3.12（预装 `duckdb/pandas/openpyxl/matplotlib+文泉驿中文字体/docx/pptx/semble`）生成高清中文图表与可下载交付物 |
| `sandbox_write_file` | 沙箱文件写入 | 写入 | 向 `/workspace/` 写入全新分析脚本、Markdown 或可视化 HTML 报告 |
| `sandbox_edit_file` | 沙箱精准局部编辑 | 写入 | 对已有沙箱脚本/报告执行精确搜索替换（唯一性防歧义校验 + 返回 Diff + 保护 `uploads/` 只读），省 Token 防截断 |
| `sandbox_read_file` | 沙箱文件读取 | 只读 | 读取上传的附件、脚本日志或中间文件 |
| `sandbox_ls` | 沙箱目录树巡检 | 只读 | 列出 `/workspace/` 下 `uploads/`、`outputs/` 与脚本清单及文件大小 |
| `sandbox_list_outputs` | 沙箱产物清单 | 只读 | 列出 `/workspace/outputs/` 中待同步归档至 RustFS/S3 的最终交付文件 |
| `sandbox_code_search` | Semble 语义代码搜索 | 只读 | 离线运行 MinishLab `semble`（Model2Vec + BM25 + Tree-Sitter），在断网容器内精准定位函数与行号，比整文件读取省 90%+ Token |
| `sandbox_find_related` | Semble 关联代码查找 | 只读 | 按 `file_path + line` 追溯上下游调用方与同模式实现，适合代码审查与重构影响面评估 |

## 六、任务规划、澄清追问、隔离只读子专家与企业技能（4 个工具）

| 工具名 | 中文名称 | 风险级别 | 核心能力与触发场景 |
| --- | --- | --- | --- |
| `todo_write` | 结构化任务规划 | 写入 | 为复杂多步任务拆解进度清单，并在前端对话流顶部渲染固定进度条（支持一键复制 Markdown 清单） |
| `ask_user` | 结构化澄清追问 | 只读 | 需求存在歧义时向用户弹出带快捷选项按钮的确认卡片，避免盲猜返工 |
| `skill_read_file` | 企业技能包读取 | 只读（可配 HITL） | 按需读取挂载到 `/workspace/skills/<slug>/` 的多文件 `SKILL.md`、规范手册与脚本；若技能开启 `require_approval=true`，调用前强制暂停等待人工确认 |
| `delegate_subagent` | 隔离只读子专家委派 | 只读 | 派生独立上下文窗口（最多 6 步、深度=1 防递归、严格只读工具白名单）完成多文档对比、长表核验或代码深查，仅将精炼结论与证据回传主会话，不污染主上下文窗口，并在 `Traces` 记录独立 `SUBAGENT` Span |

## 七、动态企业 MCP 工具（`mcp__<connector>__<tool>`）

- 所有已挂载且通过策略引擎校验（`屏蔽 > 限定交集 > 可见范围`）的外部 Streamable HTTP MCP 工具均自动注册进 Eino 工具列表；
- 凭据托管在 Go 控制面 AES-256-GCM 保险库，**零密钥进入沙箱**；
- 标记为高危写入的 MCP 工具、开启「执行前需人工确认」的 `SKILL.md` 技能与处于「写入确认」模式的内置变更工具均统一触发 **Universal HITL 人工确认卡片**，支持批准前在线修改工具 JSON 参数、本会话免确认或拒绝附指导意见，后台以 PostgreSQL 原子 CAS 防重入执行并写入审计日志。
