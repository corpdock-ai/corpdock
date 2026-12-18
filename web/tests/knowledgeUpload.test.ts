import test from 'node:test'
import assert from 'node:assert/strict'
import { droppedKnowledgeFiles, selectedKnowledgeFiles } from '../src/lib/knowledgeUpload.ts'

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
