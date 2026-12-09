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
	}

	for _, q := range stmts {
		if _, err := s.Pool.Exec(ctx, q); err != nil {
			return fmt.Errorf("seed defaults failed: %w", err)
		}
	}
	return nil
}
