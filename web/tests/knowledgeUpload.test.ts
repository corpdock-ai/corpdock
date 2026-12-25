import test from 'node:test'
import assert from 'node:assert/strict'
import { uploadReceipt, droppedKnowledgeFiles, selectedKnowledgeFiles } from '../src/lib/knowledgeUpload.ts'

function file(name: string, relativePath = '') {
  const item = new File(['test'], name)
  Object.defineProperty(item, 'webkitRelativePath', { value: relativePath })
  return item
}

function fileEntry(name: string) {
  const item = file(name)
  return { name, isFile: true, isDirectory: false, file: (resolve: (value: File) => void) => resolve(item) }
}

function directoryEntry(name: string, batches: object[][]) {
  return {
    name, isFile: false, isDirectory: true,
    createReader: () => {
      let index = 0
      return { readEntries: (resolve: (entries: object[]) => void) => resolve(batches[index++] || []) }
    },
  }
}

test('folder selection retains nested paths and distinguishes equal filenames', () => {
  const result = selectedKnowledgeFiles([file('policy.md', 'Team/A/policy.md'), file('policy.md', 'Team/B/policy.md'), file('plain.md')])
  assert.deepEqual(result.map((item) => item.sourcePath), ['Team/A/policy.md', 'Team/B/policy.md', ''])
})

test('folder drop reads every directory batch and includes plain files', async () => {
  const root = directoryEntry('Team', [[directoryEntry('A', [[fileEntry('policy.md')]])], [directoryEntry('B', [[fileEntry('policy.md')]])]])
  const transfer = { items: [
    { kind: 'file', webkitGetAsEntry: () => root, getAsFile: () => null },
    { kind: 'file', webkitGetAsEntry: () => null, getAsFile: () => file('plain.md') },
  ], files: [] } as unknown as DataTransfer
  const result = await droppedKnowledgeFiles(transfer)
  assert.deepEqual(result.map(({ file, sourcePath }) => [file.name, sourcePath]), [
    ['policy.md', 'Team/A/policy.md'], ['policy.md', 'Team/B/policy.md'], ['plain.md', ''],
  ])
})

test('plain file drop works without the directory entry API', async () => {
  const transfer = { items: [], files: [file('plain.md')] } as unknown as DataTransfer
  assert.deepEqual((await droppedKnowledgeFiles(transfer)).map(({ file, sourcePath }) => [file.name, sourcePath]), [['plain.md', '']])
})

test('only offer to resend files explicitly refused before queueing', () => {
  for (const status of [502, 503]) {
    assert.equal(uploadReceipt(status, { upload_retryable: true }), 'retry')
    assert.equal(uploadReceipt(status, { upload_retryable: 'true' }), 'verify')
    assert.equal(uploadReceipt(status, { id: 'doc', upload_retryable: true }), 'verify')
    assert.equal(uploadReceipt(status, null), 'verify')
  }
  for (const status of [0, 408, 500, 504, 202, 200]) {
    assert.equal(uploadReceipt(status, { upload_retryable: true }), 'verify')
  }
  assert.equal(uploadReceipt(413, null), 'rejected')
  assert.equal(uploadReceipt(202, { id: '  ' }), 'verify')
  assert.equal(uploadReceipt(202, { id: 'd1' }), 'accepted')
  assert.equal(uploadReceipt(200, { chunk_count: 0 }), 'accepted')
})
