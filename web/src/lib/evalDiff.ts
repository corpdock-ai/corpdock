export interface EvalCaseDiffInput {
  case_id: string
  name: string
  passed: boolean
  score: number
  latency_ms: number
}

export interface EvalRunDiffInput {
  id: string
  model_id: string
  pass_rate: number
  avg_latency_ms: number
  results: EvalCaseDiffInput[]
}

export interface EvalCaseDelta {
  case_id: string
  name: string
  status: 'regressed' | 'fixed' | 'stable_pass' | 'stable_fail' | 'added'
  prev_passed?: boolean
  curr_passed: boolean
  score_delta: number
  latency_delta_ms: number
}

export interface EvalRunDiffSummary {
  baseline_id: string
  current_id: string
  pass_rate_delta: number
  latency_delta_ms: number
  regressed_count: number
  fixed_count: number
  stable_pass_count: number
  stable_fail_count: number
  cases: EvalCaseDelta[]
}

export function computeEvalRunDiff(
  baseline: EvalRunDiffInput,
  current: EvalRunDiffInput,
): EvalRunDiffSummary {
  const prevMap = new Map<string, EvalCaseDiffInput>()
  for (const r of baseline.results || []) {
    prevMap.set(r.case_id || r.name, r)
  }

  let regressed = 0
  let fixed = 0
  let stablePass = 0
  let stableFail = 0
  const cases: EvalCaseDelta[] = []

  for (const cur of current.results || []) {
    const key = cur.case_id || cur.name
    const prev = prevMap.get(key)
    if (!prev) {
      if (cur.passed) stablePass++
      else stableFail++
      cases.push({
        case_id: cur.case_id,
        name: cur.name,
        status: 'added',
        curr_passed: cur.passed,
        score_delta: cur.score,
        latency_delta_ms: 0,
      })
      continue
    }
    let status: EvalCaseDelta['status']
    if (prev.passed && !cur.passed) {
      status = 'regressed'
      regressed++
    } else if (!prev.passed && cur.passed) {
      status = 'fixed'
      fixed++
    } else if (cur.passed) {
      status = 'stable_pass'
      stablePass++
    } else {
      status = 'stable_fail'
      stableFail++
    }
    cases.push({
      case_id: cur.case_id,
      name: cur.name,
      status,
      prev_passed: prev.passed,
      curr_passed: cur.passed,
      score_delta: Number((cur.score - prev.score).toFixed(1)),
      latency_delta_ms: Math.round(cur.latency_ms - prev.latency_ms),
    })
  }

  // Put regressions first, then fixes, then remaining cases
  const order: Record<EvalCaseDelta['status'], number> = {
    regressed: 0,
    fixed: 1,
    stable_fail: 2,
    added: 3,
    stable_pass: 4,
  }
  cases.sort((a, b) => order[a.status] - order[b.status])

  return {
    baseline_id: baseline.id,
    current_id: current.id,
    pass_rate_delta: Number((current.pass_rate - baseline.pass_rate).toFixed(1)),
    latency_delta_ms: Math.round(current.avg_latency_ms - baseline.avg_latency_ms),
    regressed_count: regressed,
    fixed_count: fixed,
    stable_pass_count: stablePass,
    stable_fail_count: stableFail,
    cases,
  }
}
