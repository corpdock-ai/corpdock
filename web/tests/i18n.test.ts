import test from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MESSAGES, formatCoreMessage } from '../src/i18n/coreMessages.ts'
import { translateText } from '../src/i18n/translator.ts'
import { normalizeLocale } from '../src/i18n/types.ts'
import enBundle from '../src/i18n/locales/en.ts'
import jaBundle from '../src/i18n/locales/ja.ts'

test('CORE_MESSAGES maintains 100% key parity across zh-CN, en, and ja', () => {
  const zhKeys = Object.keys(CORE_MESSAGES['zh-CN']).sort()
  const enKeys = Object.keys(CORE_MESSAGES.en).sort()
  const jaKeys = Object.keys(CORE_MESSAGES.ja).sort()

  assert.deepEqual(enKeys, zhKeys, 'en keys must match zh-CN keys')
  assert.deepEqual(jaKeys, zhKeys, 'ja keys must match zh-CN keys')

  for (const k of zhKeys) {
    assert.ok((CORE_MESSAGES.en as Record<string, string>)[k].trim().length > 0, `empty en value for ${k}`)
    assert.ok((CORE_MESSAGES.ja as Record<string, string>)[k].trim().length > 0, `empty ja value for ${k}`)
  }
})

test('formatCoreMessage interpolates parameters cleanly across all 3 locales', () => {
  assert.equal(formatCoreMessage('zh-CN', 'orgPicker.confirm', { count: 3 }), '确认选择 (3)')
  assert.equal(formatCoreMessage('en', 'orgPicker.confirm', { count: 3 }), 'Confirm (3)')
  assert.equal(formatCoreMessage('ja', 'orgPicker.confirm', { count: 3 }), '選択を確定 (3)')
})

test('translateText translates exact phrases, dynamic counts, and compound UI text in en and ja', () => {
  // Exact phrases
  assert.equal(translateText('知识库', 'en', enBundle), 'Knowledge Base')
  assert.equal(translateText('知识库', 'ja', jaBundle), 'ナレッジベース')
  assert.equal(translateText('计费与企业积分中心', 'en', enBundle), 'Billing & Enterprise Credits')
  assert.equal(translateText('计费与企业积分中心', 'ja', jaBundle), '課金・エンタープライズクレジット')

  // Dynamic patterns
  assert.equal(translateText('20 个节点 · 18 条关系', 'en', enBundle), '20 nodes · 18 relations')
  assert.equal(translateText('20 个节点 · 18 条关系', 'ja', jaBundle), '20 ノード · 18 関係')
  assert.equal(translateText('2,470.93 / 100,000 积分 (2%)', 'en', enBundle), '2,470.93 / 100,000 Credits (2%)')
  assert.equal(translateText('2,470.93 / 100,000 积分 (2%)', 'ja', jaBundle), '2,470.93 / 100,000 クレジット (2%)')
  assert.equal(translateText('默认 · DeepSeek V4.1 Flash', 'en', enBundle), 'Default · DeepSeek V4.1 Flash')
  assert.equal(translateText('默认 · DeepSeek V4.1 Flash', 'ja', jaBundle), '標準 · DeepSeek V4.1 Flash')

  // Leading/trailing whitespace preserved
  assert.equal(translateText(' 全部 ', 'en', enBundle), ' All ')
  assert.equal(translateText(' 知识库', 'ja', jaBundle), ' ナレッジベース')

  // Compound phrases
  assert.equal(translateText('总公司（全员） · 管理员', 'en', enBundle), 'Company-wide (All) · Admin')
  assert.equal(translateText('总公司（全员） · 管理员', 'ja', jaBundle), '全社（全員） · 管理者')

  // Pure filenames untouched
  assert.equal(translateText('2026_Q4_区域营收多模态分析报告.pdf', 'en', enBundle), '2026_Q4_区域营收多模态分析报告.pdf')

  // Split JSX text-node wrappers (e.g. "可用助手 ({n})", "{docs} 篇文档 · {chunks} 段内容")
  assert.equal(translateText('可用助手 (', 'en', enBundle), 'Available Agents (')
  assert.equal(translateText(' 篇文档 · ', 'en', enBundle), ' docs · ')
  assert.equal(translateText(' 篇文档 · ', 'ja', jaBundle), ' 件の文書 · ')
  assert.equal(translateText('企坞翠绿（默认）', 'en', enBundle), 'CorpDock Emerald')
  assert.equal(translateText('✓ 已绑定', 'en', enBundle), '✓ Bound')

  // Zero-Frankenstein guard: unknown user prose must NOT become half-Chinese/half-English
  const unknownUserTitle = '请帮我查一下今年华东区域销售汇总并生成报表'
  assert.equal(translateText(unknownUserTitle, 'en', enBundle), unknownUserTitle)

  // Round-2 polish patterns (Automations status bar, credits, sidebar expand, starter packs)
  assert.equal(translateText('部门开箱包', 'en', enBundle), 'Department Starter Packs')
  assert.equal(translateText('部门开箱包', 'ja', jaBundle), '部署別スターターパック')
  assert.equal(translateText('调度中 3 项', 'en', enBundle), '3 active')
  assert.equal(translateText('调度中 3 项', 'ja', jaBundle), '稼働中 3 件')
  assert.equal(translateText('近 7 天执行 12 次', 'en', enBundle), '12 runs (last 7d)')
  assert.equal(translateText('剩余 97,526.7 积分', 'ja', jaBundle), '残り 97,526.7 クレジット')
  assert.equal(translateText('展开更多对话 (15 / 35)', 'en', enBundle), 'Show more chats (15 / 35)')
})

test('normalizeLocale maps language variants cleanly', () => {
  assert.equal(normalizeLocale('en-US'), 'en')
  assert.equal(normalizeLocale('ja-JP'), 'ja')
  assert.equal(normalizeLocale('zh-CN'), 'zh-CN')
  assert.equal(normalizeLocale(''), 'zh-CN')
})

test('notifications display filenames with replacement characters literally', () => {
  assert.equal(formatCoreMessage('en', 'notice.done', { count: 2, file: '$&-$$.txt' }), '$&-$$.txt added. Chunks: 2.')
})
