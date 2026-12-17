import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RUNTIME_SCENARIO_PRESETS,
  classifyAutoResumePrompt,
  classifyContextHealth,
  computeContextSegments,
  countPendingApprovals,
  estimateAgentStaticContextBudget,
  extractLatestTodoPlan,
  formatApprovalIntent,
  formatApprovalKindMeta,
  formatDurationMs,
  formatElapsedWait,
  formatTodoPlanMarkdown,
  formatTokenCount,
  getComposerPlaceholder,
  inferModelContextWindow,
  parseSlashCompactCommand,
  parseSlashMaxCommand,
  parseSlashPinCommand,
  summarizeToolArgs,
} from '../src/lib/agentRuntime.ts'

test('formatTokenCount formats tokens cleanly across raw, K, and M ranges', () => {
  assert.equal(formatTokenCount(0), '0')
  assert.equal(formatTokenCount(850), '850')
  assert.equal(formatTokenCount(1840), '1.8K')
  assert.equal(formatTokenCount(42300), '42K')
  assert.equal(formatTokenCount(128000), '128K')
  assert.equal(formatTokenCount(1250000), '1.3M')
})

test('classifyContextHealth classifies healthy, warning, and critical thresholds cleanly', () => {
  assert.equal(classifyContextHealth(22, 75).tone, 'emerald')
  assert.equal(classifyContextHealth(22, 75).shouldSuggestCompact, false)
  assert.equal(classifyContextHealth(62, 75).tone, 'amber')
  assert.equal(classifyContextHealth(62, 75).shouldSuggestCompact, true)
  assert.equal(classifyContextHealth(78, 75).tone, 'rose')
  assert.equal(classifyContextHealth(78, 75).shouldSuggestCompact, true)
})

test('computeContextSegments caps total percentage at 100% and preserves 4 categories', () => {
  const segs = computeContextSegments({
    system_tokens: 4000,
    skills_tokens: 2000,
    compacted_summary_tokens: 1500,
    history_tokens: 12000,
    tool_results_tokens: 8000,
    max_context_tokens: 100000,
  })
  assert.equal(segs.length, 4)
  assert.equal(segs[0].tokens, 6000)
  const sum = segs.reduce((acc, s) => acc + s.pct, 0)
  assert.ok(sum > 27 && sum <= 100)
})

test('parseSlashCompactCommand extracts optional focus guidance cleanly', () => {
  assert.deepEqual(parseSlashCompactCommand('/compact'), { isCompact: true, focus: '' })
  assert.deepEqual(parseSlashCompactCommand('  /COMPACT 保留差旅金额与产物路径  '), {
    isCompact: true,
    focus: '保留差旅金额与产物路径',
  })
  assert.deepEqual(parseSlashCompactCommand('/compactness'), { isCompact: false, focus: '' })
  assert.deepEqual(parseSlashCompactCommand('普通提问'), { isCompact: false, focus: '' })
})

test('formatApprovalKindMeta distinguishes skill, builtin_tool, and mcp approvals', () => {
  const sk = formatApprovalKindMeta('skill', '财务核验')
  assert.equal(sk.tone, 'indigo')
  assert.match(sk.badge, /财务核验/)
  assert.equal(formatApprovalKindMeta('builtin_tool').tone, 'amber')
  assert.equal(formatApprovalKindMeta('mcp').tone, 'rose')
})

test('formatDurationMs formats milliseconds, seconds, and minutes cleanly', () => {
  assert.equal(formatDurationMs(0), '')
  assert.equal(formatDurationMs(340), '340ms')
  assert.equal(formatDurationMs(1840), '1.8s')
  assert.equal(formatDurationMs(75000), '1m15s')
})

test('summarizeToolArgs extracts concise human-readable summaries across tools', () => {
  assert.equal(summarizeToolArgs('kb_search', JSON.stringify({ query: '2026 北京出差住宿标准' })), '2026 北京出差住宿标准')
  assert.equal(
    summarizeToolArgs('sandbox_bash', JSON.stringify({ command: '# comment\npython3 scripts/report.py --month 12' })),
    'python3 scripts/report.py --month 12',
  )
  assert.equal(
    summarizeToolArgs('sandbox_write_file', JSON.stringify({ path: 'outputs/周报模板.html', content: '<html>' })),
    'outputs/周报模板.html',
  )
  assert.equal(
    summarizeToolArgs('skill_run_script', JSON.stringify({ slug: 'excel-data-report', script_path: 'scripts/analyze.py' })),
    'excel-data-report / scripts/analyze.py',
  )
  assert.equal(summarizeToolArgs('kb_search', '{not json'), '')
})

test('parseSlashMaxCommand extracts clamped step limit and prompt remainder', () => {
  assert.deepEqual(parseSlashMaxCommand('/max 25 深度分析季度报表'), {
    isMax: true,
    maxSteps: 25,
    rest: '深度分析季度报表',
  })
  assert.deepEqual(parseSlashMaxCommand('/max 99 冲刺任务'), {
    isMax: true,
    maxSteps: 30,
    rest: '冲刺任务',
  })
  assert.deepEqual(parseSlashMaxCommand('/max 1 极短'), {
    isMax: true,
    maxSteps: 2,
    rest: '极短',
  })
  assert.deepEqual(parseSlashMaxCommand('普通问题'), { isMax: false, maxSteps: 0, rest: '' })
})

test('extractLatestTodoPlan returns the newest todo_write plan with progress metrics', () => {
  const plan = extractLatestTodoPlan([
    {
      kind: 'tool',
      tool: 'todo_write',
      args: JSON.stringify({
        todos: [
          { title: '旧计划', status: 'pending' },
        ],
      }),
    },
    {
      kind: 'tool',
      tool: 'todo_write',
      args: JSON.stringify({
        todos: [
          { title: '拉取销售表', status: 'completed' },
          { title: '生成趋势图', status: 'in_progress' },
          { title: '导出汇总报告', status: 'pending' },
        ],
      }),
    },
  ])
  assert.ok(plan)
  assert.equal(plan?.doneCount, 1)
  assert.equal(plan?.items.length, 3)
  assert.equal(plan?.currentTask, '生成趋势图')
})

test('parseSlashPinCommand parses rule pinning and clearing cleanly', () => {
  assert.deepEqual(parseSlashPinCommand('/pin 所有金额保留两位小数，单位万元'), {
    isPin: true,
    clear: false,
    rule: '所有金额保留两位小数，单位万元',
  })
  assert.deepEqual(parseSlashPinCommand('/pin clear'), { isPin: true, clear: true, rule: '' })
  assert.deepEqual(parseSlashPinCommand('/pin 清空'), { isPin: true, clear: true, rule: '' })
  assert.deepEqual(parseSlashPinCommand('普通对话'), { isPin: false, clear: false, rule: '' })
})

test('getComposerPlaceholder reflects active permission mode and running state', () => {
  assert.match(getComposerPlaceholder('auto_safe', true), /回复中/)
  assert.match(getComposerPlaceholder('ask', false), /纯只读问答模式/)
  assert.match(getComposerPlaceholder('plan_only', false), /只读规划模式/)
  assert.match(getComposerPlaceholder('confirm_writes', false), /写入确认模式/)
  assert.match(getComposerPlaceholder('full_access', false), /全权托管模式/)
  assert.match(getComposerPlaceholder('auto_safe', false), /Enter 发送/)
})

test('countPendingApprovals ignores resolved and locally resolved approval blocks', () => {
  const blocks = [
    { kind: 'approval', meta: { approval_id: 'apr-1', status: 'approved' } },
    { kind: 'approval', meta: { approval_id: 'apr-2', status: 'pending' } },
    { kind: 'approval', meta: { approval_id: 'apr-3' } },
    { kind: 'message', meta: {} },
  ]
  assert.equal(countPendingApprovals(blocks), 2)
  assert.equal(countPendingApprovals(blocks, ['apr-2']), 1)
  assert.equal(countPendingApprovals(blocks, ['apr-2', 'apr-3']), 0)
})

test('estimateAgentStaticContextBudget computes static prefix ratio and warns on oversized skills', () => {
  const light = estimateAgentStaticContextBudget({
    systemPrompt: '你是企业差旅与报销制度助手，请严格引用原文条款作答。',
    mountedSkillContents: ['# 差旅核验\n按一线城市标准 550 元核验。'],
    maxContextTokens: 200000,
    compactionThresholdPct: 75,
  })
  assert.equal(light.tone, 'emerald')
  assert.ok(light.staticPct < 5)
  assert.ok(light.availableForHistoryTokens > 140000)

  const heavy = estimateAgentStaticContextBudget({
    systemPrompt: '制度说明'.repeat(1000),
    mountedSkillContents: ['技能规范文本'.repeat(2500), '分析脚本模板'.repeat(2500)],
    maxContextTokens: 32000,
    compactionThresholdPct: 75,
  })
  assert.equal(heavy.tone, 'rose')
  assert.ok(heavy.staticPct >= 28)
})

test('formatApprovalIntent renders human-readable summaries for sandbox, wiki, skill and MCP tools', () => {
  const sh = formatApprovalIntent('sandbox_bash', JSON.stringify({ command: '# run\npython3 report.py' }))
  assert.match(sh.headline, /沙箱/)
  assert.equal(sh.details[0]?.value, 'python3 report.py')

  const sk = formatApprovalIntent('skill_read_file', JSON.stringify({ slug: 'excel-data-report', path: 'SKILL.md' }), '财务数据透视')
  assert.match(sk.headline, /财务数据透视/)
  assert.equal(sk.details[0]?.value, '@excel-data-report')

  const mcp = formatApprovalIntent('erp_update_price', JSON.stringify({ sku: 'SKU-01', price: 199 }))
  assert.equal(mcp.details.length, 2)
})

test('formatElapsedWait and formatTodoPlanMarkdown format durations and checklists cleanly', () => {
  assert.equal(formatElapsedWait(1000, 36000), '已等待 35s')
  assert.equal(formatElapsedWait(0, 125000), '已等待 2m 5s')
  const md = formatTodoPlanMarkdown([
    { title: '核对预算', status: 'completed' },
    { title: '生成图表', status: 'in_progress' },
    { title: '发送周报', status: 'pending' },
  ])
  assert.match(md, /- \[x\] 核对预算/)
  assert.match(md, /- \[ \] 生成图表 \*\(进行中\)\*/)
})

test('classifyAutoResumePrompt identifies HITL approve, arg-edited approve, and reject resume turns', () => {
  const ed = classifyAutoResumePrompt('我已主动修改参数（请以我修改后的参数为准）并批准执行了 `sandbox_bash`')
  assert.equal(ed?.approved, true)
  assert.equal(ed?.edited, true)
  const ok = classifyAutoResumePrompt('我已批准你执行 `sandbox_bash`（审批单 ap-1）')
  assert.equal(ok?.approved, true)
  assert.equal(ok?.edited, false)
  const rej = classifyAutoResumePrompt('我拒绝了你刚刚申请执行的工具 `sandbox_bash`')
  assert.equal(rej?.approved, false)
  assert.equal(classifyAutoResumePrompt('帮我查一下北京出差标准'), null)
})

test('RUNTIME_SCENARIO_PRESETS provides 3 bounded enterprise runtime profiles', () => {
  assert.equal(RUNTIME_SCENARIO_PRESETS.length, 3)
  for (const p of RUNTIME_SCENARIO_PRESETS) {
    assert.ok(p.maxIterations >= 2 && p.maxIterations <= 30)
    assert.ok(p.compactionThresholdPct >= 50 && p.compactionThresholdPct <= 95)
    assert.ok(p.temperature >= 0 && p.temperature <= 1)
    assert.equal(p.enableLoopGuard, true)
  }
  assert.equal(RUNTIME_SCENARIO_PRESETS[0].approvalPolicy, 'confirm_writes')
})

test('formatApprovalIntent handles malformed JSON and wiki/file write tools safely', () => {
  const bad = formatApprovalIntent('sandbox_bash', '{invalid json')
  assert.ok(bad.headline.length > 0)
  assert.equal(Array.isArray(bad.details), true)

  const wk = formatApprovalIntent('wiki_write_page', JSON.stringify({ title: '2026 差旅修订', slug: 'travel-2026' }))
  assert.match(wk.headline, /文档|Wiki/)
  assert.ok(wk.details.some((d) => d.value.includes('2026')))

  const fw = formatApprovalIntent('sandbox_write_file', JSON.stringify({ path: 'outputs/summary.html', content: '<h1>hi</h1>' }))
  assert.ok(fw.details.some((d) => d.value.includes('outputs/summary.html')))
})

test('computeContextSegments handles overflow (>100%) and zero window without NaN', () => {
  const over = computeContextSegments({
    system_tokens: 80000,
    skills_tokens: 40000,
    compacted_summary_tokens: 20000,
    history_tokens: 90000,
    tool_results_tokens: 50000,
    max_context_tokens: 100000,
  })
  const totalPct = over.reduce((acc, s) => acc + s.pct, 0)
  assert.ok(totalPct <= 100 && totalPct > 0)
  for (const s of over) {
    assert.equal(Number.isNaN(s.pct), false)
  }

  const zero = computeContextSegments({
    system_tokens: 500,
    skills_tokens: 0,
    compacted_summary_tokens: 0,
    history_tokens: 100,
    tool_results_tokens: 0,
    max_context_tokens: 0,
  })
  for (const s of zero) {
    assert.equal(Number.isNaN(s.pct), false)
  }
})

test('extractLatestTodoPlan and formatTodoPlanMarkdown handle empty and invalid inputs gracefully', () => {
  assert.equal(extractLatestTodoPlan([]), null)
  assert.equal(extractLatestTodoPlan([{ kind: 'tool', tool: 'todo_write', args: '{bad' }]), null)
  assert.equal(extractLatestTodoPlan([{ kind: 'tool', tool: 'kb_search', args: '{}' }]), null)
  assert.equal(formatTodoPlanMarkdown([]), '')
})

test('inferModelContextWindow mirrors backend 200K/1M/32K/128K model families', () => {
  assert.equal(inferModelContextWindow('deepseek-v4.1-flash'), 200000)
  assert.equal(inferModelContextWindow('claude-sonnet-4'), 200000)
  assert.equal(inferModelContextWindow('gemini-2.5-pro'), 1000000)
  assert.equal(inferModelContextWindow('llama3.3-70b'), 32768)
  assert.equal(inferModelContextWindow('qwen3-max'), 128000)
  assert.equal(inferModelContextWindow(''), 128000)
})
