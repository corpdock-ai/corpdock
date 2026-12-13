import type { BillingSummaryResp } from './api'
import { DEFAULT_CREDITS_PER_USD, formatCredits, usdToCredits } from './credits.ts'

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildBillingStatementHTML(data: BillingSummaryResp, generatedDate?: string): string {
  const date = esc(generatedDate || new Date().toISOString().slice(0, 10))
  const w = data.wallet || { balance_credits: 0, credits_per_usd: DEFAULT_CREDITS_PER_USD, low_balance_alert: 500 }
  const rate = w.credits_per_usd && w.credits_per_usd > 0 ? w.credits_per_usd : DEFAULT_CREDITS_PER_USD
  const t = data.totals || { total_tokens: 0, prompt_tokens: 0, completion_tokens: 0, cost_usd: 0, credits_consumed: 0 }

  const deptRows = (data.by_department || [])
    .map((d) => {
      const pct = d.monthly_budget_usd > 0 ? Math.min(100, Math.round((d.used_budget_usd / d.monthly_budget_usd) * 100)) : 0
      const usedCr = usdToCredits(d.used_budget_usd, rate)
      const budgetCr = usdToCredits(d.monthly_budget_usd, rate)
      return `<tr>
        <td><strong>${esc(d.department_name)}</strong></td>
        <td style="text-align:center">${d.member_count} 人</td>
        <td style="text-align:right">${formatCredits(usedCr)} / ${formatCredits(budgetCr)} 积分</td>
        <td style="text-align:center">${pct}%</td>
        <td style="text-align:right">${formatCredits(d.credits_used || 0, { decimals: 2 })} 积分</td>
      </tr>`
    })
    .join('')

  const modelRows = (data.by_model || [])
    .map(
      (m) => `<tr>
        <td class="mono">${esc(m.model_id)}</td>
        <td style="text-align:center">${m.calls} 次</td>
        <td style="text-align:right">${(m.prompt_tokens || 0).toLocaleString()} / ${(m.completion_tokens || 0).toLocaleString()}</td>
        <td style="text-align:right">${formatCredits(m.credits_used || 0, { decimals: 3 })} 积分</td>
      </tr>`,
    )
    .join('')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>企坞 CorpDock · 企业 AI 积分与额度对账报表 (${date})</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#18181B;background:#fff;margin:28px auto;max-width:860px;line-height:1.6;padding:0 18px}
  .hdr{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0D9468;padding-bottom:14px;margin-bottom:20px}
  .hdr h1{margin:0;font-size:21px}
  .hdr .sub{font-size:12px;color:#52525B;margin-top:3px}
  .badge{background:#EEF7F3;color:#0B7A56;border:1px solid #C5E6D8;border-radius:10px;padding:6px 14px;font-size:12px;font-weight:600}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
  .kpi{border:1px solid #E5E7EB;border-radius:10px;padding:12px;background:#FAFAFA}
  .kpi small{display:block;font-size:11px;color:#71717A}
  .kpi b{display:block;font-size:18px;margin-top:4px;color:#18181B;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  h2{font-size:14px;margin:20px 0 8px;color:#18181B}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th,td{border:1px solid #E5E7EB;padding:7px 10px;text-align:left}
  th{background:#F8FAFC;color:#3F3F46;font-weight:600}
  .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
  .foot{margin-top:26px;padding-top:12px;border-top:1px dashed #D4D4D8;font-size:11.5px;color:#71717A;display:flex;justify-content:space-between}
  @media print{body{margin:10mm}}
</style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>企坞 CorpDock · 企业 AI 积分与额度月度对账报表</h1>
      <div class="sub">供企业管理层、财务与 IT 管理员月度积分核销及额度复核使用</div>
    </div>
    <div class="badge">对账日期：${date}</div>
  </div>
  <div class="grid">
    <div class="kpi"><small>主积分池余额</small><b>${formatCredits(w.balance_credits || 0, { withUnit: true })}</b></div>
    <div class="kpi"><small>累计消耗积分</small><b>${formatCredits(t.credits_consumed || 0, { decimals: 2, withUnit: true })}</b></div>
    <div class="kpi"><small>累计真实 Tokens</small><b>${(t.total_tokens || 0).toLocaleString()}</b></div>
    <div class="kpi"><small>低余额预警线</small><b>${formatCredits(w.low_balance_alert || 500, { withUnit: true })}</b></div>
  </div>
  <h2>一、 各部门月度积分额度与实耗明细</h2>
  <table>
    <thead><tr><th>部门名称</th><th style="text-align:center">人数</th><th style="text-align:right">已用 / 月度上限 (积分)</th><th style="text-align:center">使用率</th><th style="text-align:right">累计消耗积分</th></tr></thead>
    <tbody>${deptRows || '<tr><td colspan="5" style="text-align:center;color:#71717A">暂无部门消费明细</td></tr>'}</tbody>
  </table>
  <h2>二、 各大模型调用积分拆分</h2>
  <table>
    <thead><tr><th>模型 ID</th><th style="text-align:center">调用次数</th><th style="text-align:right">输入 / 输出 Tokens</th><th style="text-align:right">扣除积分</th></tr></thead>
    <tbody>${modelRows || '<tr><td colspan="4" style="text-align:center;color:#71717A">暂无模型调用记录</td></tr>'}</tbody>
  </table>
  <div class="foot">
    <span>核算口径：模型内部单价由「模型管理」统一维护，全站统一按积分结算 · 预警线 ${formatCredits(w.low_balance_alert || 500)} 积分</span>
    <span>由企坞 CorpDock 自动生成</span>
  </div>
</body>
</html>`
}
