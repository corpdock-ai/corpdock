export interface ConnectorTemplate {
  id: string
  category: string
  name: string
  slug: string
  description: string
  homepage_url: string
  transport: 'streamable_http' | 'sse'
  endpoint_url: string
  auth_type: 'none' | 'bearer' | 'api_key' | 'oauth2'
  tool_allowlist: string[]
  require_approval_tools: string[]
  badge: string
}

export const CONNECTOR_TEMPLATES: ConnectorTemplate[] = [
  {
    id: 'tpl-feishu-open',
    category: '协同办公',
    name: '飞书开放平台 MCP',
    slug: 'enterprise_feishu_open',
    description: '查询飞书多维表格、云文档与群聊上下文；对外发送群消息或修改多维表格记录自动触发主管审批。',
    homepage_url: 'https://open.feishu.cn/document',
    transport: 'streamable_http',
    endpoint_url: 'http://feishu-mcp.internal:8091/mcp',
    auth_type: 'bearer',
    tool_allowlist: ['bitable_search_records', 'docx_read_content', 'im_list_chats', 'im_send_message', 'bitable_update_record'],
    require_approval_tools: ['im_send_message', 'bitable_update_record'],
    badge: '飞书生态',
  },
  {
    id: 'tpl-dingtalk-yida',
    category: '审批流',
    name: '钉钉宜搭 / 审批流 MCP',
    slug: 'enterprise_dingtalk_yida',
    description: '读取钉钉宜搭低代码表单、报销与请假审批进度；代提交单据或执行审批操作强制 HITL 人工确认。',
    homepage_url: 'https://open.dingtalk.com/document',
    transport: 'streamable_http',
    endpoint_url: 'http://dingtalk-mcp.internal:8092/mcp',
    auth_type: 'api_key',
    tool_allowlist: ['yida_query_forms', 'approval_get_instance', 'yida_create_record', 'approval_execute_action'],
    require_approval_tools: ['yida_create_record', 'approval_execute_action'],
    badge: '钉钉生态',
  },
  {
    id: 'tpl-erp-crm',
    category: '核心业务',
    name: '企业 ERP / CRM 内部网关',
    slug: 'enterprise_erp_crm',
    description: '对接金蝶/用友/自研订单与库存接口，员工查库存与客户资料直接放行，改价、退款与发货自动走审批卡片。',
    homepage_url: 'https://modelcontextprotocol.io/specification',
    transport: 'streamable_http',
    endpoint_url: 'http://erp-mcp.internal:9090/mcp',
    auth_type: 'bearer',
    tool_allowlist: ['query_inventory', 'query_orders', 'get_customer_profile', 'update_order_price', 'issue_refund'],
    require_approval_tools: ['update_order_price', 'issue_refund'],
    badge: 'ERP / CRM',
  },
  {
    id: 'tpl-git-devops',
    category: '研发协作',
    name: 'GitHub / GitLab 研发协作 MCP',
    slug: 'enterprise_git_devops',
    description: '检索私有仓库代码、Issue 与 PR 评审意见；合并 PR、关闭工单或触发发布流水线受高危审批护栏管控。',
    homepage_url: 'https://github.com/modelcontextprotocol/servers',
    transport: 'streamable_http',
    endpoint_url: 'http://git-mcp.internal:8093/mcp',
    auth_type: 'bearer',
    tool_allowlist: ['search_code', 'list_issues', 'get_pull_request', 'merge_pull_request', 'trigger_deploy'],
    require_approval_tools: ['merge_pull_request', 'trigger_deploy'],
    badge: '研发效能',
  },
  {
    id: 'tpl-ticket-jira',
    category: '客服工单',
    name: '内部工单 / Jira 协作 MCP',
    slug: 'enterprise_issue_tracker',
    description: '按客户或模块聚合未闭环工单与 SLA 统计；批量指派、流转状态或删除工单前弹出管理员确认。',
    homepage_url: 'https://modelcontextprotocol.io/docs',
    transport: 'streamable_http',
    endpoint_url: 'http://ticket-mcp.internal:8094/mcp',
    auth_type: 'api_key',
    tool_allowlist: ['list_tickets', 'get_ticket_detail', 'search_sla_breaches', 'transition_ticket', 'delete_ticket'],
    require_approval_tools: ['transition_ticket', 'delete_ticket'],
    badge: '工单 SLA',
  },
]
