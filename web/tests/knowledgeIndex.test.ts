import { strict as assert } from 'node:assert'
import test from 'node:test'
import { uploadOutcome, vectorCoverage, indexJobState } from '../src/lib/knowledgeIndex.ts'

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
