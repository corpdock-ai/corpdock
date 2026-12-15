import test from 'node:test'
import assert from 'node:assert/strict'
import { preprocessMarkdownMath } from '../src/lib/markdownMath.ts'

test('preprocessMarkdownMath escapes currency dollar pairs in financial prose', () => {
  const input = 'FY2018 CapEx was $1,577.00 million compared to $1,699.00 million in FY2019.'
  const out = preprocessMarkdownMath(input)
  assert.ok(out.includes('\\$1,577.00'), `expected escaped currency, got: ${out}`)
  assert.ok(out.includes('\\$1,699.00'), `expected second currency escaped, got: ${out}`)
})

test('preprocessMarkdownMath converts LaTeX \\(...\\) and \\[...\\] while preserving genuine inline math', () => {
  const input = 'Inline \\(\\alpha + \\beta\\) and $E = mc^2$ and block:\n\\[\\text{CAGR} = (V_f / V_i)^{1/n} - 1\\]'
  const out = preprocessMarkdownMath(input)
  assert.ok(out.includes('$\\alpha + \\beta$'), `expected inline parens converted: ${out}`)
  assert.ok(out.includes('$E = mc^2$'), `expected genuine math preserved: ${out}`)
  assert.ok(out.includes('$$\n\\text{CAGR} = (V_f / V_i)^{1/n} - 1\n$$'), `expected display brackets converted: ${out}`)
})

test('preprocessMarkdownMath never modifies fenced or inline code blocks', () => {
  const input = 'Use `$100` and:\n```bash\necho "$100 vs $200" && echo "\\(x\\)"\n```'
  const out = preprocessMarkdownMath(input)
  assert.equal(out, input)
})

test('preprocessMarkdownMath repairs MinerU unescaped underscores in \\text and \\textbf{\\mathrm{...}}', () => {
  const input = '$$\\text{Gini_index}(D, a) + \\textbf{\\mathrm{其中}} \\sum_{i=1}^n x_i$$'
  const out = preprocessMarkdownMath(input)
  assert.ok(out.includes('\\text{Gini\\_index}'), `expected underscore escaped in \\text, got: ${out}`)
  assert.ok(out.includes('\\textbf{其中}'), `expected nested \\mathrm unwrapped inside \\textbf, got: ${out}`)
  assert.ok(out.includes('x_i'), `expected genuine math subscript untouched, got: ${out}`)
})

test('preprocessMarkdownMath separates bare URLs from adjacent CJK punctuation without breaking markdown links', () => {
  const input = '前端 http://localhost，后端 http://localhost:8080；容器内（http://host.docker.internal:11434）或任意 [链接](https://example.com/a) 与 `http://localhost，代码`'
  const out = preprocessMarkdownMath(input)
  assert.ok(out.includes('http://localhost ，后端'), `expected comma separated: ${out}`)
  assert.ok(out.includes('http://localhost:8080 ；容器内'), `expected semicolon separated: ${out}`)
  assert.ok(out.includes('http://host.docker.internal:11434 ）或任意'), `expected fullwidth paren separated: ${out}`)
  assert.ok(out.includes('[链接](https://example.com/a)'), `expected markdown link untouched: ${out}`)
  assert.ok(out.includes('`http://localhost，代码`'), `expected inline code untouched: ${out}`)
})
