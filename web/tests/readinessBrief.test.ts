import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReadinessBriefMarkdown,
  mapReadinessPillarToSection,
  type ReadinessBriefResp,
} from '../src/lib/readinessBrief.ts'

test('mapReadinessPillarToSection maps all 6 enterprise pillars to valid settings sections', () => {
  assert.equal(mapReadinessPillarToSection('identity_rbac'), 'org')
  assert.equal(mapReadinessPillarToSection('model_failover'), 'models')
  assert.equal(mapReadinessPillarToSection('knowledge_governance'), 'vectorstore')
  assert.equal(mapReadinessPillarToSection('tri_im_channels'), 'channels')
  assert.equal(mapReadinessPillarToSection('security_dlp'), 'security')
  assert.equal(mapReadinessPillarToSection('audit_observability'), 'traces_audit')
  assert.equal(mapReadinessPillarToSection('unknown_pillar'), 'security')
})

test('buildReadinessBriefMarkdown renders scorecard table and recommendations cleanly', () => {
  const sample: ReadinessBriefResp = {
    score: 75,
    grade: 'B',
    generated_at: '2026-12-13T23:00:00Z',
    pillars: [
      { key: 'identity_rbac', label: '组织与 RBAC 隔离', score: 15, max: 15, status: 'ready' },
      { key: 'tri_im_channels', label: '三端 IM 办公群融合', score: 5, max: 10, status: 'attention' },
    ],
    recommendations: ['建议增配 1 个备用对话模型', '建议接入飞书/钉钉/企微办公群'],
  }
  const md = buildReadinessBriefMarkdown(sample, '0.1.205')
  assert.match(md, /v0\.1\.205/)
  assert.match(md, /75\/100（B 级）/)
  assert.match(md, /组织与 RBAC 隔离 \| 15\/15 \| ✅ 已就绪/)
  assert.match(md, /三端 IM 办公群融合 \| 5\/10 \| ⚠️ 待优化/)
  assert.match(md, /建议增配 1 个备用对话模型/)
})

test('buildReadinessBriefMarkdown outputs ready banner when zero recommendations remain', () => {
  const perfect: ReadinessBriefResp = {
    score: 100,
    grade: 'A+',
    pillars: [{ key: 'identity_rbac', label: '组织与 RBAC 隔离', score: 15, max: 15, status: 'ready' }],
    recommendations: [],
  }
  const md = buildReadinessBriefMarkdown(perfect)
  assert.match(md, /全部 6 项企业生产就绪指标均已达标/)
  assert.doesNotMatch(md, /优先优化建议/)
})
