import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyRolloutHTML, buildCompanyRolloutMarkdown } from '../src/lib/rolloutKit.ts'

test('buildCompanyRolloutMarkdown includes portal URL, KBs, agents, and 3-step quick start', () => {
  const md = buildCompanyRolloutMarkdown({
    portalUrl: 'https://ai.example.com',
    companyKBs: [{ name: '公司通用制度与员工手册', doc_count: 12 }],
    topAgents: [{ name: '企业制度与合规助手', queries_30d: 40 }],
    configuredIMCount: 2,
    generatedDate: '2026-12-13',
  })
  assert.match(md, /https:\/\/ai\.example\.com/)
  assert.match(md, /\*\*公司通用制度与员工手册\*\*（12 篇文档）/)
  assert.match(md, /企业制度与合规助手/)
  assert.match(md, /飞书\/钉钉\/企业微信/)
  assert.match(md, /\/compact/)
  assert.match(md, /人工确认卡/)
})

test('buildCompanyRolloutHTML produces standalone printable HTML and escapes XSS chars', () => {
  const html = buildCompanyRolloutHTML({
    portalUrl: 'http://localhost:3000',
    companyKBs: [{ name: '<script>alert(1)</script>制度库', doc_count: 3 }],
    topAgents: [{ name: '财务助手' }],
    configuredIMCount: 0,
    generatedDate: '2026-12-13',
  })
  assert.match(html, /<!doctype html>/)
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;制度库/)
  assert.match(html, /财务助手/)
  assert.match(html, /\/uncompact/)
  assert.match(html, /人工确认卡/)
})

test('buildCompanyRolloutMarkdown handles empty KB and agent lists gracefully', () => {
  const md = buildCompanyRolloutMarkdown({
    portalUrl: 'http://localhost:3000',
    companyKBs: [],
    topAgents: [],
    configuredIMCount: 0,
  })
  assert.match(md, /三步快速上手/)
  assert.doesNotMatch(md, /已就绪企业知识库/)
})
