export interface DeptBudgetForecastInput {
  id: string
  name: string
  budget_usd: number
  used_usd: number
}

export interface DeptOverspendRisk {
  id: string
  name: string
  budgetUsd: number
  usedUsd: number
  projectedUsd: number
  projectedPct: number
}

export interface MonthEndBillingForecast {
  dayOfMonth: number
  daysInMonth: number
  totalBudgetUsd: number
  totalUsedUsd: number
  dailyBurnUsd: number
  projectedTotalUsd: number
  projectedPct: number
  atRiskDepts: DeptOverspendRisk[]
}

export function forecastMonthEndBilling(
  depts: DeptBudgetForecastInput[],
  dayOfMonth: number,
  daysInMonth: number,
): MonthEndBillingForecast {
  const safeDaysInMonth = Math.max(28, Math.min(31, Math.round(daysInMonth || 30)))
  const safeDay = Math.max(1, Math.min(safeDaysInMonth, Math.round(dayOfMonth || 1)))
  const multiplier = safeDaysInMonth / safeDay

  let totalBudgetUsd = 0
  let totalUsedUsd = 0
  const atRiskDepts: DeptOverspendRisk[] = []

  for (const d of depts || []) {
    const budget = Math.max(0, Number(d.budget_usd || 0))
    const used = Math.max(0, Number(d.used_usd || 0))
    totalBudgetUsd += budget
    totalUsedUsd += used
    if (budget > 0) {
      const proj = Math.round(used * multiplier * 100) / 100
      const projPct = Math.round((proj / budget) * 100)
      if (projPct >= 85) {
        atRiskDepts.push({
          id: d.id,
          name: d.name,
          budgetUsd: budget,
          usedUsd: used,
          projectedUsd: proj,
          projectedPct: projPct,
        })
      }
    }
  }

  atRiskDepts.sort((a, b) => b.projectedPct - a.projectedPct)
  const dailyBurnUsd = Math.round((totalUsedUsd / safeDay) * 1000) / 1000
  const projectedTotalUsd = Math.round(totalUsedUsd * multiplier * 100) / 100
  const projectedPct = totalBudgetUsd > 0 ? Math.round((projectedTotalUsd / totalBudgetUsd) * 100) : 0

  return {
    dayOfMonth: safeDay,
    daysInMonth: safeDaysInMonth,
    totalBudgetUsd: Math.round(totalBudgetUsd * 100) / 100,
    totalUsedUsd: Math.round(totalUsedUsd * 100) / 100,
    dailyBurnUsd,
    projectedTotalUsd,
    projectedPct,
    atRiskDepts,
  }
}

/**
 * Render a clean Chinese Markdown monthly AI cost forecast brief suitable for
 * pasting directly into Feishu / DingTalk / WeCom finance or leadership groups.
 */
export function buildBillingForecastMarkdown(fc: MonthEndBillingForecast, reportDate?: string): string {
  const dateStr = reportDate || new Date().toISOString().slice(0, 10)
  const estCNY = Math.round(fc.projectedTotalUsd * 7.2 * 100) / 100
  const lines: string[] = [
    '# 企业 AI 月度费用预测简报（CorpDock 企坞）',
    '',
    `- 统计日期：${dateStr}（本月第 ${fc.dayOfMonth} / ${fc.daysInMonth} 天）`,
    `- 累计已用：$${fc.totalUsedUsd.toFixed(2)}（日均 $${fc.dailyBurnUsd.toFixed(3)}/天）`,
    `- 预计月末总计：$${fc.projectedTotalUsd.toFixed(2)}（约 ¥${estCNY.toFixed(2)}）`,
    `- 总月度预算：$${fc.totalBudgetUsd.toFixed(0)}（预计达成率 ${fc.projectedPct}%）`,
    '',
  ]

  if (fc.atRiskDepts.length === 0) {
    lines.push('## 部门预算风险评估')
    lines.push('')
    lines.push('- ✅ 各部门月末预计消耗均处于 85% 安全水位以内，无需紧急干预。')
  } else {
    lines.push(`## ⚠️ 高消耗预警部门（${fc.atRiskDepts.length} 个）`)
    lines.push('')
    for (const d of fc.atRiskDepts) {
      lines.push(
        `- **${d.name}**：当前已用 $${d.usedUsd.toFixed(2)} / 预算 $${d.budgetUsd.toFixed(0)}，预计月末 $${d.projectedUsd.toFixed(2)}（**${d.projectedPct}%**）`,
      )
    }
    lines.push('')
    lines.push('> 建议在「计费与配额 → 预算软降级策略」中启用超额自动切换轻量模型，防止月底账单失控。')
  }
  return lines.join('\n') + '\n'
}
