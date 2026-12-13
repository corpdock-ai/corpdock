import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSecurityRadarMarkdown } from '../src/lib/securityRadarReport.ts'

test('buildSecurityRadarMarkdown formats high-risk breakdown with targeted remediation advice', () => {
  const md = buildSecurityRadarMarkdown(
    {
      risk_level: 'high',
      total_alerts: 7,
      breakdown: [
        { action: 'rbac_denied', label: '越权访问拦截', count: 5, severity: 'high' },
        { action: 'dlp_redacted', label: '敏感信息自动脱敏', count: 2, severity: 'medium' },
      ],
    },
    '星辰科技',
    '2026-12-13',
  )
  assert.ok(md.includes('# 星辰科技 · 企业 AI 安全风控周报（近 7 日）'))
  assert.ok(md.includes('高关注'))
  assert.ok(md.includes('`rbac_denied`'))
  assert.ok(md.includes('`dlp_redacted`'))
  assert.ok(md.includes('敏感词/密钥脱敏引擎已自动拦截外泄'))
})

test('buildSecurityRadarMarkdown renders clean healthy verdict when breakdown is empty', () => {
  const md = buildSecurityRadarMarkdown({ risk_level: 'low', total_alerts: 0, breakdown: [] }, '企坞', '2026-12-13')
  assert.ok(md.includes('低风险稳态'))
  assert.ok(md.includes('未检测到高风险越权拦截'))
})

test('buildSecurityRadarMarkdown provides fallback advice for custom audit actions', () => {
  const md = buildSecurityRadarMarkdown({
    risk_level: 'medium',
    total_alerts: 1,
    breakdown: [{ action: 'custom_event', label: '自定义|事件', count: 1, severity: 'low' }],
  })
  assert.ok(md.includes('自定义｜事件'))
  assert.ok(md.includes('抽检复核'))
})
