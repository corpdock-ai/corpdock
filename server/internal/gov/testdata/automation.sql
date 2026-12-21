CREATE TABLE departments(id text PRIMARY KEY,parent_id text);
CREATE TABLE users(id text PRIMARY KEY,role text,status text,department_id text);
CREATE TABLE channel_configs(platform text,enabled boolean,outbound_webhook_enc text,outbound_sign_enc text);
CREATE TABLE agents(id text PRIMARY KEY,name text,enabled boolean DEFAULT true,publish_scope text DEFAULT 'all',allowed_dept_ids text[]);
CREATE TABLE automation_tasks (
    id text PRIMARY KEY, name text, agent_id text REFERENCES agents(id) ON DELETE SET NULL,
    cron_expr text DEFAULT '0 9 * * *',schedule_preset text DEFAULT 'custom',prompt text DEFAULT 'summary',
    push_channels jsonb DEFAULT '["web"]', webhook_targets jsonb DEFAULT '[]',enabled boolean DEFAULT true,
    last_run_at timestamptz,last_status text DEFAULT 'idle',next_run_at timestamptz,created_at timestamptz DEFAULT now()
);
CREATE TABLE automation_runs (
    id text PRIMARY KEY, automation_id text REFERENCES automation_tasks(id) ON DELETE CASCADE,
    agent_id text DEFAULT '',session_id text DEFAULT '',trace_id text DEFAULT '',trigger_type text DEFAULT 'cron',
    status text DEFAULT 'running',duration_ms int DEFAULT 0,result_summary text DEFAULT '',error_msg text DEFAULT '',
    webhook_status text DEFAULT 'skipped',webhook_detail jsonb DEFAULT '[]',created_at timestamptz DEFAULT now(),finished_at timestamptz
);
CREATE TABLE audit_logs(id text,actor_user_id text,actor_name text,channel text,action text,resource_type text,resource_id text,detail jsonb,ip_addr text);
INSERT INTO departments VALUES ('dept-root',NULL),('a','dept-root'),('b','dept-root');
INSERT INTO users VALUES ('user-admin','super_admin','active','dept-root'),('manager','dept_admin','active','a'),('other','dept_admin','active','b');
INSERT INTO agents(id,name,allowed_dept_ids) VALUES('shared','Shared','{dept-root}'),('private','Private','{b}');
INSERT INTO agents VALUES('disabled','Off',false,'all','{dept-root}'),('draft','Draft',true,'none','{dept-root}');
INSERT INTO automation_tasks(id,name,agent_id) VALUES ('legacy','Legacy Task','shared');
