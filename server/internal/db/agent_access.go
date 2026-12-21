package db

// Shared by the API and execution engine. Queries must alias agents as a and
// supply role ($1), direct department ($2) and its ancestor chain ($3).
// A department manager may maintain only a single, non-root department's agent.
const AgentManageSQL = `(
	$1::text='super_admin' OR (
		$1='dept_admin' AND $2::text NOT IN ('','dept-root')
		AND a.publish_scope IN ('none','specific_depts','departments','dept') AND a.allowed_dept_ids=ARRAY[$2]::text[]
	)
)`

// Older creation paths defaulted publish_scope to all even for a department
// allowlist. Preserve those restrictions until the owner explicitly republishes.
const AgentCompanySQL = `(a.publish_scope='all' AND (
	cardinality(a.allowed_dept_ids)=0 OR 'dept-root'=ANY(a.allowed_dept_ids)
))`

const AgentInvokeSQL = `(a.enabled AND (
	` + AgentManageSQL + ` OR ` + AgentCompanySQL + ` OR (
		a.publish_scope IN ('specific_depts','departments','dept','all') AND NOT ('dept-root'=ANY(a.allowed_dept_ids))
		AND a.allowed_dept_ids && $3::text[]
	)
))`

// Pickers that include disabled assistants for their managers use this union.
const AgentVisibleSQL = `(` + AgentManageSQL + ` OR ` + AgentInvokeSQL + `)`

// Existing assistant configurations without an explicit public API switch
// follow its original enabled default. A disabled switch takes precedence.
const AgentGatewaySQL = `(` + AgentInvokeSQL + ` AND a.publish_scope<>'none'
	AND COALESCE(a.access_config->'public_api_enabled','true'::jsonb)='true'::jsonb)`
