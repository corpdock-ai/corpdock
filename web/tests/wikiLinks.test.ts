import test from 'node:test'
import assert from 'node:assert/strict'
import { preprocessWikiLinks } from '../src/lib/wikiLinks.ts'

test('preprocessWikiLinks converts plain and aliased wiki links in prose', () => {
  const input = '请参考 [[研发规范]] 以及 [[安全基线|安全手册]]。'
  assert.equal(
    preprocessWikiLinks(input),
    `请参考 [研发规范](wiki://${encodeURIComponent('研发规范')}) 以及 [安全手册](wiki://${encodeURIComponent('安全基线')})。`,
  )
})

test('preprocessWikiLinks preserves wiki link syntax inside inline backticks', () => {
  const input = '点击编辑按钮，使用 `[[其他页面标题]]` 即可自动建立双向引用，详见 [[总览]]。'
  assert.equal(
    preprocessWikiLinks(input),
    `点击编辑按钮，使用 \`[[其他页面标题]]\` 即可自动建立双向引用，详见 [总览](wiki://${encodeURIComponent('总览')})。`,
  )
})

test('preprocessWikiLinks preserves wiki link syntax inside fenced code blocks', () => {
  const input = [
    '说明如下：',
    '```markdown',
    '示例：[[不要转换这里]] 和 [[foo|bar]]',
    '```',
    '正文中的 [[真实页面]] 仍然正常转换。',
  ].join('\n')
  const out = preprocessWikiLinks(input)
  assert.match(out, /示例：\[\[不要转换这里\]\] 和 \[\[foo\|bar\]\]/)
  assert.ok(out.includes(`正文中的 [真实页面](wiki://${encodeURIComponent('真实页面')}) 仍然正常转换。`))
})
