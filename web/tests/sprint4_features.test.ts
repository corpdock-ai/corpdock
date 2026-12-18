import test from 'node:test'
import assert from 'node:assert/strict'
import { appendDictatedText, resolveSpeechLang } from '../src/lib/voiceInput.ts'

test('Issue #23: resolveSpeechLang maps UI locale to BCP-47 speech recognition language', () => {
  assert.equal(resolveSpeechLang('zh-CN'), 'zh-CN')
  assert.equal(resolveSpeechLang('en'), 'en-US')
  assert.equal(resolveSpeechLang('en-GB'), 'en-US')
  assert.equal(resolveSpeechLang('ja'), 'ja-JP')
  assert.equal(resolveSpeechLang(''), 'zh-CN')
})

test('Issue #23: appendDictatedText appends speech cleanly with spacing for English and no extra gap for Chinese', () => {
  assert.equal(appendDictatedText('', '帮我总结这份合同'), '帮我总结这份合同')
  assert.equal(appendDictatedText('请核对', '第三条违约金条款'), '请核对第三条违约金条款')
  assert.equal(appendDictatedText('Review clause', '4.2 immediately'), 'Review clause 4.2 immediately')
  assert.equal(appendDictatedText('existing', '   '), 'existing')
})
