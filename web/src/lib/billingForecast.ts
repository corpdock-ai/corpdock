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
