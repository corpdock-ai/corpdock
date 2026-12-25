import { strict as assert } from 'node:assert'
import test from 'node:test'
import { documentScope, uploadOutcome, vectorCoverage, indexJobState } from '../src/lib/knowledgeIndex.ts'

test('vector coverage excludes ineligible chunks and never rounds gaps to complete', () => {
  assert.deepEqual(vectorCoverage({ chunk_count: 15816, vector_count: 15801, vector_eligible_count: 15810, missing_vector_count: 9 }),
    { eligible: 15810, embedded: 15801, missing: 9, percent: 99.94 })
  assert.equal(vectorCoverage({ chunk_count: 200000, vector_count: 199999 }).percent, 99.99)
  assert.equal(vectorCoverage({ chunk_count: 5, parent_chunk_count: 1, vector_count: 4 }).percent, 100)
  assert.equal(vectorCoverage({ vector_eligible_count: 0, vector_count: 2 }).percent, null)
})

test('a missing, unrelated or failed index job is never a completion', () => {
  assert.equal(indexJobState(undefined, 'one'), 'unknown')
  assert.equal(indexJobState({ id: 'two', status: 'completed' }, 'one'), 'unknown')
  for (const status of ['running', 'queued']) assert.equal(indexJobState({ id: 'one', status }, 'one'), 'pending')
  for (const status of ['failed', 'cancelled']) assert.equal(indexJobState({ id: 'one', status }, 'one'), 'failed')
  assert.equal(indexJobState({ id: 'one', status: 'completed' }, 'one'), 'complete')
})

test('an upload receipt is not a processing result and retries replace old failures', () => {
  const doc = { id: 'one', parser_trace: { processing_error: 'empty' } }
  assert.equal(uploadOutcome().tone, 'default')
  assert.equal(uploadOutcome({ ...doc, status: 'pending' }).tone, 'processing')
  assert.equal(uploadOutcome({ ...doc, status: 'failed' }).key, 'kb.emptyOriginal')
  assert.equal(uploadOutcome({ ...doc, status: 'indexing' }).key, 'kb.working')
  assert.equal(uploadOutcome({ ...doc, status: 'indexed', chunk_count: 2, vector_count: 1 }).tone, 'warning')
  assert.equal(uploadOutcome({ ...doc, status: 'indexed', chunk_count: 2, vector_count: 2 }).tone, 'success')
  assert.equal(uploadOutcome({ ...doc, status: 'unknown' }).tone, 'default')
})


const docFixtures = [
  { id: 'a', filename: 'Travel.xlsx', status: 'failed', object_key: 'a', tags: ['财务'], source_path: '华南/Travel.xlsx' },
  { id: 'b', filename: '采购.pdf', status: 'error', object_key: 'b', tags: ['行政'] },
  { id: 'c', filename: 'Travel FAQ', status: 'failed', doc_type: 'faq', tags: ['财务'] },
  { id: 'd', filename: '差标.pdf', status: 'pending', summary: 'Travel', tags: ['财务'] },
  { id: 'e', filename: '行程.md', status: 'indexing', object_key: 'e' },
  { id: 'f', filename: '报销单.md', status: 'indexed', object_key: 'f' },
]
const noFilters = { search: '', tag: '', type: 'all', status: 'all' } as const

test('retry only matching failures with a retained original, across pages', () => {
  const result = documentScope(docFixtures, { ...noFilters, search: ' TrAVEL ', tag: '财务', status: 'failed' })
  assert.deepEqual(result.counts, { all: 3, failed: 2, processing: 1 })
  assert.deepEqual(result.visible.map(d => d.id), ['a', 'c'])
  assert.deepEqual(result.retryable.map(d => d.id), ['a'])
  assert.deepEqual(documentScope(docFixtures, noFilters).retryable.map(d => d.id), ['a', 'b'])
  assert.equal(documentScope(docFixtures, { ...noFilters, type: 'faq' }).retryable.length, 0)
  assert.equal(documentScope(docFixtures, { ...noFilters, search: '华南' }).retryable.length, 1)
})

test('processing and empty filters never pick up hidden failed rows after a refresh', () => {
  const current = documentScope(docFixtures, { ...noFilters, status: 'processing' })
  assert.deepEqual(current.visible.map(d => d.id), ['d', 'e'])
  assert.equal(current.retryable.length, 0)
  const next = documentScope(docFixtures.map(d => ({ ...d, status: 'indexed' })), { ...noFilters, status: 'processing' })
  assert.deepEqual(next.visible, [])
  assert.equal(next.counts.all, 6)
  assert.equal(documentScope(docFixtures, { ...noFilters, search: 'zero' }).retryable.length, 0)
})
