export interface TeamCostInput {
  headcount: number
  dailyQueriesPerUser: number
  workDaysPerMonth?: number
  avgInputTokens?: number
  avgOutputTokens?: number
  inputPricePerMUSD: number
  outputPricePerMUSD: number
  usdToCNY?: number
  saasSeatCNY?: number
}

export interface TeamCostEstimate {
  monthlyQueries: number
  monthlyTokens: number
  monthlyApiUSD: number
  monthlyApiCNY: number
  saasMonthlyCNY: number
  savedMonthlyCNY: number
  savedAnnualCNY: number
  savingsPct: number
}

export function estimateSMBMonthlyCost(input: TeamCostInput): TeamCostEstimate {
  const headcount = Math.max(1, Math.min(1000, Math.round(input.headcount || 1)))
  const dailyQ = Math.max(1, Math.min(200, Math.round(input.dailyQueriesPerUser || 1)))
  const workDays = Math.max(1, Math.min(31, Math.round(input.workDaysPerMonth || 22)))
  const avgIn = Math.max(100, input.avgInputTokens ?? 2200)
  const avgOut = Math.max(50, input.avgOutputTokens ?? 600)
  const inPrice = Math.max(0, Number(input.inputPricePerMUSD || 0))
  const outPrice = Math.max(0, Number(input.outputPricePerMUSD || 0))
  const fx = Math.max(1, Number(input.usdToCNY || 7.2))
  const saasSeat = Math.max(0, Number(input.saasSeatCNY ?? 198))

  const monthlyQueries = headcount * dailyQ * workDays
  const totalIn = monthlyQueries * avgIn
  const totalOut = monthlyQueries * avgOut
  const monthlyTokens = totalIn + totalOut

  const monthlyApiUSD = Math.round(((totalIn / 1_000_000) * inPrice + (totalOut / 1_000_000) * outPrice) * 100) / 100
  const monthlyApiCNY = Math.round(monthlyApiUSD * fx * 100) / 100
  const saasMonthlyCNY = Math.round(headcount * saasSeat * 100) / 100
  const savedMonthlyCNY = Math.max(0, Math.round((saasMonthlyCNY - monthlyApiCNY) * 100) / 100)
  const savedAnnualCNY = Math.round(savedMonthlyCNY * 12 * 100) / 100
  const savingsPct = saasMonthlyCNY > 0 ? Math.min(99, Math.max(0, Math.round((savedMonthlyCNY / saasMonthlyCNY) * 100))) : 0

  return {
    monthlyQueries,
    monthlyTokens,
    monthlyApiUSD,
    monthlyApiCNY,
    saasMonthlyCNY,
    savedMonthlyCNY,
    savedAnnualCNY,
    savingsPct,
  }
}
