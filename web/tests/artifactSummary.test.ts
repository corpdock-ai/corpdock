import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyArtifactBucket, summarizeArtifactStorage } from '../src/lib/artifactSummary.ts'

test('classifyArtifactBucket maps office, visual, and code extensions accurately', () => {
  assert.equal(classifyArtifactBucket('Q4_sales.xlsx'), 'office')
  assert.equal(classifyArtifactBucket('policy.PDF'), 'office')
  assert.equal(classifyArtifactBucket('chart.png'), 'visual')
  assert.equal(classifyArtifactBucket('dashboard.html'), 'visual')
  assert.equal(classifyArtifactBucket('summary.md'), 'code')
  assert.equal(classifyArtifactBucket('script.py'), 'code')
})

test('summarizeArtifactStorage totals counts and byte sizes across all 3 buckets', () => {
  const s = summarizeArtifactStorage([
    { filename: 'a.xlsx', size_bytes: 2048 },
    { filename: 'b.pdf', size_bytes: 1024 },
    { filename: 'c.png', size_bytes: 4096 },
    { filename: 'd.md', size_bytes: 512 },
  ])
  assert.equal(s.totalCount, 4)
  assert.equal(s.totalBytes, 7680)
  assert.equal(s.officeCount, 2)
  assert.equal(s.officeBytes, 3072)
  assert.equal(s.visualCount, 1)
  assert.equal(s.visualBytes, 4096)
  assert.equal(s.codeCount, 1)
  assert.equal(s.codeBytes, 512)
})

test('summarizeArtifactStorage handles empty list cleanly', () => {
  const s = summarizeArtifactStorage([])
  assert.equal(s.totalCount, 0)
  assert.equal(s.totalBytes, 0)
})
