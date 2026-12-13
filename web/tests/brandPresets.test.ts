import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BRAND_ACCENT_PRESETS,
  DEFAULT_WORKSPACE_BRANDING,
  buildWorkspacePageTitle,
  resolveBrandAccentHex,
} from '../src/lib/brandPresets.ts'

test('BRAND_ACCENT_PRESETS exposes 5 distinct valid hex palettes', () => {
  assert.equal(BRAND_ACCENT_PRESETS.length, 5)
  for (const p of BRAND_ACCENT_PRESETS) {
    assert.match(p.hex, /^#[0-9A-Fa-f]{6}$/)
  }
})

test('resolveBrandAccentHex resolves known presets and safely falls back to emerald', () => {
  assert.equal(resolveBrandAccentHex('ocean'), '#0284C7')
  assert.equal(resolveBrandAccentHex('indigo'), '#4F46E5')
  assert.equal(resolveBrandAccentHex('unknown-xss'), DEFAULT_WORKSPACE_BRANDING.accent_hex)
})

test('buildWorkspacePageTitle formats company name and subtitle cleanly', () => {
  assert.equal(
    buildWorkspacePageTitle({ company_name: '星辰科技', subtitle: '内部 AI 助手' }),
    '星辰科技 · 内部 AI 助手',
  )
  assert.equal(buildWorkspacePageTitle(null), '企坞 CorpDock · 企业 AI 办公工作台')
})
