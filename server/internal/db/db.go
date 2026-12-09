package db

import (
	"context"
	_ "embed"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/001_init.sql
var initSQL string

//go:embed migrations/002_wma_parity.sql
var paritySQL string

//go:embed migrations/003_real_runtime_billing_mcp.sql
var v3SQL string

//go:embed migrations/004_enterprise_rag_v4.sql
var v4SQL string

type Store struct {
	Pool *pgxpool.Pool
}

func Connect(ctx context.Context, dsn string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 15
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pgx pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	s := &Store{Pool: pool}
	if err := s.Migrate(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	if err := s.SeedDefaults(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() {
	if s != nil && s.Pool != nil {
		s.Pool.Close()
	}
}

func (s *Store) Migrate(ctx context.Context) error {
	if _, err := s.Pool.Exec(ctx, initSQL); err != nil {
		return fmt.Errorf("run 001_init.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, paritySQL); err != nil {
		return fmt.Errorf("run 002_wma_parity.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v3SQL); err != nil {
		return fmt.Errorf("run 003_real_runtime_billing_mcp.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v4SQL); err != nil {
		return fmt.Errorf("run 004_enterprise_rag_v4.sql migration: %w", err)
	}
	return nil
}

// SeedDefaults inserts idempotent starter enterprise departments, users, agents, skills, KBs, and module settings.
func (s *Store) SeedDefaults(ctx context.Context) error {
	stmts := []string{
		`INSERT INTO departments (id, name, parent_id) VALUES
			('dept-root', '总公司（全员）', NULL),
			('dept-eng', '研发与技术部', 'dept-root'),
			('dept-sales', '销售与增长部', 'dept-root'),
			('dept-fin', '财务与行政部', 'dept-root')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO users (id, username, display_name, email, department_id, role, status, monthly_budget_usd, used_budget_usd) VALUES
			('user-admin', 'leo', 'Leo (企业超管)', 'leo@corpdock.local', 'dept-root', 'super_admin', 'active', 100.0, 2.35),
			('user-sales1', 'zhangsan', '张三 (销售经理)', 'zhangsan@corpdock.local', 'dept-sales', 'dept_admin', 'active', 30.0, 6.80),
			('user-fin1', 'lisi', '李四 (财务主管)', 'lisi@corpdock.local', 'dept-fin', 'member', 'active', 25.0, 4.10)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO user_im_bindings (id, user_id, platform, external_user_id, external_tenant_id) VALUES
			('bind-1', 'user-admin', 'feishu', 'ou_demo_leo_feishu', 'tenant_corpdock'),
			('bind-2', 'user-admin', 'dingtalk', 'staff_demo_leo_dt', 'corp_corpdock'),
			('bind-3', 'user-admin', 'wecom', 'wo_demo_leo_wecom', 'ww_corpdock')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO model_providers (id, name, provider_type, base_url, api_key_encrypted, model_id, is_default, allowed_dept_ids, enabled) VALUES
			('model-deepseek', 'DeepSeek Chat (企业默认 BYOK)', 'openai_compat', 'https://api.deepseek.com/v1', '', 'deepseek-chat', TRUE, ARRAY['dept-root'], TRUE),
			('model-qwen', '通义千问 Qwen-Max (阿里云百炼)', 'openai_compat', 'https://dashscope.aliyuncs.com/compatible-mode/v1', '', 'qwen-max', FALSE, ARRAY['dept-root'], TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO skills (id, slug, name, category, version, description, content_md, policy_mode, allowed_dept_ids, enabled) VALUES
			('skill-excel-report', 'excel-data-report', 'Excel 数据清洗与可视化报告', '数据分析', 'v1.0.0',
			 '读取 /workspace/uploads/ 中的 Excel/CSV，使用 pandas 统计核心指标并输出美观的 HTML 报告与 Excel 汇总表到 /workspace/outputs/。',
			 E'# Skill: Excel 数据清洗与可视化报告\n\n## 执行步骤\n1. 使用 sandbox_bash 检查 /workspace/uploads/ 下的文件结构\n2. 编写 Python 脚本（pandas + openpyxl + matplotlib）完成清洗与汇总\n3. 将生成的可视化 HTML 报告和汇总 Excel 写入 /workspace/outputs/\n4. 调用 sandbox_list_outputs 确认产物并汇报核心业务结论。',
			 'default_allow', ARRAY['dept-root'], TRUE),
			('skill-policy-qa', 'enterprise-policy-qa', '企业制度精准问答与引用溯源', '行政人事', 'v1.0.0',
			 '先调用 kb_search 按当前员工所属部门检索企业制度知识库，严格基于原文回答并标注文档来源。',
			 E'# Skill: 企业制度精准问答\n\n## 约束\n- 严禁凭空编造报销额度、假期天数与审批流程\n- 必须先调用 kb_search 检索企业知识库\n- 回答末尾必须标注引用文档名与原文条款。',
			 'default_allow', ARRAY['dept-root'], TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO knowledge_bases (id, name, description, allowed_dept_ids, parser_driver, embedding_driver, embedding_model, embedding_dimensions) VALUES
			('kb-company', '公司通用制度与员工手册', '面向全员开放的考勤、差旅报销、采购审批等规章制度。', ARRAY['dept-root'], 'markitdown', 'openai-compat', 'BAAI/bge-m3', 1024),
			('kb-finance', '财务报销与合规内控库（仅财务部）', '财务部专属税务合规与对账规范，其他部门无权检索。', ARRAY['dept-fin'], 'markitdown', 'openai-compat', 'BAAI/bge-m3', 1024)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, chunk_count, status) VALUES
			('doc-reimburse', 'kb-company', '2026差旅与日常报销制度.md',
			 E'# 2026 差旅与日常报销制度\n\n## 1. 住宿标准\n一线城市（北上广深）住宿标准上限 550 元/晚；新一线及二线城市上限 400 元/晚。\n\n## 2. 交通与餐补\n高铁限二等座，飞机限经济舱；出差餐补统一按 100 元/天随单发放，无需发票。\n\n## 3. 审批权限\n单笔 2000 元以下由直属部门主管审批；2000 元及以上需财务主管复核并由总经理审批。',
			 'markitdown', 3, 'indexed')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content) VALUES
			('chk-1', 'kb-company', 'doc-reimburse', 0, '【2026差旅与日常报销制度 - 住宿标准】一线城市（北上广深）住宿标准上限 550 元/晚；新一线及二线城市上限 400 元/晚。'),
			('chk-2', 'kb-company', 'doc-reimburse', 1, '【2026差旅与日常报销制度 - 交通与餐补】高铁限二等座，飞机限经济舱；出差餐补统一按 100 元/天随单发放，无需发票。'),
			('chk-3', 'kb-company', 'doc-reimburse', 2, '【2026差旅与日常报销制度 - 审批权限】单笔 2000 元以下由直属部门主管审批；2000 元及以上需财务主管复核并由总经理审批。')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO connectors (id, slug, name, description, transport, endpoint_url, tool_allowlist, require_approval_tools, enabled) VALUES
			('conn-erp-demo', 'enterprise_erp_mcp', '企业 ERP / 库存 MCP 网关（示例）', '通过标准 MCP 协议安全查询库存与订单，改价/出库等写操作强制触发主管审批卡片。', 'streamable_http', 'http://localhost:9090/mcp', '["query_inventory","list_orders","update_price"]'::jsonb, '["update_price"]'::jsonb, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO agents (id, slug, name, avatar, description, welcome_message, starter_prompts, model_provider_id, system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy, version, allowed_dept_ids, enabled) VALUES
			('agent-analyst', 'enterprise-data-analyst', '企业数据分析与交付专家', 'chart',
			 '在隔离 Docker 沙箱中自动编写并运行 Python 脚本，完成数据清洗、图表绘制与 HTML/Excel/PPT 报告交付。',
			 '你好！我是 CorpDock 企业数据分析专家。把数据需求或表格发给我，我会在隔离沙箱中写代码跑完，并把最终报告文件直接交给你。',
			 '["在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告","查询公司 2026 年北京出差住宿和餐补报销标准","帮我列出当前沙箱环境里预装了哪些 Python 数据分析库"]'::jsonb,
			 'model-deepseek',
			 '你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用 sandbox_bash、sandbox_write_file、sandbox_list_outputs 与 kb_search 工具，直接交付可执行验证的真实文件产物（写入 /workspace/outputs/），不要只给空洞建议。回答简洁专业、先给结论再列步骤。',
			 ARRAY['skill-excel-report', 'skill-policy-qa'], ARRAY['conn-erp-demo'], ARRAY['kb-company'],
			 '["web","feishu","dingtalk","wecom"]'::jsonb, TRUE, 'none', 'v1.0.0', ARRAY['dept-root'], TRUE),
			('agent-hr-policy', 'enterprise-policy-copilot', '企业制度与合规助手', 'shield',
			 '基于 PostgreSQL pgvector 部门隔离知识库，精准解答公司报销、考勤、采购规范并附带出处引用。',
			 '你好！我是企业制度与合规助手。请直接向我提问公司报销、考勤或审批流程，我会严格基于授权知识库作答。',
			 '["北京出差住酒店上限是多少钱？餐补怎么算？","单笔 3500 元的采购报销需要谁审批？"]'::jsonb,
			 'model-deepseek',
			 '你是企业制度与合规专家。回答前必须先调用 kb_search 工具检索企业知识库，严格依据检索到的原文条款作答并标注出处。',
			 ARRAY['skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
			 '["web","feishu","dingtalk","wecom"]'::jsonb, FALSE, 'none', 'v1.0.0', ARRAY['dept-root'], TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO channel_configs (id, platform, name, mode, app_id, default_agent_id, enabled, status) VALUES
			('ch-feishu', 'feishu', '飞书企业自建应用', 'larkws_long_conn', '', 'agent-analyst', FALSE, 'unconfigured'),
			('ch-dingtalk', 'dingtalk', '钉钉企业自建应用', 'stream_long_conn', '', 'agent-analyst', FALSE, 'unconfigured'),
			('ch-wecom', 'wecom', '企业微信智能机器人', 'aibot_ws_long_conn', '', 'agent-analyst', FALSE, 'unconfigured')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO automation_tasks (id, name, agent_id, cron_expr, prompt, push_channels, enabled, last_status) VALUES
			('auto-daily-brief', '工作日 09:00 销售日报自动汇总', 'agent-analyst', '0 9 * * 1-5', '汇总昨日销售数据并生成精简晨报推送至管理群。', '["web","feishu","dingtalk","wecom"]'::jsonb, TRUE, 'scheduled')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO system_settings (key, value) VALUES
			('pluggable_modules', '{
				"agent_engine": {"active": "eino", "options": ["eino", "adk-go", "acp"]},
				"sandbox_runtime": {"active": "docker", "image": "corpdock/sandbox:latest", "cpu_limit": 0.5, "memory_mb": 512, "idle_minutes": 15, "options": ["docker", "opensandbox", "e2b", "microsandbox"]},
				"knowledge_engine": {"active": "pgvector", "options": ["pgvector", "lightrag", "ragflow"]},
				"doc_parser": {"active": "markitdown", "endpoint": "", "options": ["markitdown", "mineru", "docling"]},
				"embedding_provider": {"active": "openai-compat", "base_url": "https://api.siliconflow.cn/v1", "model": "BAAI/bge-m3", "dimensions": 1024, "options": ["openai-compat", "ollama", "vllm"]}
			}'::jsonb)
		 ON CONFLICT (key) DO NOTHING`,

		`UPDATE agents SET avatar_color='#2563EB' WHERE id='agent-analyst'`,
		`UPDATE agents SET avatar_color='#0EA5E9' WHERE id='agent-hr-policy'`,

		`INSERT INTO agent_versions (id, agent_id, version_tag, traffic_weight, description, model_provider_id, system_prompt, welcome_message, starter_prompts, skill_ids, connector_ids, kb_ids, manifest, published_by) VALUES
			('ver-analyst-v2', 'agent-analyst', 'V2.0', 100, '接入隔离 Docker 沙箱与 Excel/HTML 双产物交付，优化工具调用准确率', 'model-deepseek',
			 '你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用 sandbox_bash、sandbox_write_file、sandbox_list_outputs 与 kb_search 工具，直接交付可执行验证的真实文件产物（写入 /workspace/outputs/），不要只给空洞建议。回答简洁专业、先给结论再列步骤。',
			 '你好！我是 CorpDock 企业数据分析专家。把数据需求或表格发给我，我会在隔离沙箱中写代码跑完，并把最终报告文件直接交给你。',
			 '["在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告","查询公司 2026 年北京出差住宿和餐补报销标准","帮我列出当前沙箱环境里预装了哪些 Python 数据分析库"]'::jsonb,
			 ARRAY['skill-excel-report', 'skill-policy-qa'], ARRAY['conn-erp-demo'], ARRAY['kb-company'],
			 '{"version":"2.0","system_prompt":"CorpDock 企业数据分析专家","skills":[{"type":"skill","id":"skill-excel-report","version":"v1.0.0"}],"mcp_servers":[{"id":"conn-erp-demo"}]}'::jsonb,
			 'Leo (企业超管)'),
			('ver-analyst-v1', 'agent-analyst', 'V1.0', 0, '初始版本，支持基础数据分析问答与报表建议', 'model-deepseek',
			 '你是企业数据分析助手，帮助团队解读销售报表。',
			 '你好！请问需要分析什么数据？',
			 '["帮我分析本月销售趋势"]'::jsonb,
			 ARRAY['skill-excel-report'], ARRAY[]::TEXT[], ARRAY['kb-company'],
			 '{"version":"2.0","system_prompt":"初始版本","skills":[{"type":"skill","id":"skill-excel-report","version":"v1.0.0"}]}'::jsonb,
			 'Leo (企业超管)'),
			('ver-hr-v1', 'agent-hr-policy', 'V1.0', 100, '初始发布版本，绑定公司通用制度与员工手册 RAG 知识库', 'model-deepseek',
			 '你是企业制度与合规专家。回答前必须先调用 kb_search 工具检索企业知识库，严格依据检索到的原文条款作答并标注出处。',
			 '你好！我是企业制度与合规助手。请直接向我提问公司报销、考勤或审批流程。',
			 '["北京出差住酒店上限是多少钱？餐补怎么算？","单笔 3500 元的采购报销需要谁审批？"]'::jsonb,
			 ARRAY['skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
			 '{"version":"2.0","system_prompt":"企业制度与合规专家","skills":[{"type":"skill","id":"skill-policy-qa","version":"v1.0.0"}]}'::jsonb,
			 'Leo (企业超管)')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO sessions (id, agent_id, user_id, channel, title, status) VALUES
			('sess-seed-policy', 'agent-hr-policy', 'user-sales1', 'feishu', '查询北京出差住宿和餐补报销标准', 'active')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO traces (id, session_id, agent_id, user_id, channel, input_text, output_text, status, duration_ms, first_token_ms, tokens_used, cost_credits, spans, created_at) VALUES
			('trc-seed-001', 'sess-seed-policy', 'agent-hr-policy', 'user-sales1', 'feishu',
			 '从知识库查一下北京出差住宿和餐补的报销标准',
			 '一线城市（北上广深）住宿标准上限 550 元/晚；出差餐补统一按 100 元/天随单发放，无需发票。来源：《2026差旅与日常报销制度.md》',
			 'success', 2480, 620, 1420, 0.42,
			 '[{"id":"sp-1","kind":"USER","name":"current_input","start_ms":0,"duration_ms":2,"status":"ok","input":"从知识库查一下北京出差住宿和餐补的报销标准","output":""},{"id":"sp-2","kind":"SYSTEM","name":"prompt.0","start_ms":2,"duration_ms":3,"status":"ok","input":"你是企业制度与合规专家。回答前必须先调用 kb_search 工具检索企业知识库...","output":""},{"id":"sp-3","kind":"LLM","name":"eino.plan","start_ms":5,"duration_ms":615,"status":"ok","input":"决定调用 kb_search 检索差旅报销条款","output":"tool_call: kb_search(query=北京出差住宿标准)"},{"id":"sp-4","kind":"TOOL","name":"kb_search","start_ms":620,"duration_ms":180,"status":"ok","input":"{\"query\":\"北京出差住宿标准\",\"departments\":[\"dept-root\",\"dept-sales\"]}","output":"命中 2 条授权制度片段：一线城市住宿上限 550 元/晚，餐补 100 元/天"},{"id":"sp-5","kind":"LLM","name":"eino.synthesize","start_ms":800,"duration_ms":1680,"status":"ok","input":"基于 2 条原文片段生成带引用的精准回复","output":"一线城市（北上广深）住宿标准上限 550 元/晚；出差餐补统一按 100 元/天随单发放。"}]'::jsonb,
			 NOW() - INTERVAL '25 minutes')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO enterprise_wallets (id, name, balance_credits, total_recharged_credits, total_consumed_credits, credits_per_usd, low_balance_alert) VALUES
			('wallet-default', '企业主积分池（1 USD = 1000 积分）', 10000.0, 10000.0, 0.0, 1000.0, 500.0)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO billing_ledger (id, wallet_id, tx_type, user_id, department_id, credits_delta, balance_after, note) VALUES
			('led-init-001', 'wallet-default', 'recharge', 'user-admin', 'dept-root', 10000.0, 10000.0, '初始化企业试用积分包（10,000 积分 = $10.00）')
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO connectors (id, slug, name, description, transport, endpoint_url, tool_allowlist, require_approval_tools, enabled) VALUES
			('conn-deepwiki', 'deepwiki', 'DeepWiki 公开代码库知识 MCP（免鉴权真连）', '官方公开 Streamable HTTP MCP 服务，可实时检索任意 GitHub 开源仓库（如 cloudwego/eino、facebook/react）的文档结构与源码问答。', 'streamable_http', 'https://mcp.deepwiki.com/mcp', '["read_wiki_structure","read_wiki_contents","ask_wiki_question"]'::jsonb, '[]'::jsonb, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		`UPDATE agents SET connector_ids = array_append(connector_ids, 'conn-deepwiki') WHERE id='agent-analyst' AND NOT ('conn-deepwiki' = ANY(connector_ids))`,
		`UPDATE agent_versions SET connector_ids = array_append(connector_ids, 'conn-deepwiki') WHERE id='ver-analyst-v2' AND NOT ('conn-deepwiki' = ANY(connector_ids))`,

		`INSERT INTO system_settings (key, value) VALUES
			('observability', '{
				"otlp_enabled": false,
				"otlp_endpoint": "http://127.0.0.1:4318",
				"otlp_service_name": "corpdock-server",
				"langfuse_enabled": false,
				"langfuse_host": "http://127.0.0.1:3000",
				"langfuse_public_key": "",
				"langfuse_secret_key": ""
			}'::jsonb),
			('rag_plugins', '{
				"rerank_enabled": false,
				"rerank_base_url": "https://api.siliconflow.cn/v1/rerank",
				"rerank_model": "BAAI/bge-reranker-v2-m3",
				"rerank_api_key_encrypted": "",
				"ragflow_enabled": false,
				"ragflow_base_url": "http://127.0.0.1:9380",
				"ragflow_api_key_encrypted": "",
				"ragflow_default_dataset_id": ""
			}'::jsonb)
		 ON CONFLICT (key) DO NOTHING`,

		`UPDATE kb_documents
		 SET summary = '规范公司一线/二线城市出差住宿上限、交通舱位、餐补标准以及 2000 元上下分层审批权限。',
		     headings = '["2026 差旅与日常报销制度", "1. 住宿标准", "2. 交通与餐补", "3. 审批权限"]'::jsonb,
		     char_count = length(raw_markdown)
		 WHERE id = 'doc-reimburse' AND summary = ''`,

		`UPDATE kb_chunks SET heading_path = '2026 差旅与日常报销制度 > 1. 住宿标准' WHERE id = 'chk-1' AND heading_path = ''`,
		`UPDATE kb_chunks SET heading_path = '2026 差旅与日常报销制度 > 2. 交通与餐补' WHERE id = 'chk-2' AND heading_path = ''`,
		`UPDATE kb_chunks SET heading_path = '2026 差旅与日常报销制度 > 3. 审批权限' WHERE id = 'chk-3' AND heading_path = ''`,

		`INSERT INTO knowledge_bases (id, name, description, kb_type, allowed_dept_ids, parser_driver, embedding_driver, embedding_model, embedding_dimensions, faq_score_boost) VALUES
			('kb-faq', '企业高频行政与 IT 问答库 (FAQ)', '标准一问一答知识库，享有 1.25x 精准优先加权，覆盖 WiFi、VPN、请假、开票抬头等高频问答。', 'faq', ARRAY['dept-root'], 'markitdown', 'openai-compat', 'text-embedding-3-small', 1024, 1.25)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, chunk_count, status, doc_type, summary, headings, char_count) VALUES
			('doc-faq-it', 'kb-faq', '员工高频行政与IT-FAQ.csv',
			 E'Q: 公司开票抬头和税号是什么？\nA: 公司全称：企坞科技有限公司；纳税人识别号：91310115MA1K8888XX；开户行：招商银行上海张江支行。\n\nQ: 办公室 WiFi 和内网 VPN 怎么申请？\nA: 办公 WiFi 为 CorpDock-5G（入职邮箱自动下发）；内网 VPN 需在飞书/钉钉「IT服务台」提交工单，30 分钟内开通。',
			 'faq-import', 2, 'indexed', 'faq', '覆盖企业开票抬头税号、办公 WiFi 与内网 VPN 申请流程的标准 FAQ。', '["开票抬头与税号", "WiFi 与 VPN 申请"]'::jsonb, 180)
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, metadata) VALUES
			('chk-faq-1', 'kb-faq', 'doc-faq-it', 0, 'FAQ: 公司开票抬头和税号是什么？',
			 E'【FAQ 问】公司开票抬头和税号是什么？\n【FAQ 答】公司全称：企坞科技有限公司；纳税人识别号：91310115MA1K8888XX；开户行：招商银行上海张江支行。',
			 '{"doc_type":"faq","question":"公司开票抬头和税号是什么？","answer":"公司全称：企坞科技有限公司；纳税人识别号：91310115MA1K8888XX；开户行：招商银行上海张江支行。"}'::jsonb),
			('chk-faq-2', 'kb-faq', 'doc-faq-it', 1, 'FAQ: 办公室 WiFi 和内网 VPN 怎么申请？',
			 E'【FAQ 问】办公室 WiFi 和内网 VPN 怎么申请？\n【FAQ 答】办公 WiFi 为 CorpDock-5G（入职邮箱自动下发）；内网 VPN 需在飞书/钉钉「IT服务台」提交工单，30 分钟内开通。',
			 '{"doc_type":"faq","question":"办公室 WiFi 和内网 VPN 怎么申请？","answer":"办公 WiFi 为 CorpDock-5G（入职邮箱自动下发）；内网 VPN 需在飞书/钉钉「IT服务台」提交工单，30 分钟内开通。"}'::jsonb)
		 ON CONFLICT (id) DO NOTHING`,
		`UPDATE kb_chunks SET content = replace(content, '\n', E'\n') WHERE id IN ('chk-faq-1','chk-faq-2') AND position('\n' in content) > 0`,

		`UPDATE agents SET kb_ids = array_append(kb_ids, 'kb-faq') WHERE id IN ('agent-analyst', 'agent-hr-policy') AND NOT ('kb-faq' = ANY(kb_ids))`,
		`UPDATE agent_versions SET kb_ids = array_append(kb_ids, 'kb-faq') WHERE id IN ('ver-analyst-v2', 'ver-hr-v1') AND NOT ('kb-faq' = ANY(kb_ids))`,
	}

	for _, q := range stmts {
		if _, err := s.Pool.Exec(ctx, q); err != nil {
			return fmt.Errorf("seed defaults failed: %w", err)
		}
	}
	return nil
}
