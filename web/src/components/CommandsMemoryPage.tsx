import { useEffect, useRef, useState } from 'react'
import {
  Brain,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Pencil,
  Plus,
  Search,
  Slash,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { CustomCommandItem, KBItem, UserMemoryItem, apiJSON, downloadWithAuth, getActiveUserId } from '../lib/api'
import { buildMemoriesMarkdown, parseCommandPackJSON } from '../lib/commandPack'
import { Pagination, usePagination } from './ui'

interface Props {
  kbs: KBItem[]
  initialTab?: 'commands' | 'memories'
  hideTabs?: boolean
  currentUserRole?: string
}

const MEM_CATEGORIES: Record<string, { label: string; color: string }> = {
  profile: { label: '个人画像', color: 'bg-blue-50 text-blue-700 border-blue-200' },
  preference: { label: '协作偏好', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  fact: { label: '工作事实', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  todo: { label: '长期目标/待办', color: 'bg-amber-50 text-amber-700 border-amber-200' },
  interest: { label: '关注主题', color: 'bg-purple-50 text-purple-700 border-purple-200' },
}

const SMB_COMMAND_PRESETS = [
  {
    name: 'meeting-notes',
    description: '将零散会议记录整理成结论、待办责任人与截止日期表',
    prompt_template:
      '请将我提供的会议记录或录音转写内容，按「核心结论 / 待办行动项（含责任人与截止时间）/ 遗留风险」三个模块整理成清晰表格，语言精炼可直接发群同步：',
  },
  {
    name: 'jd-draft',
    description: '按岗位需求一键起草专业招聘 JD 与面试考察重点',
    prompt_template:
      '请根据以下岗位信息，起草一份有吸引力的招聘职位描述（含岗位职责、任职要求、加分项）并附带 5 道针对性面试提问建议：',
  },
  {
    name: 'customer-reply',
    description: '高情商起草客户投诉安抚与售后解决方案回复',
    prompt_template:
      '请站在专业、诚恳、不推诿的立场，针对以下客户反馈起草一封高情商回复（含致歉共情、原因说明、明确补偿/处理时间表）：',
  },
  {
    name: 'bid-check',
    description: '快速核对招投标文件的废标红线、资质要求与评分项',
    prompt_template:
      '请仔细审查我上传或粘贴的招标文件，按「实质性废标红线 / 必备资质清单 / 高分评分项建议 / 时间节点提醒」输出核查清单：',
  },
  {
    name: 'kpi-review',
    description: '把零散工作流水润色为数据化、结果导向的季度/年度述职总结',
    prompt_template:
      '请将以下工作内容改写为结构化述职总结（突出量化产出、业务影响、复盘改进与下阶段目标），避免空话套话：',
  },
  {
    name: 'announce',
    description: '起草公司行政、人事或制度更新正式全员通知',
    prompt_template:
      '请以规范、友好、重点突出的企业内部公文口吻，根据以下要点起草一份适合发在飞书/钉钉/企微全员群的正式通知：',
  },
]

const IMPORT_PROMPT_TEMPLATE = `请把你目前对我（岗位、常用工作流、输出格式偏好、负责项目与禁忌事项）的长期记忆整理为一个标准 JSON 数组，格式如下，不要输出多余解释：
[
  {"category": "profile", "content": "..."},
  {"category": "preference", "content": "..."},
  {"category": "fact", "content": "..."}
]`

export default function CommandsMemoryPage({ kbs, initialTab = 'commands', hideTabs = false, currentUserRole }: Props) {
  const canManageCommands = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [tab, setTab] = useState<'commands' | 'memories'>(initialTab)
  const [commands, setCommands] = useState<CustomCommandItem[]>([])
  const [memories, setMemories] = useState<UserMemoryItem[]>([])
  const [memCatFilter, setMemCatFilter] = useState('')
  const [memSearch, setMemSearch] = useState('')
  const [importingCmds, setImportingCmds] = useState(false)
  const cmdImportRef = useRef<HTMLInputElement>(null)
  const [toast, setToast] = useState('')

  // Command Modal
  const [cmdModal, setCmdModal] = useState(false)
  const [editCmdId, setEditCmdId] = useState('')
  const [cName, setCName] = useState('')
  const [cDesc, setCDesc] = useState('')
  const [cTemplate, setCTemplate] = useState('')
  const [cKbIds, setCKbIds] = useState<string[]>([])
  const [cIncludeFiles, setCIncludeFiles] = useState(true)
  const [cEnabled, setCEnabled] = useState(true)

  // Memory Modal
  const [memModal, setMemModal] = useState(false)
  const [editMemId, setEditMemId] = useState('')
  const [mCategory, setMCategory] = useState('preference')
  const [mContent, setMContent] = useState('')
  const [mStatus, setMStatus] = useState('active')

  // Import from other AI Modal
  const [importModal, setImportModal] = useState(false)
  const [importRaw, setImportRaw] = useState('')
  const [showPresets, setShowPresets] = useState(false)
  const [installingPreset, setInstallingPreset] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function loadAll() {
    const [c, m] = await Promise.all([
      apiJSON<{ items: CustomCommandItem[] }>('/api/v1/commands'),
      apiJSON<{ items: UserMemoryItem[] }>('/api/v1/memories'),
    ])
    setCommands(c.items || [])
    setMemories(m.items || [])
  }

  useEffect(() => {
    loadAll().catch(() => {})
  }, [])

  // ---- Command Actions ----
  function openCreateCmd() {
    setEditCmdId('')
    setCName('')
    setCDesc('')
    setCTemplate('')
    setCKbIds([])
    setCIncludeFiles(true)
    setCEnabled(true)
    setCmdModal(true)
  }

  function openEditCmd(cmd: CustomCommandItem) {
    setEditCmdId(cmd.id)
    setCName(cmd.name)
    setCDesc(cmd.description)
    setCTemplate(cmd.prompt_template)
    setCKbIds(cmd.kb_ids || [])
    setCIncludeFiles(cmd.include_files)
    setCEnabled(cmd.enabled)
    setCmdModal(true)
  }

  async function saveCmd() {
    if (!cName.trim() || !cTemplate.trim()) {
      notify('指令名称和提示词模板必填')
      return
    }
    const payload = {
      name: cName.trim().replace(/^\/+/, ''),
      description: cDesc.trim(),
      prompt_template: cTemplate.trim(),
      kb_ids: cKbIds,
      include_files: cIncludeFiles,
      enabled: cEnabled,
    }
    if (editCmdId) {
      await apiJSON(`/api/v1/commands/${editCmdId}`, { method: 'PUT', body: JSON.stringify(payload) })
      notify('自定义指令已更新')
    } else {
      await apiJSON('/api/v1/commands', { method: 'POST', body: JSON.stringify(payload) })
      notify('自定义 / 指令已创建，对话工作台输入 / 即可唤起')
    }
    setCmdModal(false)
    loadAll()
  }

  async function deleteCmd(cmd: CustomCommandItem) {
    if (!confirm(`确认删除指令 /${cmd.name}？`)) return
    await apiJSON(`/api/v1/commands/${cmd.id}`, { method: 'DELETE' })
    notify('指令已删除')
    loadAll()
  }

  // ---- Memory Actions ----
  function openCreateMem() {
    setEditMemId('')
    setMCategory('preference')
    setMContent('')
    setMStatus('active')
    setMemModal(true)
  }

  function openEditMem(m: UserMemoryItem) {
    setEditMemId(m.id)
    setMCategory(m.category)
    setMContent(m.content)
    setMStatus(m.status)
    setMemModal(true)
  }

  async function saveMem() {
    if (!mContent.trim()) return
    if (editMemId) {
      await apiJSON(`/api/v1/memories/${editMemId}`, {
        method: 'PUT',
        body: JSON.stringify({ category: mCategory, content: mContent.trim(), status: mStatus }),
      })
      notify('长期记忆已更新')
    } else {
      await apiJSON('/api/v1/memories', {
        method: 'POST',
        body: JSON.stringify({
          category: mCategory,
          content: mContent.trim(),
          status: mStatus,
        }),
      })
      notify('长期记忆已写入，后续新会话将自动注入上下文')
    }
    setMemModal(false)
    loadAll()
  }

  async function updateMemStatus(m: UserMemoryItem, status: string) {
    await apiJSON(`/api/v1/memories/${m.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    })
    loadAll()
  }

  async function deleteMem(m: UserMemoryItem) {
    await apiJSON(`/api/v1/memories/${m.id}`, { method: 'DELETE' })
    notify('记忆条目已移除')
    loadAll()
  }

  async function handleImportMemories() {
    if (!importRaw.trim()) return
    let items: Array<{ category: string; content: string }> = []
    try {
      const parsed = JSON.parse(importRaw.trim())
      if (Array.isArray(parsed)) {
        items = parsed.map((x: any) => ({
          category: x.category || 'preference',
          content: String(x.content || x.text || ''),
        }))
      }
    } catch {
      // Plain newline text fallback
      items = importRaw
        .split('\n')
        .map((l) => l.replace(/^[-*•\d.\s]+/, '').trim())
        .filter(Boolean)
        .map((content) => ({ category: 'preference', content }))
    }
    items = items.filter((x) => x.content.trim() !== '')
    if (items.length === 0) {
      notify('未解析出有效记忆条目')
      return
    }
    const res = await apiJSON<{ imported: number }>('/api/v1/memories/import', {
      method: 'POST',
      body: JSON.stringify({ items }),
    })
    setImportModal(false)
    setImportRaw('')
    notify(`成功批量导入 ${res.imported} 条长期记忆`)
    loadAll()
  }

  async function handleImportCommandPackFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImportingCmds(true)
    try {
      const raw = await file.text()
      const parsed = parseCommandPackJSON(
        raw,
        commands.map((c) => c.name),
      )
      if (parsed.items.length === 0) {
        notify(
          parsed.skippedDuplicates > 0
            ? `已跳过 ${parsed.skippedDuplicates} 条同名指令，无新增条目`
            : '未解析出有效指令，请确认 JSON 数组包含 name 和 prompt_template',
        )
        return
      }
      let created = 0
      for (const item of parsed.items) {
        await apiJSON('/api/v1/commands', { method: 'POST', body: JSON.stringify(item) })
        created++
      }
      notify(
        `已导入 ${created} 条团队指令${parsed.skippedDuplicates ? `（跳过 ${parsed.skippedDuplicates} 条重名）` : ''}`,
      )
      loadAll()
    } catch (err: any) {
      notify('导入指令 JSON 失败：' + (err?.message || '格式无效'))
    } finally {
      setImportingCmds(false)
      if (cmdImportRef.current) cmdImportRef.current.value = ''
    }
  }

  function handleExportMemoriesMarkdown() {
    const md = buildMemoriesMarkdown(memories)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-memories-${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
    notify(`已导出 ${memories.length} 条长期记忆 Markdown`)
  }

  const normalizedMemQuery = memSearch.trim().toLowerCase()
  const filteredMems = memories.filter(
    (m) =>
      (!memCatFilter || m.category === memCatFilter) &&
      (!normalizedMemQuery || m.content.toLowerCase().includes(normalizedMemQuery)),
  )
  const cmdsPager = usePagination(commands, 8)
  const memsPager = usePagination(filteredMems, 10)

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">
            {hideTabs && tab === 'commands' ? '常用指令' : hideTabs && tab === 'memories' ? '我的长期记忆' : '自定义指令与长期记忆'}
          </h1>
          <p className="text-[13px] text-[#71717A]">
            沉淀团队高频 / 常用指令模板，管理助手记住的个人偏好，随时可查可删。
          </p>
        </div>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toast}
          </span>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB]">
        {!hideTabs ? (
          <div className="flex gap-1">
            <button
              onClick={() => setTab('commands')}
              className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition ${
                tab === 'commands'
                  ? 'border-[#0D9468] text-[#0B7A56]'
                  : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              <Slash className="h-3.5 w-3.5" />
              企业 / 自定义指令 ({commands.length})
            </button>
            <button
              onClick={() => setTab('memories')}
              className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition ${
                tab === 'memories'
                  ? 'border-[#0D9468] text-[#0B7A56]'
                  : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              <Brain className="h-3.5 w-3.5" />
              跨会话长期记忆 ({memories.length})
            </button>
          </div>
        ) : (
          <div className="py-2 text-xs font-semibold text-[#1D2129]">
            {tab === 'commands' ? `企业 / 自定义指令 (${commands.length})` : `跨会话长期记忆 (${memories.length})`}
          </div>
        )}

        <div className="mb-1.5 flex items-center gap-2">
          {tab === 'commands' ? (
            <>
              {canManageCommands && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPresets((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                      showPresets
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] bg-white text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                    场景模板库 ({SMB_COMMAND_PRESETS.length})
                  </button>
                  <input
                    ref={cmdImportRef}
                    type="file"
                    accept="application/json,.json"
                    aria-label="导入团队指令 JSON 文件"
                    onChange={handleImportCommandPackFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={importingCmds}
                    onClick={() => cmdImportRef.current?.click()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {importingCmds ? '导入中...' : '导入 JSON'}
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={commands.length === 0}
                onClick={() => {
                  const payload = commands.map((c) => ({
                    name: c.name,
                    description: c.description,
                    prompt_template: c.prompt_template,
                    kb_ids: c.kb_ids || [],
                    include_files: c.include_files,
                  }))
                  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `corpdock-team-commands-${new Date().toISOString().slice(0, 10)}.json`
                  a.click()
                  URL.revokeObjectURL(url)
                  notify(`已导出 ${commands.length} 条团队指令 JSON`)
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                导出 JSON
              </button>
              {canManageCommands && (
                <button
                  onClick={openCreateCmd}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建 / 指令
                </button>
              )}
            </>
          ) : (
            <>
              <button
                onClick={() => setImportModal(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Upload className="h-3.5 w-3.5" />
                从其他 AI 导入
              </button>
              <button
                type="button"
                disabled={memories.length === 0}
                onClick={handleExportMemoriesMarkdown}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
              >
                <FileText className="h-3.5 w-3.5" />
                导出 Markdown
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadWithAuth(
                    `/api/v1/memories/export${getActiveUserId() ? `?user_id=${encodeURIComponent(getActiveUserId())}` : ''}`,
                    'corpdock-memories.json',
                  ).catch((e) => notify('导出失败: ' + e.message))
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Download className="h-3.5 w-3.5" />
                导出 JSON
              </button>
              <button
                onClick={openCreateMem}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增记忆
              </button>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: CUSTOM SLASH COMMANDS */}
      {tab === 'commands' && (
        <div className="space-y-4">
          {showPresets && (
            <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#0B7A56]">中小企业高频办公 / 指令模板库（一键装入）</div>
                  <div className="mt-0.5 text-[11px] text-[#4E5969]">
                    装入后全员即可在聊天框输入 / 或点击「模板 → 团队指令」直接调用
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="收起场景模板库"
                  onClick={() => setShowPresets(false)}
                  className="rounded-lg p-1 text-[#4E5969] hover:bg-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {SMB_COMMAND_PRESETS.map((pr) => {
                  const exists = commands.some((c) => c.name.toLowerCase() === pr.name.toLowerCase())
                  return (
                    <div
                      key={pr.name}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-black/[0.06] bg-white p-3.5 text-xs"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded bg-[#EEF7F3] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0B7A56]">
                            /{pr.name}
                          </span>
                          {exists ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#0D9468]">
                              <Check className="h-3 w-3" />
                              已装入
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={installingPreset === pr.name}
                              onClick={async () => {
                                setInstallingPreset(pr.name)
                                try {
                                  await apiJSON('/api/v1/commands', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      name: pr.name,
                                      description: pr.description,
                                      prompt_template: pr.prompt_template,
                                      kb_ids: [],
                                      include_files: true,
                                      enabled: true,
                                    }),
                                  })
                                  notify(`已一键装入团队指令 /${pr.name}`)
                                  loadAll()
                                } catch (e: any) {
                                  notify('装入失败：' + (e?.message || '请确认管理权限'))
                                } finally {
                                  setInstallingPreset('')
                                }
                              }}
                              className="rounded-md bg-[#0D9468] px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                            >
                              {installingPreset === pr.name ? '装入中...' : '+ 一键装入'}
                            </button>
                          )}
                        </div>
                        <p className="mt-2 text-[11.5px] leading-relaxed text-[#4E5969]">{pr.description}</p>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
          {cmdsPager.items.map((cmd) => (
            <div
              key={cmd.id}
              className="flex flex-col justify-between space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-[#EEF7F3] px-2.5 py-1 font-mono text-xs font-semibold text-[#0B7A56]">
                      /{cmd.name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        cmd.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {cmd.enabled ? '已启用' : '已停用'}
                    </span>
                  </div>
                  {canManageCommands && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`编辑指令 /${cmd.name}`}
                        title="编辑指令"
                        onClick={() => openEditCmd(cmd)}
                        className="rounded-lg border border-[#E5E7EB] p-1.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除指令 /${cmd.name}`}
                        title="删除指令"
                        onClick={() => deleteCmd(cmd)}
                        className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-xs text-[#4E5969]">{cmd.description || '企业级标准斜杠指令'}</p>
                <div className="rounded-lg bg-[#F7F8FA] p-3 font-mono text-[11px] leading-relaxed text-[#1D2129] whitespace-pre-wrap">
                  {cmd.prompt_template}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#F2F3F5] pt-2.5 text-[10px] text-[#86909C]">
                <span>绑定知识库：</span>
                {(cmd.kb_ids || []).length > 0 ? (
                  cmd.kb_ids.map((id) => (
                    <span key={id} className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[#4E5969]">
                      {kbs.find((k) => k.id === id)?.name || id}
                    </span>
                  ))
                ) : (
                  <span>随当前会话</span>
                )}
                {cmd.include_files && (
                  <span className="ml-auto rounded bg-blue-50 px-2 py-0.5 text-blue-700">支持附加文件</span>
                )}
              </div>
            </div>
          ))}
          </div>
          {cmdsPager.total > cmdsPager.pageSize && (
            <div className="overflow-hidden rounded-xl border border-black/[0.07] bg-white">
              <Pagination
                total={cmdsPager.total}
                page={cmdsPager.page}
                pageSize={cmdsPager.pageSize}
                onPageChange={cmdsPager.setPage}
                onPageSizeChange={cmdsPager.setPageSize}
                pageSizeOptions={[8, 16, 32]}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 2: LONG-TERM MEMORIES */}
      {tab === 'memories' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setMemCatFilter('')}
                className={`rounded-full border px-3 py-1 text-xs ${
                  memCatFilter === ''
                    ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                    : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                }`}
              >
                全部 ({memories.length})
              </button>
              {Object.entries(MEM_CATEGORIES).map(([k, meta]) => (
                <button
                  key={k}
                  onClick={() => setMemCatFilter(k)}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    memCatFilter === k
                      ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                      : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                  }`}
                >
                  {meta.label} ({memories.filter((m) => m.category === k).length})
                </button>
              ))}
            </div>
            <div className="relative min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86909C]" />
              <input
                id="memories-keyword-search"
                name="memories_keyword_search"
                type="search"
                aria-label="搜索长期记忆"
                value={memSearch}
                onChange={(e) => setMemSearch(e.target.value)}
                placeholder="搜索记忆内容..."
                className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {memsPager.items.map((m) => {
              const cat = MEM_CATEGORIES[m.category] || {
                label: m.category,
                color: 'bg-slate-100 text-slate-600 border-slate-200',
              }
              return (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${cat.color}`}>
                        {cat.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          m.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : m.status === 'pending'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {m.status === 'active' ? '生效中 · 自动注入' : m.status === 'pending' ? '待确认' : '已忽略'}
                      </span>
                      <span className="text-[10px] text-[#86909C]">
                        来源：{m.source === 'auto' ? 'AI 对话自动提炼' : m.source === 'imported' ? '外部 AI 导入' : '手动录入'}
                      </span>
                    </div>
                    <p className="text-xs text-[#1D2129]">{m.content}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {m.status !== 'active' && (
                      <button
                        onClick={() => updateMemStatus(m, 'active')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                      >
                        <Check className="h-3 w-3" />
                        采纳
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="编辑记忆条目"
                      title="编辑记忆条目"
                      onClick={() => openEditMem(m)}
                      className="rounded-lg border border-[#E5E7EB] p-1.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="删除记忆条目"
                      title="删除记忆条目"
                      onClick={() => deleteMem(m)}
                      className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
            {filteredMems.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-12 text-center text-xs text-[#86909C]">
                暂无记忆条目；对话中告诉智能体「记住我偏好……」，或点击右上角「新增 / 从其他 AI 导入」。
              </div>
            )}
          </div>
          {memsPager.total > memsPager.pageSize && (
            <div className="overflow-hidden rounded-xl border border-black/[0.07] bg-white">
              <Pagination
                total={memsPager.total}
                page={memsPager.page}
                pageSize={memsPager.pageSize}
                onPageChange={memsPager.setPage}
                onPageSizeChange={memsPager.setPageSize}
                pageSizeOptions={[10, 20, 50]}
              />
            </div>
          )}
        </div>
      )}

      {/* COMMAND MODAL */}
      {cmdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">{editCmdId ? '编辑 / 指令' : '新建 / 自定义指令'}</h2>
              <button
                type="button"
                onClick={() => setCmdModal(false)}
                aria-label="关闭自定义指令弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3.5 p-6 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="cmd-modal-name" className="mb-1 block font-medium text-[#4E5969]">
                    命令触发词（不含斜杠）*
                  </label>
                  <input
                    id="cmd-modal-name"
                    name="cmd_name"
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    placeholder="周报 / 审查合同 / 写邮件"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="cmd-modal-desc" className="mb-1 block font-medium text-[#4E5969]">
                    简短说明
                  </label>
                  <input
                    id="cmd-modal-desc"
                    name="cmd_description"
                    value={cDesc}
                    onChange={(e) => setCDesc(e.target.value)}
                    placeholder="一键生成标准结构化周报"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cmd-modal-template" className="mb-1 block font-medium text-[#4E5969]">
                  指令提示词模板 *
                </label>
                <textarea
                  id="cmd-modal-template"
                  name="cmd_template"
                  value={cTemplate}
                  onChange={(e) => setCTemplate(e.target.value)}
                  rows={5}
                  placeholder="请按【本周核心交付】【关键数据】【下周计划】【风险阻塞】四段输出..."
                  className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono"
                />
              </div>
              <div>
                <div className="mb-1.5 block font-medium text-[#4E5969]">默认关联知识库（触发指令时自动带入）</div>
                <div className="flex flex-wrap gap-1.5">
                  {kbs.map((k) => {
                    const active = cKbIds.includes(k.id)
                    return (
                      <button
                        key={k.id}
                        type="button"
                        onClick={() =>
                          setCKbIds((prev) => (prev.includes(k.id) ? prev.filter((x) => x !== k.id) : [...prev, k.id]))
                        }
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          active
                            ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                            : 'border-[#E5E7EB] text-[#4E5969]'
                        }`}
                      >
                        {k.name}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="flex items-center gap-6 pt-1">
                <label htmlFor="cmd-modal-include-files" className="flex items-center gap-2">
                  <input
                    id="cmd-modal-include-files"
                    name="cmd_include_files"
                    type="checkbox"
                    checked={cIncludeFiles}
                    onChange={(e) => setCIncludeFiles(e.target.checked)}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                  允许携带沙箱文件
                </label>
                <label htmlFor="cmd-modal-enabled" className="flex items-center gap-2">
                  <input
                    id="cmd-modal-enabled"
                    name="cmd_enabled"
                    type="checkbox"
                    checked={cEnabled}
                    onChange={(e) => setCEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                  立即启用
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setCmdModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={saveCmd}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                保存指令
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MEMORY MODAL */}
      {memModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">{editMemId ? '编辑长期记忆' : '新增员工长期记忆'}</h2>
              <button
                type="button"
                onClick={() => setMemModal(false)}
                aria-label="关闭长期记忆弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3.5 p-6 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mem-modal-category" className="mb-1 block font-medium text-[#4E5969]">
                    记忆维度
                  </label>
                  <select
                    id="mem-modal-category"
                    name="memory_category"
                    value={mCategory}
                    onChange={(e) => setMCategory(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                  >
                    {Object.entries(MEM_CATEGORIES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label} ({k})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mem-modal-status" className="mb-1 block font-medium text-[#4E5969]">
                    生效状态
                  </label>
                  <select
                    id="mem-modal-status"
                    name="memory_status"
                    value={mStatus}
                    onChange={(e) => setMStatus(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                  >
                    <option value="active">生效中（自动注入 Prompt）</option>
                    <option value="pending">待确认</option>
                    <option value="rejected">已忽略</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mem-modal-content" className="mb-1 block font-medium text-[#4E5969]">
                  记忆内容 *
                </label>
                <textarea
                  id="mem-modal-content"
                  name="memory_content"
                  value={mContent}
                  onChange={(e) => setMContent(e.target.value)}
                  rows={4}
                  placeholder="例如：输出周报与财务分析时默认使用人民币万元单位，优先用 Markdown 表格对比同比环比。"
                  className="w-full rounded-lg border border-[#E5E7EB] p-3"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setMemModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={saveMem}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                保存记忆
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT FROM OTHER AI MODAL */}
      {importModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">从 ChatGPT / Claude / DeepSeek 一键迁移记忆</h2>
              <button
                type="button"
                onClick={() => setImportModal(false)}
                aria-label="关闭迁移记忆弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-6 text-xs">
              <div className="rounded-xl border border-[#D4E9DF] bg-[#F6FBF9] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B7A56]">第 1 步：复制下方提示词发给你原来的 AI</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(IMPORT_PROMPT_TEMPLATE)
                      notify('提取提示词已复制')
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-[#0B7A56] shadow-xs"
                  >
                    <Copy className="h-3 w-3" />
                    复制提示词
                  </button>
                </div>
                <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] text-[#4E5969]">
                  {IMPORT_PROMPT_TEMPLATE}
                </pre>
              </div>
              <div>
                <label htmlFor="mem-import-raw" className="mb-1 block font-medium text-[#4E5969]">
                  第 2 步：粘贴 AI 返回的 JSON 数组（或逐行纯文本）
                </label>
                <textarea
                  id="mem-import-raw"
                  name="import_memories_raw"
                  value={importRaw}
                  onChange={(e) => setImportRaw(e.target.value)}
                  rows={6}
                  placeholder='[{"category": "preference", "content": "偏好简洁中文要点，代码附注释"}]'
                  className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setImportModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={handleImportMemories}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                解析并导入记忆库
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
