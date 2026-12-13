import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAgentBlueprint, serializeAgentBlueprint } from '../src/lib/agentBlueprint.ts'

test('serializeAgentBlueprint creates a clean zero-secret blueprint and strips extra secret fields', () => {
  const bp = serializeAgentBlueprint({
    name: '合同审查助手',
    description: '法务红线审查',
    system_prompt: '你是资深企业法务顾问',
    sandbox_enabled: true,
    starter_prompts: ['审查付款条款', ''],
    allowed_tools: ['kb_search', 'kb_read_doc'],
    temperature: 0.2,
    max_steps: 10,
    ...({ api_key: 'sk-should-not-leak' } as any),
  })
  assert.equal(bp.format, 'corpdock-agent-blueprint-v1')
  assert.equal(bp.zero_secret, true)
  assert.deepEqual(bp.agent.starter_prompts, ['审查付款条款'])
  assert.equal('api_key' in (bp.agent as any), false)
})

test('parseAgentBlueprint round-trips serialized blueprint cleanly', () => {
  const bp = serializeAgentBlueprint({
    name: '销售标书助手',
    description: '核对标书资质与废标项',
    system_prompt: '你是招投标合规专家',
    sandbox_enabled: false,
    avatar_color: '#1D4ED8',
    temperature: 0.4,
    max_output_tokens: 8192,
    max_steps: 20,
    approval_policy: 'confirm_writes',
    require_approval_tools: ['sandbox_bash', 'wiki_write_page'],
    compaction_threshold_pct: 80,
    keep_recent_turns: 6,
    tool_output_max_chars: 12000,
    tool_timeout_sec: 120,
    enable_loop_guard: true,
  })
  const res = parseAgentBlueprint(JSON.stringify(bp))
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.payload.name, '销售标书助手')
    assert.equal(res.payload.avatar_color, '#1D4ED8')
    assert.equal(res.payload.max_output_tokens, 8192)
    assert.equal(res.payload.max_steps, 20)
    assert.equal(res.payload.approval_policy, 'confirm_writes')
    assert.deepEqual(res.payload.require_approval_tools, ['sandbox_bash', 'wiki_write_page'])
    assert.equal(res.payload.compaction_threshold_pct, 80)
    assert.equal(res.payload.keep_recent_turns, 6)
    assert.equal(res.payload.tool_output_max_chars, 12000)
    assert.equal(res.payload.tool_timeout_sec, 120)
    assert.equal(res.payload.enable_loop_guard, true)
  }
})

test('parseAgentBlueprint rejects malformed JSON and missing required fields', () => {
  assert.equal(parseAgentBlueprint('{bad json').ok, false)
  assert.equal(parseAgentBlueprint(JSON.stringify({ agent: { name: '无提示词' } })).ok, false)
  assert.equal(parseAgentBlueprint(JSON.stringify({ agent: { system_prompt: '无名称' } })).ok, false)
})
