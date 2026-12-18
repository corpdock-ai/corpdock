export interface KnowledgeUploadFile {
  file: File
  sourcePath: string
}

export function selectedKnowledgeFiles(files: FileList | File[]): KnowledgeUploadFile[] {
  return Array.from(files, (file) => ({ file, sourcePath: file.webkitRelativePath || '' }))
}

// Directory readers may return entries in multiple batches. Keep reading until the empty batch.
async function collectEntry(entry: FileSystemEntry, prefix: string, files: KnowledgeUploadFile[]): Promise<void> {
  const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
    files.push({ file, sourcePath: prefix ? relativePath : '' })
    return
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (entries.length === 0) break
      for (const child of entries) await collectEntry(child, relativePath, files)
    }
  }
}

export async function droppedKnowledgeFiles(transfer: DataTransfer): Promise<KnowledgeUploadFile[]> {
  // Access the drag data store synchronously, before the drop event returns.
  const items = Array.from(transfer.items || []).filter((item) => item.kind === 'file').map((item) => ({
    entry: item.webkitGetAsEntry?.() || null,
    file: item.getAsFile(),
  }))
  if (!items.some((item) => item.entry)) return selectedKnowledgeFiles(transfer.files)
  const files: KnowledgeUploadFile[] = []
  for (const item of items) {
    if (item.entry) await collectEntry(item.entry, '', files)
    else if (item.file) files.push({ file: item.file, sourcePath: item.file.webkitRelativePath || '' })
  }
  return files
}
