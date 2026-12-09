import { useEffect, useState } from 'react'
import { Database, Lock, Plus, Search, Upload } from 'lucide-react'
import { DepartmentItem, KBItem, apiJSON } from '../lib/api'

interface Props {
  departments: DepartmentItem[]
}

export default function KnowledgePage({ departments }: Props) {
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
    refresh()
  }

  async function uploadDoc() {
    if (!docFilename.trim() || !docContent.trim()) return
    await apiJSON(`/api/v1/knowledge-bases/${uploadKBId}/documents`, {
      method: 'POST',
      body: JSON.stringify({ filename: docFilename.trim(), content: docContent.trim() }),
    })
    setDocFilename('')
    setDocContent('')
    refresh()
  }

  async function runSearch() {
    const res = await apiJSON<{ items: any[] }>('/api/v1/knowledge-bases/search', {
      method: 'POST',
      body: JSON.stringify({ query, user_dept_ids: [testDept], top_k: 5 }),
    })
    setHits(res.items || [])
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h2 className="text-lg font-semibold text-white">企业部门隔离知识库 (Agentic RAG)</h2>
        <p className="mt-1 text-xs text-zinc-400">
          PostgreSQL 17 `pgvector` + 全文混合检索，权限前置到 SQL 层硬隔离；每张知识库可独立插拔解析器（MarkItDown / MinerU / Docling）与 Embedding 模型。
        </p>
      </div>

      {/* Create KB */}
      <div className="grid gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:grid-cols-5">
        <input
          value={kbName}
          onChange={(e) => setKbName(e.target.value)}
          placeholder="新建知识库名称"
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
        />
        <select
          value={kbDept}
          onChange={(e) => setKbDept(e.target.value)}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              可见范围: {d.name}
            </option>
          ))}
        </select>
        <select
          value={kbParser}
          onChange={(e) => setKbParser(e.target.value)}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="markitdown">解析: MarkItDown</option>
          <option value="mineru">解析: MinerU (OCR)</option>
          <option value="docling">解析: Docling</option>
        </select>
        <input
          value={kbEmb}
          onChange={(e) => setKbEmb(e.target.value)}
          placeholder="Embedding 模型"
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white"
        />
        <button
          onClick={createKB}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
        >
          <Plus className="h-3.5 w-3.5" />
          创建知识库
        </button>
      </div>

      {/* KB Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {kbs.map((kb) => (
          <div key={kb.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <Database className="h-5 w-5 text-indigo-400" />
                <div>
                  <div className="font-semibold text-white text-sm">{kb.name}</div>
                  <div className="text-[11px] text-zinc-500">{kb.doc_count} 篇已索引文档</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] text-emerald-300">
                <Lock className="h-3 w-3" />
                {kb.allowed_dept_ids.join(', ')}
              </span>
            </div>
            <p className="mt-2 text-xs text-zinc-400">{kb.description}</p>
            <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10px] text-zinc-400">
              <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5">
                Parser: {kb.parser_driver}
              </span>
              <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5">
                Embed: {kb.embedding_model} ({kb.embedding_dimensions}d)
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Upload Doc + Live Department RBAC Search Tester */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Upload className="h-4 w-4 text-indigo-400" />
            写入企业文档并自动切片入库
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <select
              value={uploadKBId}
              onChange={(e) => setUploadKBId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            >
              {kbs.map((kb) => (
                <option key={kb.id} value={kb.id}>
                  {kb.name}
                </option>
              ))}
            </select>
            <input
              value={docFilename}
              onChange={(e) => setDocFilename(e.target.value)}
              placeholder="文档名（如：财务对账规范.md）"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <textarea
            rows={4}
            value={docContent}
            onChange={(e) => setDocContent(e.target.value)}
            placeholder="粘贴 Markdown / 制度原文（自动按段落语义切块并入 PostgreSQL 索引）..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-200"
          />
          <button
            onClick={uploadDoc}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
          >
            解析并写入知识库
          </button>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Search className="h-4 w-4 text-emerald-400" />
            部门权限硬隔离检索实测
          </div>
          <div className="flex gap-2">
            <select
              value={testDept}
              onChange={(e) => setTestDept(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  模拟身份: {d.name}
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              onClick={runSearch}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500"
            >
              检索
            </button>
          </div>
          <div className="max-h-48 space-y-2 overflow-y-auto">
            {hits.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500">点击「检索」验证 SQL 部门过滤效果</div>
            ) : (
              hits.map((h, i) => (
                <div key={i} className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs">
                  <div className="font-medium text-emerald-300">{h.Title}</div>
                  <div className="mt-1 text-zinc-300">{h.Content}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
