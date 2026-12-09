import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Database, FileUp, Lock, Plus, RefreshCw, Search, Upload } from 'lucide-react'
import { DepartmentItem, KBItem, apiJSON } from '../lib/api'

interface Props {
  departments: DepartmentItem[]
  onReloadGlobal?: () => void
}

export default function KnowledgePage({ departments, onReloadGlobal }: Props) {
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [kbName, setKbName] = useState('')
  const [kbDept, setKbDept] = useState('dept-root')
  const [kbParser, setKbParser] = useState('markitdown')
  const [kbEmb, setKbEmb] = useState('BAAI/bge-m3')

  const [uploadKBId, setUploadKBId] = useState('kb-company')
  const [docFilename, setDocFilename] = useState('')
  const [docContent, setDocContent] = useState('')

  const [query, setQuery] = useState('北京出差住宿标准')
  const [testDept, setTestDept] = useState('dept-root')
  const [hits, setHits] = useState<Array<{ DocumentID: string; Title: string; Content: string; Score: number }>>([])
  const [hasSearched, setHasSearched] = useState(false)
  const [toast, setToast] = useState('')
  const [reindexing, setReindexing] = useState(false)
  const [uploadingFile, setUploadingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 2800)
  }

  async function refresh() {
    const res = await apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
    setKbs(res.items || [])
  }

  useEffect(() => {
    refresh().catch(() => {})
  }, [])

  async function createKB() {
    if (!kbName.trim()) return
    await apiJSON('/api/v1/knowledge-bases', {
      method: 'POST',
      body: JSON.stringify({
        name: kbName.trim(),
        allowed_dept_ids: [kbDept],
        parser_driver: kbParser,
        embedding_model: kbEmb,
      }),
    })
    setKbName('')
    notify('知识库创建成功')
    refresh()
    onReloadGlobal?.()
  }

  async function uploadDoc() {
    if (!docFilename.trim() || !docContent.trim()) return
    await apiJSON(`/api/v1/knowledge-bases/${uploadKBId}/documents`, {
      method: 'POST',
      body: JSON.stringify({ filename: docFilename.trim(), content: docContent.trim() }),
    })
    setDocFilename('')
    setDocContent('')
    notify('文档已解析切片并写入 PostgreSQL 索引')
    refresh()
  }

  async function uploadFile(file: File) {
    setUploadingFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/knowledge-bases/${uploadKBId}/upload`, {
        method: 'POST',
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) {
        notify(`文件解析失败：${data.error || res.statusText}`)
      } else {
        notify(`已通过 ${data.parser} 解析 ${data.filename}（${data.chars} 字符）并向量化入库`)
        refresh()
      }
    } finally {
      setUploadingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function reindexVectors() {
    setReindexing(true)
    try {
      const res = await apiJSON<{ ok: boolean; message?: string; error?: string }>('/api/v1/knowledge-bases/reindex', {
        method: 'POST',
      })
      notify(res.ok ? (res.message || 'pgvector 向量重索引完成') : `失败：${res.error}`)
    } catch (e: any) {
      notify(`重索引失败：${e.message}`)
    } finally {
      setReindexing(false)
    }
  }

  async function runSearch() {
    const res = await apiJSON<{ items: any[] }>('/api/v1/knowledge-bases/search', {
      method: 'POST',
      body: JSON.stringify({ query, user_dept_ids: [testDept], top_k: 5 }),
    })
    setHits(res.items || [])
    setHasSearched(true)
  }

  const deptLabel = (id: string) => departments.find((d) => d.id === id)?.name || id

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">企业知识库 (Agentic RAG · 部门硬隔离)</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">
            基于 PostgreSQL 17 pgvector + 全文混合检索，权限过滤前置到 SQL 层，每座知识库支持独立插拔解析器（MarkItDown / MinerU / Docling）与 Embedding 模型。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            onClick={reindexVectors}
            disabled={reindexing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#165DFF] hover:bg-[#EDF2FE] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
            {reindexing ? '向量化中...' : 'pgvector 向量化重索引'}
          </button>
        </div>
      </div>

      {/* Create KB Bar */}
      <div className="grid gap-2.5 rounded-xl border border-[#E5E7EB] bg-white p-4 sm:grid-cols-5">
        <input
          value={kbName}
          onChange={(e) => setKbName(e.target.value)}
          placeholder="新建知识库名称（如：财务报销库）"
          className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129] placeholder:text-[#86909C] focus:border-[#165DFF] focus:outline-none"
        />
        <select
          value={kbDept}
          onChange={(e) => setKbDept(e.target.value)}
          className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              可见部门：{d.name}
            </option>
          ))}
        </select>
        <select
          value={kbParser}
          onChange={(e) => setKbParser(e.target.value)}
          className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
        >
          <option value="markitdown">解析器：MarkItDown（免 GPU）</option>
          <option value="mineru">解析器：MinerU（OCR / 复杂表格）</option>
          <option value="docling">解析器：Docling</option>
        </select>
        <input
          value={kbEmb}
          onChange={(e) => setKbEmb(e.target.value)}
          placeholder="Embedding 模型"
          className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs text-[#1D2129]"
        />
        <button
          onClick={createKB}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#165DFF] px-4 text-xs font-medium text-white hover:bg-[#0E42D2]"
        >
          <Plus className="h-3.5 w-3.5" />
          创建知识库
        </button>
      </div>

      {/* KB Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {kbs.map((kb) => (
          <div
            key={kb.id}
            className="rounded-xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#165DFF]/40"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
                  <Database className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#1D2129]">{kb.name}</div>
                  <div className="text-[11px] text-[#86909C]">{kb.doc_count} 篇已索引文档</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-medium text-emerald-700">
                <Lock className="h-2.5 w-2.5" />
                {kb.allowed_dept_ids.map(deptLabel).join(', ')}
              </span>
            </div>
            <p className="mt-2.5 text-xs text-[#4E5969]">{kb.description || '部门级专属知识库'}</p>
            <div className="mt-3.5 flex flex-wrap gap-1.5 font-mono text-[10px] text-[#4E5969]">
              <span className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5">
                Parser: {kb.parser_driver}
              </span>
              <span className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5">
                Embed: {kb.embedding_model} ({kb.embedding_dimensions}d)
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Bottom 2-column: Ingest + Live RBAC Search Tester */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <Upload className="h-4 w-4 text-[#165DFF]" />
            上传企业文档并自动切片入库
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <select
              value={uploadKBId}
              onChange={(e) => setUploadKBId(e.target.value)}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129]"
            >
              {kbs.map((kb) => (
                <option key={kb.id} value={kb.id}>
                  目标库：{kb.name}
                </option>
              ))}
            </select>
            <input
              value={docFilename}
              onChange={(e) => setDocFilename(e.target.value)}
              placeholder="文档名称（如：财务对账规范.md）"
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129]"
            />
          </div>
          <textarea
            rows={4}
            value={docContent}
            onChange={(e) => setDocContent(e.target.value)}
            placeholder="粘贴 Markdown / 企业制度原文，系统将自动按段落切块并持久化到 PostgreSQL..."
            className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-xs text-[#1D2129] focus:border-[#165DFF] focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={uploadDoc}
              className="rounded-lg bg-[#165DFF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0E42D2]"
            >
              解析并写入索引
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.xlsx,.pptx,.md,.txt,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) uploadFile(f)
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingFile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF] disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5 text-[#165DFF]" />
              {uploadingFile ? 'MarkItDown 解析中...' : '上传 PDF / Word / Excel 文件'}
            </button>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <Search className="h-4 w-4 text-emerald-600" />
            部门权限硬隔离检索实测
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={testDept}
              onChange={(e) => setTestDept(e.target.value)}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  模拟身份：{d.name}
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-9 flex-1 min-w-[160px] rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129] focus:border-[#165DFF] focus:outline-none"
            />
            <button
              onClick={runSearch}
              className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-700"
            >
              实测检索
            </button>
          </div>
          <div className="max-h-52 space-y-2 overflow-y-auto">
            {hits.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E7EB] bg-[#FAFAFB] py-8 text-center text-xs text-[#86909C]">
                {hasSearched
                  ? `未命中（或当前模拟部门「${deptLabel(testDept)}」已被 SQL 权限隔离拦截）`
                  : '选择不同模拟部门点击「实测检索」，验证跨部门文档不会越权召回'}
              </div>
            ) : (
              hits.map((h, i) => (
                <div key={i} className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#165DFF]">{h.Title}</span>
                    <span className="font-mono text-[10px] text-emerald-700">Score: {Number(h.Score || 0).toFixed(2)}</span>
                  </div>
                  <div className="mt-1 leading-relaxed text-[#4E5969]">{h.Content}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
