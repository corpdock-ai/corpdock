export interface EnterprisePromptSnippet {
  id: string
  label: string
  snippet: string
}

export const ENTERPRISE_PROMPT_SNIPPETS: EnterprisePromptSnippet[] = [
  {
    id: 'citation',
    label: '强制标注制度出处',
    snippet: '【制度引文规范】涉及公司制度、流程或数字口径时，必须先检索知识库并在结论后标注来源文档名称与段落编号 [1][2]；知识库未覆盖时须明确告知“暂未查到相关制度条款”，严禁凭空编造。',
  },
  {
    id: 'finance_verify',
    label: '财务数据双核验',
    snippet: '【财务与报表规范】输出金额、税率或同比环比前，优先使用沙箱 Python/DuckDB 精确计算并复核加总口径，金额统一保留两位小数并注明单位（元/万元/USD）。',
  },
  {
    id: 'dlp_guard',
    label: '敏感信息脱敏守门',
    snippet: '【防泄密规范】严禁在回复中输出完整身份证号、银行卡号、手机号或生产系统密码/API Key；若原始数据含敏感字段，须自动打码脱敏展示。',
  },
  {
    id: 'hitl_confirm',
    label: '写操作前请示确认',
    snippet: '【高危写操作规范】在调用外部写入/修改/删除类 MCP 工具前，须先向员工清晰列出即将变更的目标对象、字段与影响范围，等待审批确认后再执行。',
  },
  {
    id: 'exec_summary',
    label: '结论先行三段式',
    snippet: '【表达风格】始终保持与提问一致的语言，遵循「核心结论 → 关键依据/数据明细 → 下一步建议」三段式结构，精炼专业、避免冗长铺垫。',
  },
]

/**
 * Appends an enterprise guardrail snippet to a system prompt cleanly without duplicating it.
 */
export function appendGuardrailSnippet(currentPrompt: string, snippet: string): { text: string; added: boolean } {
  const cur = (currentPrompt || '').trim()
  const snip = (snippet || '').trim()
  if (!snip) return { text: currentPrompt, added: false }
  if (cur.includes(snip)) return { text: currentPrompt, added: false }
  if (!cur) return { text: snip, added: true }
  return { text: `${cur}\n\n${snip}`, added: true }
}
