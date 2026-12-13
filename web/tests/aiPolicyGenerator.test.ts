import test from 'node:test'
import assert from 'node:assert/strict'
import { generateEnterpriseAIPolicyMarkdown } from '../src/lib/aiPolicyGenerator.ts'

test('generateEnterpriseAIPolicyMarkdown renders all 5 chapters with live DLP and score details', () => {
  const md = generateEnterpriseAIPolicyMarkdown({
    companyName: '星辰科技',
    effectiveDate: '2026-12-13',
    dlpEnabled: true,
    customDlpTermCount: 12,
    blockHighRiskSkill: true,
    defaultPermissionMode: 'default_safe',
    memoryEnabled: true,
    memoryWriteMode: 'explicit_only',
    complianceScore: 92,
    complianceGrade: 'A+',
  })
  assert.match(md, /星辰科技 企业 AI 办公平台安全与合规使用管理制度/)
  assert.match(md, /92\/100（A\+ 级）/)
  assert.match(md, /12 条企业自定义机密词/)
  assert.match(md, /token_version/)
  assert.match(md, /第五章 预算额度、外链分享与合规审计/)
})

test('generateEnterpriseAIPolicyMarkdown handles plan_only and disabled memory cleanly', () => {
  const md = generateEnterpriseAIPolicyMarkdown({
    dlpEnabled: false,
    customDlpTermCount: 0,
    blockHighRiskSkill: false,
    defaultPermissionMode: 'plan_only',
    memoryEnabled: false,
    memoryWriteMode: 'auto',
  })
  assert.match(md, /本公司 企业 AI 办公平台安全与合规使用管理制度/)
  assert.match(md, /只读规划模式/)
  assert.match(md, /当前已关闭跨会话长期记忆/)
})

test('generateEnterpriseAIPolicyMarkdown supports full_access mode label', () => {
  const md = generateEnterpriseAIPolicyMarkdown({
    companyName: '测试企业',
    dlpEnabled: true,
    customDlpTermCount: 3,
    blockHighRiskSkill: true,
    defaultPermissionMode: 'full_access',
    memoryEnabled: true,
    memoryWriteMode: 'auto',
  })
  assert.match(md, /高效授权模式/)
})
