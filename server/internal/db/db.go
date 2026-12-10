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

//go:embed migrations/005_enterprise_parity_v5.sql
var v5SQL string

//go:embed migrations/006_graph_wiki_storage_v11.sql
var v6SQL string

//go:embed migrations/007_rag_v2_multimodal_pluggable.sql
var v7SQL string

//go:embed migrations/008_agent_tools_v2.sql
var v8SQL string

//go:embed migrations/009_perf_indexes.sql
var v9SQL string

//go:embed migrations/010_datasources_evals.sql
var v10SQL string

//go:embed migrations/011_im_outbound_apikeys.sql
var v11SQL string

//go:embed migrations/012_session_shares.sql
var v12SQL string

//go:embed migrations/013_user_passwords.sql
var v13SQL string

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
	if _, err := s.Pool.Exec(ctx, v5SQL); err != nil {
		return fmt.Errorf("run 005_enterprise_parity_v5.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v6SQL); err != nil {
		return fmt.Errorf("run 006_graph_wiki_storage_v11.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v7SQL); err != nil {
		return fmt.Errorf("run 007_rag_v2_multimodal_pluggable.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v8SQL); err != nil {
		return fmt.Errorf("run 008_agent_tools_v2.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v9SQL); err != nil {
		return fmt.Errorf("run 009_perf_indexes.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v10SQL); err != nil {
		return fmt.Errorf("run 010_datasources_evals.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v11SQL); err != nil {
		return fmt.Errorf("run 011_im_outbound_apikeys.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v12SQL); err != nil {
		return fmt.Errorf("run 012_session_shares.sql migration: %w", err)
	}
	if _, err := s.Pool.Exec(ctx, v13SQL); err != nil {
		return fmt.Errorf("run 013_user_passwords.sql migration: %w", err)
	}
	return nil
}

// SeedDefaults inserts idempotent starter enterprise departments, users, agents, skills, KBs, and module settings
// ONLY on a brand-new database. Once initial seeding is recorded (or existing users are detected),
// subsequent restarts never resurrect demo agents, models, skills, or automations deleted by the admin.
func (s *Store) SeedDefaults(ctx context.Context) error {
	var seededFlag int
	if err := s.Pool.QueryRow(ctx, `SELECT 1 FROM system_settings WHERE key='initial_seed_completed'`).Scan(&seededFlag); err == nil {
		return nil
	}
	var existingUsers int
	if err := s.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM users`).Scan(&existingUsers); err == nil && existingUsers > 0 {
		// Existing deployment upgrading into one-time seed tracking: mark completed without resurrecting deleted rows
		_, _ = s.Pool.Exec(ctx, `
			INSERT INTO system_settings (key, value) VALUES ('initial_seed_completed', '{"seeded":true,"migrated":true}'::jsonb)
			ON CONFLICT (key) DO NOTHING
		`)
		return nil
	}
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
			('kb-company', '公司通用制度与员工手册', '面向全员开放的考勤、差旅报销、采购审批等规章制度。', ARRAY['dept-root'], 'weknora-docreader', 'openai-compat', 'BAAI/bge-m3', 1024),
			('kb-finance', '财务报销与合规内控库（仅财务部）', '财务部专属税务合规与对账规范，其他部门无权检索。', ARRAY['dept-fin'], 'weknora-docreader', 'openai-compat', 'BAAI/bge-m3', 1024)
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
				"doc_parser": {"active": "weknora-docreader", "endpoint": "docreader:50051", "options": ["weknora-docreader", "mineru", "docling"]},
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
			('kb-faq', '企业高频行政与 IT 问答库 (FAQ)', '标准一问一答知识库，享有 1.25x 精准优先加权，覆盖 WiFi、VPN、请假、开票抬头等高频问答。', 'faq', ARRAY['dept-root'], 'weknora-docreader', 'openai-compat', 'text-embedding-3-small', 1024, 1.25)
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

		// ==================== v0.5 -> v1.0 Enterprise Parity Seeds ====================
		`INSERT INTO system_settings (key, value) VALUES
			('security_center', '{
				"block_high_risk_skill_install": true,
				"default_permission_mode": "default_safe",
				"sandbox_file_backup": true,
				"sensitive_data_redaction": false,
				"new_builtin_skill_default_enabled": true,
				"new_builtin_model_default_enabled": true,
				"member_custom_skill_policy": {"mode": "restrict", "dept_ids": ["dept-eng"], "user_ids": ["user-admin"]},
				"member_custom_model_policy": {"mode": "deny_all", "dept_ids": [], "user_ids": []},
				"member_custom_connector_policy": {"mode": "restrict", "dept_ids": ["dept-eng"], "user_ids": ["user-admin"]},
				"mcp_hub_url": "https://mcp.corpdock.local/catalog",
				"featured_skills_enabled": true,
				"featured_skills_limit": 8,
				"memory_enabled": true,
				"memory_write_mode": "explicit_only"
			}'::jsonb)
		 ON CONFLICT (key) DO NOTHING`,

		// Four-category starter models (Embedding + Rerank alongside existing Chat models)
		`UPDATE model_providers SET model_type='chat', source='custom', sort_order=10, description='高性价比主力企业对话与工具调用模型', capabilities='{"supports_vision":false,"supports_thinking":true,"max_context_tokens":128000,"max_output_tokens":8192}'::jsonb WHERE id='model-deepseek' AND description=''`,
		`UPDATE model_providers SET model_type='chat', source='builtin', sort_order=20, description='通义千问旗舰长文本中文对话模型', capabilities='{"supports_vision":true,"supports_thinking":true,"max_context_tokens":128000,"max_output_tokens":8192}'::jsonb WHERE id='model-qwen' AND description=''`,
		`INSERT INTO model_providers (id, name, provider_type, model_type, source, base_url, api_key_encrypted, model_id, dimensions, is_default, description, capabilities, allowed_dept_ids, sort_order, enabled) VALUES
			('model-emb-bge', 'Text-Embedding-3-Small (1024d 向量)', 'openai_compat', 'embedding', 'builtin', 'https://api.openai.com/v1', '', 'text-embedding-3-small', 1024, FALSE, '企业知识库默认 1024 维向量模型，未填专用 Key 时自动复用主力对话通道。', '{"supports_vision":false,"supports_thinking":false,"max_context_tokens":8192,"max_output_tokens":0}'::jsonb, ARRAY['dept-root'], 30, TRUE),
			('model-rerank-bge', 'BGE-Reranker-v2-M3 (硅基流动/百炼)', 'openai_compat', 'rerank', 'builtin', 'https://api.siliconflow.cn/v1/rerank', '', 'BAAI/bge-reranker-v2-m3', 0, FALSE, '中英文双语高精度 Cross-Encoder 重排模型，用于对 RRF 召回结果二次精排。', '{"supports_vision":false,"supports_thinking":false,"max_context_tokens":8192,"max_output_tokens":0}'::jsonb, ARRAY['dept-root'], 40, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		// WorkBuddy-spec 2-level Skill Categories (4 fixed L1 + starter L2)
		`INSERT INTO skill_categories (id, level, parent_source, name, name_en, description, sort_order, visible, allowed_dept_ids) VALUES
			('cat-l1-builtin', 1, 'builtin', '内置', 'Built-in', '平台预置官方能力技能，内置免扫开箱即用', 10, TRUE, ARRAY['dept-root']),
			('cat-l1-custom', 1, 'custom', '企业技能', 'Enterprise Skills', '企业管理员上传与维护的私有 SOP 技能包', 20, TRUE, ARRAY['dept-root']),
			('cat-l1-skillhub', 1, 'skillhub', 'SkillHub', 'SkillHub', '外部开放社区技能市场精选', 30, TRUE, ARRAY['dept-root']),
			('cat-l1-suite', 1, 'suite', '套件', 'Suite', '企业办公套件集成技能', 40, TRUE, ARRAY['dept-root']),
			('cat-l2-data', 2, 'custom', '数据分析', 'Data Analysis', 'Excel 清洗、财务对账、图表绘制与 HTML 报告交付', 10, TRUE, ARRAY['dept-root']),
			('cat-l2-legal', 2, 'custom', '法务合规', 'Legal & Compliance', '采购合同红线审查、制度问答与合规核对', 20, TRUE, ARRAY['dept-root']),
			('cat-l2-office', 2, 'builtin', '效率办公', 'Office Productivity', '周报生成、会议纪要整理与公文润色', 30, TRUE, ARRAY['dept-root']),
			('cat-l2-eng', 2, 'custom', '研发效能', 'Engineering', '代码安全审查、故障排障与发布核对（限研发部）', 40, TRUE, ARRAY['dept-eng'])
		 ON CONFLICT (id) DO NOTHING`,

		// Enrich starter skills with full WorkBuddy multi-file bundles + featured flags
		`UPDATE skills SET source='builtin', category_id='cat-l2-data', scan_status='builtin_exempt', scan_risk_level='low', is_featured=TRUE, featured_order=10,
		 manifest_yaml=E'name: excel-data-report\nversion: v1.0.0\ncategory: 数据分析\nauthor: corpdock-builtin\ndescription: 读取 Excel/CSV 自动清洗并交付可视化 HTML 与多 Sheet 报表\nenv_vars:\n  - REPORT_BRAND_NAME\n'
		 WHERE id='skill-excel-report' AND manifest_yaml=''`,
		`UPDATE skills SET source='builtin', category_id='cat-l2-office', scan_status='builtin_exempt', scan_risk_level='low', is_featured=TRUE, featured_order=15,
		 manifest_yaml=E'name: enterprise-policy-qa\nversion: v1.0.0\ncategory: 效率办公\nauthor: corpdock-builtin\ndescription: 结合部门隔离知识库精准回答规章制度并给出 [1][2] 引用出处\n'
		 WHERE id='skill-policy-qa' AND manifest_yaml=''`,

		`INSERT INTO skills (id, slug, name, category, category_id, source, version, author, description, content_md, manifest_yaml, policy_mode, allowed_dept_ids, scan_status, scan_risk_level, scanned_at, is_featured, featured_order, enabled) VALUES
			('skill-contract-audit', 'contract-risk-audit', '采购与销售合同红线审查', '法务合规', 'cat-l2-legal', 'custom', 'v1.0.0', 'enterprise-admin',
			 '按企业采购红线逐条核对付款账期、违约金与知识产权条款，输出红线风险对照表与修改建议。',
			 E'# Skill: 采购与销售合同红线审查\n\n## 触发时机\n当员工上传合同、报价单或要求排查法务条款风险时调用。\n\n## 审查步骤\n1. 先读取 references/redlines.md 载入公司最新法务红线清单。\n2. 逐条输出风险等级（高/中/低）、原文摘录与修改建议措辞。\n',
			 E'name: contract-risk-audit\nversion: v1.0.0\ncategory: 法务合规\nauthor: enterprise-admin\ndescription: 按企业采购红线逐条核对付款账期、违约金与知识产权条款\n',
			 'default_allow', ARRAY['dept-root'], 'passed', 'low', NOW(), TRUE, 20, TRUE),
			('skill-weekly-report', 'weekly-report-gen', '部门周报自动汇总与交付', '效率办公', 'cat-l2-office', 'builtin', 'v1.2.0', 'corpdock-builtin',
			 '自动读取团队本周工作要点或表格，按「本周产出 / 关键指标 / 风险阻塞 / 下周计划」结构生成 Markdown 与 HTML 周报。',
			 E'# Skill: 部门周报自动汇总与交付\n\n## 适用场景\n当员工要求整理周报、月度复盘或管理层汇报时触发本技能。\n\n## 执行步骤\n1. 先读取 references/weekly_template.md 确认公司统一周报结构。\n2. 如需输出精美汇报页，可运行 python3 /workspace/skills/weekly-report-gen/scripts/build_report.py 生成 HTML 交付到 /workspace/outputs/。\n',
			 E'name: weekly-report-gen\nversion: v1.2.0\ncategory: 效率办公\nauthor: corpdock-builtin\ndescription: 部门周报结构化汇总与 HTML 交付\n',
			 'default_allow', ARRAY['dept-root'], 'builtin_exempt', 'low', NOW(), TRUE, 30, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		// Seed real multi-file skill bundle entries (SKILL.md + manifest.yaml + scripts/ + references/)
		`INSERT INTO skill_files (id, skill_id, path, content, size_bytes)
		 SELECT v.id, v.skill_id, v.path, v.content, v.size_bytes
		 FROM (VALUES
			('sf-excel-md', 'skill-excel-report', 'SKILL.md', E'# Skill: Excel 数据清洗与可视化报表\n\n## 触发时机\n当用户上传 Excel / CSV 或要求生成经营分析报表、图表、多 Sheet 汇总时使用。\n\n## 执行步骤\n1. 使用 sandbox_bash 检查 /workspace/uploads/ 中的输入数据。\n2. 优先复用 /workspace/skills/excel-data-report/scripts/analyze_excel.py 脚手架进行统计。\n3. 参考 references/chart_style.md 配色规范，生成带图表的 HTML 与 Excel 输出到 /workspace/outputs/。\n', 420),
			('sf-excel-yaml', 'skill-excel-report', 'manifest.yaml', E'name: excel-data-report\nversion: v1.0.0\ncategory: 数据分析\nauthor: corpdock-builtin\ndescription: 读取 Excel/CSV 自动清洗并交付可视化 HTML 与多 Sheet 报表\nenv_vars:\n  - REPORT_BRAND_NAME\n', 195),
			('sf-excel-py', 'skill-excel-report', 'scripts/analyze_excel.py', E'#!/usr/bin/env python3\n"""CorpDock Enterprise Excel/CSV quick summary helper."""\nimport sys, json, os\n\ndef summarize_csv(path: str):\n    import pandas as pd\n    df = pd.read_csv(path) if path.endswith(".csv") else pd.read_excel(path)\n    info = {\n        "rows": int(len(df)),\n        "columns": list(df.columns),\n        "numeric_summary": json.loads(df.describe().to_json()),\n    }\n    print(json.dumps(info, ensure_ascii=False, indent=2))\n\nif __name__ == "__main__":\n    if len(sys.argv) < 2:\n        print("Usage: python3 analyze_excel.py <input.csv|xlsx>")\n        sys.exit(1)\n    summarize_csv(sys.argv[1])\n', 560),
			('sf-excel-ref', 'skill-excel-report', 'references/chart_style.md', E'# CorpDock 企业报表视觉规范\n- 主色：#165DFF（企坞蓝）\n- 辅助色：#00B42A（正向增长）、#FF7D00（风险提示）、#F53F3F（超标告警）\n- 字体：Inter, PingFang SC, Microsoft YaHei\n- 输出约定：所有最终交付物必须写入 /workspace/outputs/。\n', 260),
			('sf-policy-md', 'skill-policy-qa', 'SKILL.md', E'# Skill: 企业制度精准问答与引用溯源\n\n## 核心原则\n1. 先调用 kb_search 或 kb_list_docs 核查最新制度，禁止凭记忆编造金额或审批人。\n2. 回答正文必须保留 [1][2] 引用标记并附来源章节。\n', 180),
			('sf-contract-md', 'skill-contract-audit', 'SKILL.md', E'# Skill: 采购与销售合同红线审查\n\n## 触发时机\n当员工上传合同、报价单或要求排查法务条款风险时调用。\n\n## 审查步骤\n1. 先读取 references/redlines.md 载入公司最新法务红线清单。\n2. 逐条输出风险等级（高/中/低）、原文摘录、修改建议措辞。\n', 290),
			('sf-contract-ref', 'skill-contract-audit', 'references/redlines.md', E'# 企业合同法务审查红线清单（2026 版）\n1. **付款账期**：采购预付款原则上不超过 30%，尾款须验收合格后支付。\n2. **违约责任**：单方违约金上限不得超过合同总额 20%，拒绝无限连带赔偿条款。\n3. **知识产权**：委托定制开发的源码与文档著作权归我司所有。\n4. **争议解决**：优先约定原告所在地或上海浦东新区人民法院管辖。\n', 330),
			('sf-weekly-md', 'skill-weekly-report', 'SKILL.md', E'# Skill: 部门周报自动汇总与交付\n\n## 适用场景\n整理个人/部门周报、复盘报告与管理层汇总 HTML。\n\n## 步骤\n1. 读取 references/weekly_template.md。\n2. 调用 scripts/build_report.py 渲染简洁明亮的企业风格 HTML 到 /workspace/outputs/。\n', 270),
			('sf-weekly-ref', 'skill-weekly-report', 'references/weekly_template.md', E'# 企坞标准周报结构\n1. **核心结论（3 句话内）**\n2. **本周关键交付与量化指标**\n3. **阻塞风险与需协调事项**\n4. **下周 Top 3 优先级目标**\n', 165),
			('sf-weekly-py', 'skill-weekly-report', 'scripts/build_report.py', E'#!/usr/bin/env python3\nimport sys, html\nfrom pathlib import Path\n\ndef build(title: str, body: str, out_path: str):\n    doc = f"<!doctype html><meta charset=utf-8><title>{html.escape(title)}</title><body style=font-family:sans-serif;max-width:860px;margin:32px auto;padding:24px><h1>{html.escape(title)}</h1><pre style=white-space:pre-wrap;line-height:1.7>{html.escape(body)}</pre></body>"\n    Path(out_path).write_text(doc, encoding="utf-8")\n    print(f"Wrote {out_path}")\n\nif __name__ == "__main__":\n    build(sys.argv[1] if len(sys.argv)>1 else "周报", sys.argv[2] if len(sys.argv)>2 else "", sys.argv[3] if len(sys.argv)>3 else "/workspace/outputs/weekly_report.html")\n', 580)
		 ) AS v(id, skill_id, path, content, size_bytes)
		 WHERE EXISTS (SELECT 1 FROM skills s WHERE s.id = v.skill_id)
		 ON CONFLICT (id) DO NOTHING`,

		// Seed starter Custom Slash Commands (WorkBuddy 自定义指令 /)
		`INSERT INTO custom_commands (id, name, description, prompt_template, kb_ids, include_files, enabled) VALUES
			('cmd-reimburse', 'reimburse', '按公司最新制度快速核算差旅报销额度与审批链', '请先检索公司 2026 差旅与日常报销制度，根据我提供的出差城市、天数和费用明细，逐项核对是否超标，并列出需要谁审批以及是否需要发票。', ARRAY['kb-company','kb-faq'], FALSE, TRUE),
			('cmd-weekly', 'weekly', '将零散工作记录一键整理为企业标准周报并导出 HTML', '请调用部门周报规范，把下面零散的工作记录整理为「核心结论 / 本周产出 / 风险阻塞 / 下周计划」四段式专业周报，并按需导出精美 HTML 到 /workspace/outputs/：', ARRAY[]::text[], TRUE, TRUE),
			('cmd-contract', 'contract-check', '依据企业法务红线审查合同条款并输出修改建议表', '请结合企业合同红线清单，逐条检查以下合同文本中的付款账期、违约金上限、知识产权归属与管辖法院风险，输出 Markdown 风险对照表：', ARRAY['kb-company'], TRUE, TRUE),
			('cmd-review', 'review', '资深工程师视角审查代码逻辑、并发与安全风险', '你是一名资深架构师，请从 1.逻辑缺陷 2.并发与性能 3.安全与越权风险 4.可读性改进 四个维度审查以下内容，每条给出具体修复方案：', ARRAY[]::text[], TRUE, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		// Seed starter cross-session user memory
		`INSERT INTO user_memories (id, user_id, category, content, status, source) VALUES
			('mem-leo-1', 'user-admin', 'preference', '回答优先给出简明核心结论，复杂流程辅以结构化要点或表格，代码与命令给出可直接复现的步骤。', 'active', 'manual')
		 ON CONFLICT (id) DO NOTHING`,

		// Seed starter Web Embed Channel (WeKnora 网页嵌入渠道)
		`INSERT INTO embed_channels (id, name, agent_id, publish_token, allowed_origins, primary_color, page_title, welcome_message, widget_position, rate_limit_per_min, enabled) VALUES
			('emb-portal-hr', '企业内网行政与制度问答挂件', 'agent-hr-policy', 'em_corpdock_hr_portal_demo_token_01', '["*"]'::jsonb, '#165DFF', '企坞制度问答助手', '你好！我可以帮你查询差旅报销标准、开票税号、WiFi 与 VPN 申请流程。', 'bottom-right', 30, TRUE)
		 ON CONFLICT (id) DO NOTHING`,

		// Enrich DeepWiki starter connector with v0.5 auth_type & source
		`UPDATE connectors SET source='builtin', auth_type='none', homepage_url='https://deepwiki.com', allowed_dept_ids=ARRAY['dept-root'] WHERE id='conn-deepwiki' AND homepage_url=''`,
		`UPDATE connectors SET source='custom', auth_type='api_key', auth_config='{"header_name":"Authorization","key_prefix":"Bearer "}'::jsonb, allowed_dept_ids=ARRAY['dept-sales','dept-fin'] WHERE id='conn-erp' AND auth_type='none'`,

		// Starter Engineering Code & Sandbox Ops Agent powered by built-in offline Semble semantic code search
		`INSERT INTO agents (id, slug, name, avatar, avatar_color, description, welcome_message, starter_prompts, model_provider_id, system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy, version, publish_scope, allowed_dept_ids, enabled) VALUES
			('agent-code-ops', 'code-ops-engineer', '研发代码审查与沙箱排障专家', 'C', '#722ED1',
			 '内置 Semble 离线语义代码检索（省 90%+ Token）+ Docker 隔离沙箱，专为研发团队做代码定位、安全审查、单测执行与排障报告交付。',
			 '你好！上传代码包或脚本到沙箱，我会优先用内置 Semble 精准定位关键函数，再在隔离沙箱执行验证并输出审查/修复报告。',
			 '["用 Semble 在沙箱中检索已挂载技能脚本里的关键函数并给出安全审查结论", "分析上传代码包里的核心鉴权逻辑并查找关联实现"]'::jsonb,
			 'model-deepseek',
			 E'你是 CorpDock 企业级研发代码审查与沙箱排障专家（大脑在外、沙盒在内）。\n工作规范：\n1. 查代码、找函数或定位 Bug 时，必须优先调用内置工具 sandbox_code_search 与 sandbox_find_related（由 Semble 离线引擎驱动），严禁一上来用 cat/grep 盲读整文件浪费 Token。\n2. 定位到具体文件与行号后，再按需用 sandbox_read_file 精读上下文，或用 sandbox_bash 在断网 Docker 沙箱内运行脚本/单测验证。\n3. 涉及代码审查报告或整改清单时，可同步导出 Markdown/HTML 报告到 /workspace/outputs/ 便于归档交付。',
			 ARRAY['skill-excel-report','skill-weekly-report'], ARRAY['conn-deepwiki'], ARRAY['kb-company'],
			 '["web","feishu","dingtalk","wecom"]'::jsonb, TRUE, 'none', 'v1.0.0', 'all', ARRAY['dept-root','dept-eng'], TRUE)
		 ON CONFLICT (id) DO NOTHING`,
		`INSERT INTO agent_versions (id, agent_id, version_tag, traffic_weight, description, model_provider_id, system_prompt, welcome_message, starter_prompts, skill_ids, connector_ids, kb_ids, published_by) VALUES
			('ver-code-v1', 'agent-code-ops', 'v1.0.0', 100, '内置 Semble 离线代码检索 + Docker 沙箱研发排障初始版本', 'model-deepseek',
			 '你是 CorpDock 企业级研发代码审查与沙箱排障专家，优先使用 sandbox_code_search / sandbox_find_related 精准定位代码，再用 sandbox_bash 执行验证。',
			 '你好！上传代码包或脚本到沙箱，我会优先用内置 Semble 精准定位关键函数。',
			 '["用 Semble 在沙箱中检索已挂载技能脚本里的关键函数并给出安全审查结论"]'::jsonb,
			 ARRAY['skill-excel-report','skill-weekly-report'], ARRAY['conn-deepwiki'], ARRAY['kb-company'], 'Leo (企业超管)')
		 ON CONFLICT (id) DO NOTHING`,

		// ==================== v1.1.0 Seeds: RustFS Object Storage + GraphRAG/LightRAG + Dual-Source Living Wiki ====================
		`INSERT INTO system_settings (key, value) VALUES
			('object_storage', '{
				"provider": "rustfs",
				"endpoint": "rustfs:9000",
				"region": "us-east-1",
				"bucket": "corpdock",
				"access_key": "corpdockadmin",
				"secret_key_encrypted": "",
				"use_ssl": false,
				"force_path_style": true,
				"path_prefix": "",
				"local_root": "/tmp/corpdock-objects",
				"console_url": "http://127.0.0.1:9001"
			}'::jsonb),
			('graph_plugins', '{
				"default_mode": "llm",
				"graphrag_auto_fuse": true,
				"max_hops": 2,
				"lightrag_enabled": false,
				"lightrag_base_url": "http://lightrag:9621",
				"lightrag_api_key_encrypted": "",
				"lightrag_query_mode": "hybrid"
			}'::jsonb),
			('wiki_plugins', '{
				"provider": "builtin",
				"deepwiki_external_enabled": false,
				"deepwiki_base_url": "http://127.0.0.1:8001",
				"default_granularity": "standard",
				"auto_mermaid": true
			}'::jsonb)
		 ON CONFLICT (key) DO NOTHING`,

		`INSERT INTO wiki_spaces (id, name, slug, description, source_type, kb_id, granularity, status, progress_note, page_count, last_generated_at, allowed_dept_ids) VALUES
			('wiki-company-handbook', '企坞企业制度 Living Wiki', 'company-handbook', '由「公司通用制度与员工手册」自动合成的企业活文档 Wiki，支持 Mermaid 审批流程图、[[双向链接]]、溯源引用与版本回滚。', 'kb', 'kb-company', 'standard', 'ready', '已就绪（2 篇示例页，可点击「一键增量/全量生成」调用大模型自动扩写）', 2, NOW(), ARRAY['dept-root'])
		 ON CONFLICT (id) DO NOTHING`,

		`INSERT INTO wiki_pages (id, space_id, slug, parent_slug, title, page_type, summary, content_md, mermaid_count, source_refs, outbound_links, is_human_edited, last_edit_source, last_editor, revision, sort_order) VALUES
			('wp-handbook-overview', 'wiki-company-handbook', 'overview', '', '企业制度总览与导航', 'overview',
			 '汇总公司差旅报销、审批权限、财务开票与 IT 服务等高频制度入口，带直观审批流图。',
			 replace(E'# 企业制度总览与导航\n\n欢迎来到 **CorpDock 企业活文档 Wiki**。本空间由知识库「公司通用制度与员工手册」自动提炼，并与 [[差旅住宿与报销标准]] 双向关联。\n\n## 核心审批链路\n\n~~~mermaid\nflowchart LR\n  A["员工发起报销/采购申请"] --> B{"单笔金额是否 < 2000元?"}\n  B -->|"是"| C["直属部门主管审批"]\n  B -->|"否 (>= 2000元)"| D["财务主管复核"]\n  D --> E["总经理最终审批"]\n  C --> F["财务打款归档"]\n  E --> F\n~~~\n\n## 关联主题\n- 详细额度与舱位规则请查看 [[差旅住宿与报销标准]] [1]\n- 办公 WiFi、VPN 与公司税号请查看 FAQ 知识库或向智能体直接提问。\n', '~~~', chr(96)||chr(96)||chr(96)),
			 1, '[{"doc_id":"doc-reimburse","filename":"2026差旅与日常报销制度.md","excerpt":"单笔 2000 元以下由直属部门主管审批；2000 元及以上需财务主管复核并由总经理审批。"}]'::jsonb,
			 ARRAY['差旅住宿与报销标准'], FALSE, 'pipeline', 'CorpDock Wiki Engine', 1, 10),
			('wp-handbook-travel', 'wiki-company-handbook', 'travel-policy', 'overview', '差旅住宿与报销标准', 'policy',
			 '明确一线/二线城市住宿限额、高铁与飞机舱位要求及出差餐补发放规则。',
			 E'# 差旅住宿与报销标准\n\n返回总览：[[企业制度总览与导航]]\n\n## 1. 住宿标准上限 [1]\n- **一线城市（北上广深）**：上限 **550 元/晚**\n- **新一线及二线城市**：上限 **400 元/晚**\n\n## 2. 交通与餐补 [2]\n- **高铁**：限二等座\n- **飞机**：限经济舱\n- **出差餐补**：统一按 **100 元/天** 随单发放，无需发票\n\n## 3. 报销审批层级 [3]\n- 2000 元以下：直属部门主管审批\n- 2000 元及以上：财务主管复核 -> 总经理审批\n',
			 0, '[{"doc_id":"doc-reimburse","filename":"2026差旅与日常报销制度.md","excerpt":"一线城市（北上广深）住宿标准上限 550 元/晚；新一线及二线城市上限 400 元/晚。"}]'::jsonb,
			 ARRAY['企业制度总览与导航'], FALSE, 'pipeline', 'CorpDock Wiki Engine', 1, 20)
		 ON CONFLICT (id) DO NOTHING`,

		// ==================== v1.3.0 Migration: Promote Standalone WeKnora DocReader (MIT) as Default Parser ====================
		`UPDATE system_settings
		 SET value = jsonb_set(
			value,
			'{doc_parser}',
			'{"active": "weknora-docreader", "endpoint": "docreader:50051", "options": ["weknora-docreader", "mineru", "docling"]}'::jsonb
		 ), updated_at = NOW()
		 WHERE key = 'pluggable_modules'
		   AND (value->'doc_parser'->>'active' = 'markitdown' OR COALESCE(value->'doc_parser'->>'endpoint', '') = '')`,
		`UPDATE knowledge_bases SET parser_driver = 'weknora-docreader' WHERE parser_driver = 'markitdown'`,

		// ==================== v2.0.0 Seeds: Parser Engine Overrides & Rich KB Defaults ====================
		`INSERT INTO system_settings (key, value) VALUES
			('parser_engine_overrides', '{
				"builtin_addr": "docreader:50051",
				"mineru_endpoint": "",
				"mineru_api_key_encrypted": "",
				"mineru_cloud_api_key_encrypted": "",
				"paddleocr_vl_endpoint": "",
				"paddleocr_vl_model": "",
				"paddleocr_vl_cloud_api_key_encrypted": "",
				"opendataloader_enabled": true
			}'::jsonb)
		 ON CONFLICT (key) DO NOTHING`,

		`UPDATE knowledge_bases
		 SET chunking_config = '{"strategy":"auto","chunk_size":600,"chunk_overlap":100,"separators":["\n\n","\n","。","！","？"],"enable_parent_child":false,"parent_chunk_size":2400,"child_chunk_size":400,"preserve_tables":true,"enable_context_prefix":true}'::jsonb
		 WHERE chunking_config = '{}'::jsonb`,

		`UPDATE knowledge_bases
		 SET image_processing_config = '{"enabled":true,"pipeline":"smart_vlm_ocr","vlm_model_id":"","custom_prompt":"","max_images_per_doc":12}'::jsonb
		 WHERE image_processing_config = '{}'::jsonb`,

		`UPDATE knowledge_bases
		 SET audio_processing_config = '{"enabled":false,"asr_model_id":"","language":"zh","prompt":""}'::jsonb
		 WHERE audio_processing_config = '{}'::jsonb`,

		`UPDATE knowledge_bases
		 SET graph_config = '{"enabled":true,"auto_extract_on_upload":false,"mode":"llm","entity_types":["组织/部门","人物/角色","制度/规范","流程/审批","金额/标准","系统/工具","风险条款","文档"],"relation_types":["属于","负责","审批","适用于","限制","触发","包含","关联"],"custom_instructions":"","max_hops":2,"auto_fuse":true}'::jsonb
		 WHERE graph_config = '{}'::jsonb`,

		`UPDATE knowledge_bases
		 SET advanced_config = '{"enable_question_gen":false,"question_count":3,"question_instructions":"","enable_hyde":false,"enable_query_expansion":true,"enable_parent_resolve":true,"enable_neighbor_expand":true,"rerank_mode":"auto","rerank_threshold":0.2,"wiki_boost_factor":1.3}'::jsonb
		 WHERE advanced_config = '{}'::jsonb`,

		`UPDATE knowledge_bases
		 SET parser_engine_rules = '[{"group":"pdf","extensions":["pdf"],"engine":"builtin"},{"group":"office","extensions":["doc","docx","xls","xlsx","ppt","pptx"],"engine":"builtin"},{"group":"text","extensions":["md","markdown","txt","csv","html","htm","epub","xmind"],"engine":"simple"},{"group":"image","extensions":["png","jpg","jpeg","webp","bmp","gif","tiff"],"engine":"builtin"}]'::jsonb
		 WHERE parser_engine_rules = '[]'::jsonb`,
	}

	for _, q := range stmts {
		if _, err := s.Pool.Exec(ctx, q); err != nil {
			return fmt.Errorf("seed defaults failed: %w", err)
		}
	}
	_, _ = s.Pool.Exec(ctx, `
		INSERT INTO system_settings (key, value) VALUES ('initial_seed_completed', '{"seeded":true}'::jsonb)
		ON CONFLICT (key) DO NOTHING
	`)
	return nil
}

// SeedDemoTemplates explicitly restores the starter enterprise Agents (and versions + starter automation)
// ONLY when an admin clicks "恢复示例模板" in Settings or the empty Agents workbench.
func (s *Store) SeedDemoTemplates(ctx context.Context) (map[string]int, error) {
	// Pick active default chat model ID dynamically (or NULL if none configured yet)
	var defaultModelID *string
	var mid string
	if err := s.Pool.QueryRow(ctx, `
		SELECT id FROM model_providers WHERE enabled=TRUE AND COALESCE(model_type,'chat')='chat'
		ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1
	`).Scan(&mid); err == nil && mid != "" {
		defaultModelID = &mid
	}
	res := map[string]int{"agents": 0, "versions": 0, "automations": 0}

	tag, err := s.Pool.Exec(ctx, `
		INSERT INTO agents (id, slug, name, avatar, avatar_color, description, welcome_message, starter_prompts, model_provider_id, system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy, version, publish_scope, allowed_dept_ids, enabled)
		VALUES
		('agent-analyst', 'enterprise-data-analyst', '企业数据分析与交付专家', 'chart', '#047857',
		 '在隔离 Docker 沙箱中自动编写并运行 DuckDB SQL / Python 脚本，完成数据清洗、中文图表绘制与 HTML/Excel/PDF 报告交付。',
		 '你好！我是 CorpDock 企业数据分析专家。把数据需求或表格发给我，我会在隔离沙箱中跑完并把最终报告文件交给你。',
		 '["在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告","查询公司 2026 年北京出差住宿和餐补报销标准","分析我上传的 CSV/Excel 业务数据并绘制中文柱状图"]'::jsonb,
		 $1,
		 '你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用 data_analysis、sandbox_bash、sandbox_edit_file、sandbox_list_outputs 与 kb_search 工具，直接交付可执行验证的真实文件产物（写入 /workspace/outputs/），不要只给空洞建议。回答简洁专业、先给结论再列步骤。',
		 ARRAY['skill-excel-report', 'skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
		 '["web","feishu","dingtalk","wecom"]'::jsonb, TRUE, 'none', 'v1.0.0', 'all', ARRAY['dept-root'], TRUE),
		('agent-hr-policy', 'enterprise-policy-copilot', '企业制度与合规助手', 'shield', '#059669',
		 '基于 PostgreSQL pgvector 部门隔离知识库与 Living Wiki，精准解答公司报销、考勤、采购规范并附带出处引用。',
		 '你好！我是企业制度与合规助手。请直接向我提问公司报销、考勤或审批流程，我会严格基于授权知识库作答。',
		 '["北京出差住酒店上限是多少钱？餐补怎么算？","单笔 3500 元的采购报销需要谁审批？"]'::jsonb,
		 $1,
		 '你是企业制度与合规专家。回答前必须先调用 kb_search 或 wiki_search 工具检索企业知识库，严格依据检索到的原文条款作答并标注出处。',
		 ARRAY['skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
		 '["web","feishu","dingtalk","wecom"]'::jsonb, FALSE, 'none', 'v1.0.0', 'all', ARRAY['dept-root'], TRUE)
		ON CONFLICT (id) DO NOTHING
	`, defaultModelID)
	if err != nil {
		return nil, fmt.Errorf("restore starter agents: %w", err)
	}
	res["agents"] = int(tag.RowsAffected())

	vTag, err := s.Pool.Exec(ctx, `
		INSERT INTO agent_versions (id, agent_id, version_tag, traffic_weight, description, model_provider_id, system_prompt, welcome_message, starter_prompts, skill_ids, connector_ids, kb_ids, manifest, published_by)
		VALUES
		('ver-analyst-v2', 'agent-analyst', 'V2.0', 100, 'DuckDB + 中文图表沙箱交付版', $1,
		 '你是 CorpDock 企业级自主智能体（大脑在外、沙盒在内）。请善用 data_analysis、sandbox_bash 与 kb_search 工具交付真实文件。',
		 '你好！我是 CorpDock 企业数据分析专家。',
		 '["在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告"]'::jsonb,
		 ARRAY['skill-excel-report', 'skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
		 '{"version":"2.0","system_prompt":"CorpDock 企业数据分析专家"}'::jsonb, 'Leo (企业超管)'),
		('ver-hr-v1', 'agent-hr-policy', 'V1.0', 100, '初始发布版本，绑定公司通用制度知识库', $1,
		 '你是企业制度与合规专家。回答前必须先调用 kb_search 工具检索企业知识库，严格依据原文作答。',
		 '你好！我是企业制度与合规助手。',
		 '["北京出差住酒店上限是多少钱？餐补怎么算？"]'::jsonb,
		 ARRAY['skill-policy-qa'], ARRAY[]::TEXT[], ARRAY['kb-company'],
		 '{"version":"2.0","system_prompt":"企业制度与合规专家"}'::jsonb, 'Leo (企业超管)')
		ON CONFLICT (id) DO NOTHING
	`, defaultModelID)
	if err == nil {
		res["versions"] = int(vTag.RowsAffected())
	}

	aTag, err := s.Pool.Exec(ctx, `
		INSERT INTO automation_tasks (id, name, agent_id, cron_expr, prompt, push_channels, enabled, last_status)
		VALUES ('auto-daily-brief', '工作日 09:00 销售日报自动汇总', 'agent-analyst', '0 9 * * 1-5', '汇总昨日销售数据并生成精简晨报推送至管理群。', '["web","feishu","dingtalk","wecom"]'::jsonb, FALSE, 'paused')
		ON CONFLICT (id) DO NOTHING
	`)
	if err == nil {
		res["automations"] = int(aTag.RowsAffected())
	}
	return res, nil
}
