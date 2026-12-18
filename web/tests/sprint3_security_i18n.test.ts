import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPrintableChatHTML, escapeHTML } from '../src/lib/exportChat.ts'
import { translateText } from '../src/i18n/translator.ts'
import { detectInitialLocale } from '../src/i18n/types.ts'
import enBundle from '../src/i18n/locales/en.ts'
import jaBundle from '../src/i18n/locales/ja.ts'

test('Issue #13/#17: buildPrintableChatHTML escapes agent name and turns against Stored XSS', () => {
  const payload = '</title><script>alert("xss")</script><img src=x onerror=alert(1)>'
  const html = buildPrintableChatHTML(payload, [
    { type: 'user', content: 'Hello <svg onload=alert(2)>' },
    { type: 'message', content: 'Answer & "quoted" \'text\'' },
  ], '2026-12-18 12:00')

  assert.equal(html.includes('<script>'), false, 'raw <script> must never appear in exported HTML')
  assert.equal(html.includes('<svg onload'), false, 'raw <svg> must never appear in exported HTML')
  assert.equal(html.includes('onerror=alert(1)>'), false, 'raw unescaped <img> tag must never appear')
  assert.ok(html.includes(escapeHTML(payload)), 'escaped agent name should be preserved safely')
  assert.ok(html.includes('&lt;svg onload=alert(2)&gt;'), 'user turn HTML must be escaped')
})

test('Issue #24: weekly schedule preserves exact weekday in EN and JA', () => {
  assert.equal(translateText('每周三 09:00 执行', 'en', enBundle), 'Every Wed 09:00')
  assert.equal(translateText('每周五 18:30 执行', 'en', enBundle), 'Every Fri 18:30')
  assert.equal(translateText('每周日 20:00 执行', 'en', enBundle), 'Every Sun 20:00')

  assert.equal(translateText('每周三 09:00 执行', 'ja', jaBundle), '毎週水曜 09:00 実行')
  assert.equal(translateText('每周五 18:30 执行', 'ja', jaBundle), '毎週金曜 18:30 実行')
})

test('Issue #24: glossary replacement preserves spaces between English words', () => {
  const deptMember = translateText('部门成员', 'en', enBundle)
  assert.equal(deptMember, 'Dept Member')
  assert.equal(deptMember.includes('DeptMember'), false)

  const newKb = translateText('新建知识库', 'en', enBundle)
  assert.equal(newKb.includes('NewKnowledge'), false)
  assert.ok(newKb.includes(' '))
})

test('Issue #24: detectInitialLocale honors browser navigator language when no saved preference exists', () => {
  assert.equal(detectInitialLocale('en-US'), 'en')
  assert.equal(detectInitialLocale('en-GB'), 'en')
  assert.equal(detectInitialLocale('ja-JP'), 'ja')
  assert.equal(detectInitialLocale('zh-CN'), 'zh-CN')
})
