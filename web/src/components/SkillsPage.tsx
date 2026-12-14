import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Code2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FolderOpen,
  Hand,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DepartmentItem, SkillItem, UserItem, apiHeaders, apiJSON, downloadWithAuth } from '../lib/api'
import { ENTERPRISE_SKILL_TEMPLATES, EnterpriseSkillTemplate } from '../lib/skillTemplates'
import { buildSkillsHandbookMarkdown } from '../lib/skillsHandbook'
import PolicyManagerPanel from './PolicyManagerPanel'
import { Pagination, SearchableSelect, Switch, usePagination } from './ui'

interface SkillFile {
  path: string
  content: string
  size_bytes: number
}

interface ScanFinding {
  rule_id: string
  severity: 'high' | 'medium' | 'low'
  title: string
  file_path: string
  line: number
  snippet: string
  remediation: string
}

interface ScanReport {
  status: 'passed' | 'blocked'
  risk_level: 'low' | 'medium' | 'high'
  scanned_at: string
  file_count: number
  high_count: number
  medium_count: number
  low_count: number
  findings: ScanFinding[]
  summary: string
}

interface SkillCategory {
  id: string
  level: number
  parent_source: string
  name: string
  name_en: string
  description: string
  sort_order: number
  visible: boolean
  allowed_dept_ids: string[]
  skill_count: number
}

interface Props {
  departments: DepartmentItem[]
  currentUserRole?: string
  onReloadGlobal: () => void
  onTrySkill?: (skill: SkillItem) => void
}

type SkillsTab = 'list' | 'featured' | 'categories' | 'policies' | 'member' | 'stats'

export default function SkillsPage({ departments, currentUserRole, onReloadGlobal, onTrySkill }: Props) {
  const canManageSkills = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [tab, setTab] = useState<SkillsTab>('list')
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [categories, setCategories] = useState<SkillCategory[]>([])
  const [users, setUsers] = useState<UserItem[]>([])
  const [secCfg, setSecCfg] = useState<any>({})
  const [stats, setStats] = useState<any>(null)
  const [statsDays, setStatsDays] = useState<7 | 30>(30)
  const [toast, setToast] = useState('')
  const [rescanningAll, setRescanningAll] = useState(false)

  async function handleRescanAllSkills() {
    setRescanningAll(true)
    try {
      const res = await apiJSON<{
        total_scanned: number
        passed_count: number
        builtin_exempt_count: number
        blocked_count: number
      }>('/api/v1/skills/rescan-all', { method: 'POST' })
      notify(
        `全量安全复扫完成：共 ${res.total_scanned} 项（安全/内置 ${res.passed_count + res.builtin_exempt_count} · 拦截 ${res.blocked_count}）`,
      )
      loadAll()
    } catch (e: any) {
      notify('全量复扫失败：' + (e?.message || '仅企业超级管理员可执行'))
    } finally {
      setRescanningAll(false)
    }
  }

  // Filters & batch selection
  const [keyword, setKeyword] = useState('')
  const [sourceFilter, setSourceFilter] = useState<'all' | 'custom' | 'builtin'>('all')
  const [scanFilter, setScanFilter] = useState<'all' | 'passed' | 'blocked' | 'builtin_exempt'>('all')
  const [approvalOnly, setApprovalOnly] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [showBatchScope, setShowBatchScope] = useState(false)
  const [batchDepts, setBatchDepts] = useState<string[]>(['dept-root'])

  // Create / ZIP upload / Enterprise Template modal
  const [showCreate, setShowCreate] = useState(false)
  const [createMode, setCreateMode] = useState<'template' | 'zip' | 'manual'>('template')
  const [installingTplSlug, setInstallingTplSlug] = useState<string | null>(null)
  const [newSlug, setNewSlug] = useState('')
  const [newName, setNewName] = useState('')
  const [newCatId, setNewCatId] = useState('cat-l2-data')
  const [newVer, setNewVer] = useState('v1.0.0')
  const [newDesc, setNewDesc] = useState('')
  const [newMD, setNewMD] = useState('# Skill: 企业专属技能\n\n## 适用场景\n描述何时由 Agent 自动调用。\n\n## 执行步骤\n1. 先读取 references/ 规范。\n2. 将最终产物输出到 /workspace/outputs/。\n')
  const [newSaveEnable, setNewSaveEnable] = useState(true)
  const [newRequireApproval, setNewRequireApproval] = useState(false)
  const [newApprovalPrompt, setNewApprovalPrompt] = useState('')
  const [zipUploading, setZipUploading] = useState(false)
  const zipRef = useRef<HTMLInputElement | null>(null)

  // Multi-File Skill Bundle IDE Modal
  const [ideSkill, setIdeSkill] = useState<any>(null)
  const [ideFiles, setIdeFiles] = useState<SkillFile[]>([])
  const [activeFilePath, setActiveFilePath] = useState('SKILL.md')
  const [editorText, setEditorText] = useState('')
  const [newFilePath, setNewFilePath] = useState('')
  const [showNewFileInput, setShowNewFileInput] = useState(false)
  const [envKey, setEnvKey] = useState('')
  const [envVal, setEnvVal] = useState('')
  const [ideDepts, setIdeDepts] = useState<string[]>(['dept-root'])
  const [ideRequireApproval, setIdeRequireApproval] = useState(false)
  const [ideApprovalPrompt, setIdeApprovalPrompt] = useState('')

  // Scan Report Modal
  const [scanModalSkill, setScanModalSkill] = useState<SkillItem | null>(null)
  const [overrideReason, setOverrideReason] = useState('')

  // Category Modal
  const [showNewCat, setShowNewCat] = useState(false)
  const [catName, setCatName] = useState('')
  const [catDesc, setCatDesc] = useState('')
  const [catPos, setCatPos] = useState<'bottom' | 'top'>('bottom')
  const [catDepts, setCatDepts] = useState<string[]>(['dept-root'])

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function loadAll() {
    const [sk, cat, u, sec] = await Promise.all([
      apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
      apiJSON<{ items: SkillCategory[] }>('/api/v1/skill-categories'),
      apiJSON<{ items: UserItem[] }>('/api/v1/users'),
      apiJSON<any>('/api/v1/security/settings'),
    ])
    setSkills(sk.items || [])
    setCategories(cat.items || [])
    setUsers(u.items || [])
    setSecCfg(sec || {})
  }

  async function loadStats(days = statsDays) {
    const st = await apiJSON<any>(`/api/v1/skills/stats?days=${days}`)
    setStats(st)
  }

  useEffect(() => {
    loadAll().catch(() => {})
  }, [])

  useEffect(() => {
    if (!canManageSkills && tab !== 'list' && tab !== 'member') {
      setTab('list')
    }
  }, [canManageSkills, tab])

  useEffect(() => {
    if (tab === 'stats' && canManageSkills) loadStats(statsDays).catch(() => {})
  }, [tab, statsDays, canManageSkills])

  async function openSkillIDE(sk: SkillItem) {
    const detail = await apiJSON<any>(`/api/v1/skills/${sk.id}`)
    setIdeSkill(detail)
    const files: SkillFile[] = detail.files || []
    setIdeFiles(files)
    const first = files.find((f) => f.path === 'SKILL.md') || files[0]
    setActiveFilePath(first?.path || 'SKILL.md')
    setEditorText(first?.content || '')
    setIdeDepts(detail.allowed_dept_ids || ['dept-root'])
    setIdeRequireApproval(Boolean(detail.require_approval))
    setIdeApprovalPrompt(detail.approval_prompt || '')
  }

  function selectIDEFile(f: SkillFile) {
    setActiveFilePath(f.path)
    setEditorText(f.content)
  }

  async function saveIDEFile() {
    if (!ideSkill) return
    const res = await apiJSON<{ path: string; scan_report: ScanReport }>(`/api/v1/skills/${ideSkill.id}/files`, {
      method: 'PUT',
      body: JSON.stringify({ path: activeFilePath, content: editorText }),
    })
    notify(
      res.scan_report.status === 'blocked'
        ? `已保存 ${activeFilePath}，但触发高危安全阻断（${res.scan_report.high_count} 项）！`
        : `已保存 ${activeFilePath} 并通过静态安全扫描`,
    )
    await openSkillIDE(ideSkill)
    await loadAll()
    onReloadGlobal()
  }

  async function createIDEFile() {
    if (!ideSkill || !newFilePath.trim()) return
    const p = newFilePath.trim()
    const starter = p.endsWith('.py')
      ? '#!/usr/bin/env python3\nimport sys\nprint("CorpDock skill script ready")\n'
      : p.endsWith('.md')
        ? `# ${p}\n\n在此编写参考文档或规范。`
        : ''
    await apiJSON(`/api/v1/skills/${ideSkill.id}/files`, {
      method: 'PUT',
      body: JSON.stringify({ path: p, content: starter }),
    })
    setNewFilePath('')
    setShowNewFileInput(false)
    await openSkillIDE(ideSkill)
    setActiveFilePath(p)
    setEditorText(starter)
    notify(`已新增文件 ${p}`)
  }

  async function deleteIDEFile(p: string) {
    if (!ideSkill) return
    await apiJSON(`/api/v1/skills/${ideSkill.id}/files?path=${encodeURIComponent(p)}`, { method: 'DELETE' })
    notify(`已删除文件 ${p}`)
    await openSkillIDE(ideSkill)
  }

  async function saveIDEScopeAndEnv() {
    if (!ideSkill) return
    const payload: any = {
      allowed_dept_ids: ideDepts,
      require_approval: ideRequireApproval,
      approval_prompt: ideApprovalPrompt.trim(),
    }
    if (envKey.trim() && envVal.trim()) {
      payload.env_vars = { [envKey.trim()]: envVal.trim() }
    }
    await apiJSON(`/api/v1/skills/${ideSkill.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
    setEnvKey('')
    setEnvVal('')
    notify(
      ideRequireApproval
        ? '技能可见范围、人工确认门禁（已开启）与加密变量已更新'
        : '技能可见范围、人工确认门禁与加密变量已更新',
    )
    await openSkillIDE(ideSkill)
    await loadAll()
    onReloadGlobal()
  }

  async function installSkillTemplate(tpl: EnterpriseSkillTemplate) {
    setInstallingTplSlug(tpl.slug)
    try {
      const catMatch = l2Cats.find((c) => c.id === tpl.category_id)?.id || l2Cats[0]?.id || tpl.category_id
      const res = await apiJSON<{ id: string; scan_report: ScanReport }>('/api/v1/skills', {
        method: 'POST',
        body: JSON.stringify({
          slug: tpl.slug,
          name: tpl.name,
          category_id: catMatch,
          version: tpl.version,
          description: tpl.description,
          content_md: tpl.content_md,
          files: tpl.files,
          save_and_enable: newSaveEnable,
        }),
      })
      notify(
        res.scan_report?.status === 'blocked'
          ? `模板《${tpl.name}》已安装，但命中高危扫描项已阻断启用`
          : `已一键安装企业技能模板《${tpl.name}》（含 ${tpl.files.length} 个文件，已通过安全扫描）`,
      )
      await loadAll()
      onReloadGlobal()
    } catch (e: any) {
      notify(`模板安装失败：${e?.message || '未知错误'}`)
    } finally {
      setInstallingTplSlug(null)
    }
  }

  async function createManualSkill() {
    if (!newName.trim()) return
    const res = await apiJSON<{ id: string; scan_report: ScanReport }>('/api/v1/skills', {
      method: 'POST',
      body: JSON.stringify({
        slug: newSlug.trim(),
        name: newName.trim(),
        category_id: newCatId,
        version: newVer.trim() || 'v1.0.0',
        description: newDesc.trim(),
        content_md: newMD,
        save_and_enable: newSaveEnable,
        require_approval: newRequireApproval,
        approval_prompt: newApprovalPrompt.trim(),
      }),
    })
    setShowCreate(false)
    setNewName('')
    setNewSlug('')
    setNewDesc('')
    setNewRequireApproval(false)
    setNewApprovalPrompt('')
    notify(
      res.scan_report.status === 'blocked'
        ? `技能已创建，但命中 ${res.scan_report.high_count} 项高危扫描规则，已自动阻断启用`
        : '企业技能包已创建并通过安全扫描',
    )
    await loadAll()
    onReloadGlobal()
  }

  async function handleZipUpload(file: File) {
    setZipUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (newName.trim()) fd.append('name', newName.trim())
      if (newSlug.trim()) fd.append('slug', newSlug.trim())
      if (newCatId) fd.append('category_id', newCatId)
      if (newVer.trim()) fd.append('version', newVer.trim())
      if (newDesc.trim()) fd.append('description', newDesc.trim())
      fd.append('save_and_enable', String(newSaveEnable))
      const res = await fetch('/api/v1/skills/import-zip', {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setShowCreate(false)
      notify(
        data.scan_report?.status === 'blocked'
          ? `ZIP 导入完成（${data.file_count} 文件），但命中高危扫描项已阻断启用！`
          : `ZIP 技能包导入成功（${data.file_count} 个文件，已通过静态安全扫描）`,
      )
      await loadAll()
      onReloadGlobal()
    } catch (e: any) {
      notify(`导入失败: ${e.message}`)
    } finally {
      setZipUploading(false)
    }
  }

  async function toggleSkillEnabled(sk: SkillItem) {
    try {
      await apiJSON(`/api/v1/skills/${sk.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !sk.enabled }),
      })
      await loadAll()
      onReloadGlobal()
    } catch (e: any) {
      notify(e.message)
    }
  }

  async function deleteSkill(sk: SkillItem) {
    try {
      await apiJSON(`/api/v1/skills/${sk.id}`, { method: 'DELETE' })
      notify(`已删除技能 ${sk.name}`)
      await loadAll()
      onReloadGlobal()
    } catch (e: any) {
      notify(e.message)
    }
  }

  async function runBatch(action: 'enable' | 'disable' | 'scope') {
    if (selectedIds.length === 0) return
    const res = await apiJSON<{ succeeded: string[]; failed: Array<{ id: string; name?: string; reason: string }> }>(
      '/api/v1/skills/batch',
      {
        method: 'POST',
        body: JSON.stringify({
          action,
          skill_ids: selectedIds,
          allowed_dept_ids: action === 'scope' ? batchDepts : undefined,
        }),
      },
    )
    setShowBatchScope(false)
    if (res.failed.length > 0) {
      setSelectedIds(res.failed.map((f) => f.id))
      notify(`成功 ${res.succeeded.length} 项，失败 ${res.failed.length} 项（已保留失败勾选）`)
    } else {
      setSelectedIds([])
      notify(`批量操作完成（共 ${res.succeeded.length} 项）`)
    }
    await loadAll()
    onReloadGlobal()
  }

  async function overrideRisk(sk: SkillItem) {
    await apiJSON(`/api/v1/skills/${sk.id}/override-risk`, {
      method: 'POST',
      body: JSON.stringify({ reason: overrideReason.trim() || '超管复核确认业务必需，特批放行' }),
    })
    setScanModalSkill(null)
    setOverrideReason('')
    notify('已确认风险特批放行并写入企业安全审计日志')
    await loadAll()
    onReloadGlobal()
  }

  async function toggleFeatured(sk: SkillItem) {
    await apiJSON(`/api/v1/skills/${sk.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_featured: !sk.is_featured }),
    })
    await loadAll()
  }

  async function saveSecPatch(patch: Record<string, any>) {
    const updated = await apiJSON<any>('/api/v1/security/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
    setSecCfg(updated)
    notify('策略已保存并即时生效')
  }

  async function createCategory() {
    if (!catName.trim()) return
    await apiJSON('/api/v1/skill-categories', {
      method: 'POST',
      body: JSON.stringify({
        parent_source: 'custom',
        name: catName.trim(),
        description: catDesc.trim(),
        position: catPos,
        allowed_dept_ids: catDepts,
      }),
    })
    setShowNewCat(false)
    setCatName('')
    setCatDesc('')
    notify('二级技能分类已创建')
    loadAll()
  }

  async function updateCategory(id: string, patch: any) {
    await apiJSON(`/api/v1/skill-categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
    loadAll()
  }

  async function deleteCategory(cat: SkillCategory) {
    try {
      await apiJSON(`/api/v1/skill-categories/${cat.id}`, { method: 'DELETE' })
      notify(`已删除分类 ${cat.name}`)
      loadAll()
    } catch (e: any) {
      notify(e.message)
    }
  }

  function deptLabel(id: string) {
    return departments.find((d) => d.id === id)?.name || id
  }

  const l1Cats = categories.filter((c) => c.level === 1)
  const l2Cats = categories.filter((c) => c.level === 2)

  const filteredSkills = skills.filter((sk) => {
    if (sourceFilter !== 'all' && (sk.source || 'custom') !== sourceFilter) return false
    if (scanFilter !== 'all' && (sk.scan_status || 'passed') !== scanFilter) return false
    if (approvalOnly && !sk.require_approval) return false
    if (keyword.trim()) {
      const kw = keyword.trim().toLowerCase()
      if (!sk.name.toLowerCase().includes(kw) && !sk.slug.toLowerCase().includes(kw) && !(sk.description || '').toLowerCase().includes(kw)) {
        return false
      }
    }
    return true
  })

  const featuredSkills = skills.filter((s) => s.is_featured && s.enabled)
  const skillsPager = usePagination(filteredSkills, 10)

  function renderSkillGlyph(cat: string, slug: string) {
    const hay = `${cat} ${slug}`.toLowerCase()
    if (hay.includes('数据') || hay.includes('excel') || hay.includes('报表') || hay.includes('财务')) {
      return (
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70">
          <FileSpreadsheet className="h-4 w-4" />
        </div>
      )
    }
    if (hay.includes('制度') || hay.includes('合规') || hay.includes('知识') || hay.includes('policy')) {
      return (
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 border border-sky-200/70">
          <BookOpen className="h-4 w-4" />
        </div>
      )
    }
    if (hay.includes('开发') || hay.includes('代码') || hay.includes('sql') || hay.includes('dev')) {
      return (
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-700 border border-violet-200/70">
          <Code2 className="h-4 w-4" />
        </div>
      )
    }
    return (
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 border border-amber-200/70">
        <Layers className="h-4 w-4" />
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
      {/* Header (Raycast Store — DESIGN_SYSTEM.md §4.8) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">企业业务技能</h1>
          <p className="max-w-3xl text-[13px] text-[#71717A]">
            上传或管理团队常用业务技能包，支持自动安全检查、按部门下发权限与一键调用。
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          {canManageSkills && (
            <button
              type="button"
              disabled={rescanningAll || skills.length === 0}
              onClick={handleRescanAllSkills}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB] disabled:opacity-45"
            >
              <ShieldCheck className={`h-3.5 w-3.5 ${rescanningAll ? 'animate-pulse text-[#0D9468]' : ''}`} />
              {rescanningAll ? '复扫中...' : '全量安全复扫'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const deptMap: Record<string, string> = {}
              for (const d of departments || []) deptMap[d.id] = d.name
              const md = buildSkillsHandbookMarkdown(skills, deptMap)
              const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `corpdock-skills-handbook-${new Date().toISOString().slice(0, 10)}.md`
              a.click()
              URL.revokeObjectURL(url)
              notify('已导出《企业 AI 技能使用手册》Markdown，可直接发给全员')
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
          >
            <Download className="h-3.5 w-3.5" />
            导出技能手册
          </button>
          {canManageSkills && (
            <>
              <button
                type="button"
                onClick={() => {
                  setCreateMode('template')
                  setShowCreate(true)
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#18181B] shadow-2xs transition hover:border-[#0D9468]/45 hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                企业场景模板库
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateMode('zip')
                  setShowCreate(true)
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
              >
                <Upload className="h-3.5 w-3.5" />
                上传 / 新建技能包
              </button>
            </>
          )}
        </div>
      </div>

      {/* Enterprise Skill Governance Tabs */}
      <div className="flex flex-wrap items-center gap-5 border-b border-[#E5E7EB]">
        {[
          { id: 'list', label: `技能列表 (${skills.length})`, adminOnly: false },
          { id: 'featured', label: `精选技能管理 (${featuredSkills.length})`, adminOnly: true },
          { id: 'categories', label: `分类管理 (${l2Cats.length})`, adminOnly: true },
          { id: 'policies', label: '技能下发策略', adminOnly: true },
          { id: 'member', label: '成员自定义技能', adminOnly: false },
          { id: 'stats', label: '技能调用统计', adminOnly: true },
        ]
          .filter((t) => !t.adminOnly || canManageSkills)
          .map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as SkillsTab)}
            className={`border-b-2 pb-2.5 text-xs font-medium transition ${
              tab === t.id
                ? 'border-[#0D9468] text-[#0B7A56]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: SKILL LIST + MULTI-FILE IDE + SECURITY SCAN ==================== */}
      {tab === 'list' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#86909C]" />
                <input
                  id="skill-search-input"
                  name="skill_search"
                  aria-label="按技能名称或 slug 搜索"
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value)
                    setSelectedIds([])
                  }}
                  placeholder="按技能名称或标识搜索..."
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#1D2129] sm:w-56"
                />
              </div>

              <div className="inline-flex items-center gap-0.5 rounded-xl bg-[#F4F5F7] p-1 text-[12px]">
                {[
                  { id: 'all', label: `全部 (${skills.length})` },
                  { id: 'custom', label: `企业自建 (${skills.filter((s) => s.source !== 'builtin').length})` },
                  { id: 'builtin', label: `官方内置 (${skills.filter((s) => s.source === 'builtin').length})` },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSourceFilter(s.id as any)
                      setSelectedIds([])
                    }}
                    className={`rounded-lg px-3 py-1 font-medium transition ${
                      sourceFilter === s.id
                        ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[#6B7280] hover:text-[#18181B]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="w-36">
                <SearchableSelect
                  id="skill-scan-filter"
                  ariaLabel="按安全扫描状态筛选技能"
                  size="sm"
                  searchable={false}
                  value={scanFilter}
                  onChange={(val) => setScanFilter(val as any)}
                  options={[
                    { value: 'all', label: '全部安全状态' },
                    { value: 'passed', label: '已通过扫描' },
                    { value: 'blocked', label: '风险阻断' },
                    { value: 'builtin_exempt', label: '内置免扫' },
                  ]}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setApprovalOnly((v) => !v)
                  setSelectedIds([])
                }}
                className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                  approvalOnly
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                    : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-indigo-300 hover:text-indigo-700'
                }`}
                title="筛选开启了「执行前需人工确认 (HITL)」的受控技能"
              >
                需人工确认 ({skills.filter((s) => s.require_approval).length})
              </button>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-3 py-1.5 text-xs">
                <span className="font-semibold text-[#0B7A56]">已选 {selectedIds.length} 项：</span>
                <button onClick={() => runBatch('enable')} className="rounded bg-white px-2.5 py-1 font-medium text-emerald-700 hover:bg-emerald-50">
                  批量启用
                </button>
                <button onClick={() => runBatch('disable')} className="rounded bg-white px-2.5 py-1 font-medium text-[#4E5969] hover:bg-[#F7F8FA]">
                  批量停用
                </button>
                <button onClick={() => setShowBatchScope(true)} className="rounded bg-white px-2.5 py-1 font-medium text-[#0B7A56] hover:bg-[#F6FBF9]">
                  批量改可见范围
                </button>
              </div>
            )}
          </div>

          {/* Skills Enterprise Table */}
          <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#F2F3F5] bg-[#FAFAFB] text-[11px] font-medium text-[#86909C]">
                <tr>
                  <th className="w-9 px-3 py-3">
                    <input
                      id="skills-select-all"
                      name="skills_select_all"
                      aria-label="全选技能"
                      type="checkbox"
                      checked={filteredSkills.length > 0 && selectedIds.length === filteredSkills.length}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? filteredSkills.map((s) => s.id) : [])
                      }
                      className="accent-[#0D9468]"
                    />
                  </th>
                  <th className="px-3 py-3">技能名称 / 包结构</th>
                  <th className="px-3 py-3">分类 / 来源</th>
                  <th className="px-3 py-3">版本</th>
                  <th className="px-3 py-3">可见范围</th>
                  <th className="px-3 py-3">安全扫描</th>
                  <th className="px-3 py-3">绑定 / 调用</th>
                  <th className="px-3 py-3">启用</th>
                  <th className="px-3 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F5]">
                {skillsPager.items.map((sk) => {
                  const isBlocked = sk.scan_status === 'blocked' && !sk.scan_override_by
                  return (
                    <tr key={sk.id} className="hover:bg-[#FAFBFC]">
                      <td className="px-3 py-3">
                        <input
                          id={`skill-select-${sk.id}`}
                          name={`skill_select_${sk.id}`}
                          aria-label={`选择技能 ${sk.name}`}
                          type="checkbox"
                          checked={selectedIds.includes(sk.id)}
                          onChange={(e) =>
                            setSelectedIds(
                              e.target.checked ? [...selectedIds, sk.id] : selectedIds.filter((x) => x !== sk.id),
                            )
                          }
                          className="accent-[#0D9468]"
                        />
                      </td>
                      <td className="max-w-sm px-3 py-3">
                        <div className="flex items-start gap-2.5">
                          {renderSkillGlyph(sk.category || '', sk.slug || '')}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                              <button onClick={() => openSkillIDE(sk)} className="truncate hover:text-[#0B7A56]">
                                {sk.name}
                              </button>
                              {sk.is_featured && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
                              {sk.require_approval && (
                                <span
                                  title={sk.approval_prompt || '执行该技能前会暂停并等待用户人工确认'}
                                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                                >
                                  <Hand className="h-2.5 w-2.5" />
                                  需确认
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[#86909C]">
                              <span>{sk.slug}</span>
                              <span>·</span>
                              <span className="text-[#0B7A56]">{sk.file_count ?? 1} 个包文件</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-[#1D2129]">{sk.category}</div>
                        <span
                          className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] ${
                            sk.source === 'builtin'
                              ? 'bg-[#EEF7F3] text-[#0B7A56]'
                              : 'bg-[#F2F3F5] text-[#4E5969]'
                          }`}
                        >
                          {sk.source === 'builtin' ? '官方内置' : '企业自建'}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-[#4E5969]">{sk.version}</td>
                      <td className="px-3 py-3">
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700">
                          <Lock className="h-2.5 w-2.5" />
                          {(sk.allowed_dept_ids || ['dept-root']).map(deptLabel).join(', ')}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        {sk.scan_status === 'builtin_exempt' ? (
                          <span className="text-[11px] text-[#86909C]">— 内置免扫</span>
                        ) : isBlocked ? (
                          <button
                            onClick={() => setScanModalSkill(sk)}
                            className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-100"
                          >
                            <ShieldAlert className="h-3 w-3" />
                            风险阻断（查报告）
                          </button>
                        ) : sk.scan_override_by ? (
                          <button
                            onClick={() => setScanModalSkill(sk)}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            已特批放行
                          </button>
                        ) : (
                          <button
                            onClick={() => setScanModalSkill(sk)}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            已通过
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-[#4E5969]">
                        {sk.bound_agent_count ?? 0} 个助手 · {sk.invoke_count ?? 0} 次调用
                      </td>
                      <td className="px-3 py-3">
                        <Switch
                          id={`skill-toggle-${sk.id}`}
                          size="sm"
                          disabled={isBlocked}
                          checked={sk.enabled}
                          ariaLabel={isBlocked ? `技能 ${sk.name} 命中高危扫描不可启用` : `启用或停用技能 ${sk.name}`}
                          onChange={() => toggleSkillEnabled(sk)}
                        />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => openSkillIDE(sk)}
                            className="inline-flex items-center gap-1 font-medium text-[#0B7A56] hover:underline"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            文件与配置
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadWithAuth(`/api/v1/skills/${sk.id}/export-zip`, `${sk.slug || sk.id}.zip`).catch((e) => notify('导出失败: ' + e.message))}
                            className="text-[#4E5969] hover:text-[#0B7A56]"
                            title="导出 .zip 技能包"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          {sk.source !== 'builtin' && (
                            <button onClick={() => deleteSkill(sk)} className="text-rose-500 hover:text-rose-700" title="删除">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <Pagination
              total={skillsPager.total}
              page={skillsPager.page}
              pageSize={skillsPager.pageSize}
              onPageChange={skillsPager.setPage}
              onPageSizeChange={skillsPager.setPageSize}
            />
          </div>
        </div>
      )}

      {/* ==================== TAB 2: FEATURED SKILLS ==================== */}
      {tab === 'featured' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F3F5] pb-3.5">
              <div>
                <div className="text-sm font-semibold text-[#1D2129]">员工端「精选技能区」实时预览</div>
                <div className="text-[11px] text-[#86909C]">配置员工工作台技能市场顶部置顶推荐的精选技能（上限 20 个）</div>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <div className="inline-flex items-center gap-2 font-medium text-[#1D2129]">
                  <Switch
                    id="skills-featured-enabled"
                    size="sm"
                    checked={secCfg.featured_skills_enabled !== false}
                    onChange={(next) => saveSecPatch({ featured_skills_enabled: next })}
                    ariaLabel="精选技能显示在客户端"
                  />
                  <span>显示在客户端</span>
                </div>
                <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 font-medium text-[#0B7A56]">
                  当前精选 {featuredSkills.length} / {secCfg.featured_skills_limit || 20}
                </span>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {featuredSkills.map((sk) => (
                <div key={sk.id} className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1D2129]">{sk.name}</span>
                    <button onClick={() => toggleFeatured(sk)} className="text-[10px] text-rose-500 hover:underline">
                      移出
                    </button>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-[#4E5969]">{sk.description}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 text-xs font-semibold text-[#1D2129]">候选技能列表（仅已启用且扫描通过的技能可加入精选）</div>
            <div className="grid gap-2 md:grid-cols-3">
              {skills
                .filter((s) => s.enabled)
                .map((sk) => (
                  <div key={sk.id} className="flex items-center justify-between rounded-lg border border-[#E5E7EB] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#1D2129]">{sk.name}</div>
                      <div className="text-[10px] text-[#86909C]">{sk.category}</div>
                    </div>
                    <button
                      onClick={() => toggleFeatured(sk)}
                      className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                        sk.is_featured
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-[#EEF7F3] text-[#0B7A56] hover:bg-[#0D9468] hover:text-white'
                      }`}
                    >
                      {sk.is_featured ? '已精选 ★' : '+ 加入精选'}
                    </button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 2-LEVEL CATEGORIES ==================== */}
      {tab === 'categories' && (
        <div className="space-y-4">
          {/* L1 Fixed 4 Tabs */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 text-sm font-semibold text-[#1D2129]">一级分类名称管理（固定 4 栏 · 支持改名与显示开关）</div>
            <div className="grid gap-3 md:grid-cols-4">
              {l1Cats.map((c) => (
                <div key={c.id} className="space-y-2 rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1D2129]">{c.name}</span>
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#4E5969]">
                      <input
                        id={`skills-cat-vis-${c.id}`}
                        name={`cat_visible_${c.id}`}
                        type="checkbox"
                        checked={c.visible}
                        onChange={(e) => updateCategory(c.id, { visible: e.target.checked })}
                        className="accent-[#0D9468]"
                      />
                      显示
                    </label>
                  </div>
                  <div className="font-mono text-[10px] text-[#86909C]">{c.name_en}</div>
                  <div className="text-[11px] text-[#4E5969]">{c.description}</div>
                </div>
              ))}
            </div>
          </div>

          {/* L2 Business Categories */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-[#1D2129]">二级业务分类（支持部门可见范围控制与排序）</div>
                <div className="text-[11px] text-[#86909C]">未命中分类可见范围的员工，在「权限查询」中会以橙色标签标出原因</div>
              </div>
              <button
                onClick={() => setShowNewCat(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增二级分类
              </button>
            </div>
            <div className="divide-y divide-[#F2F3F5] text-xs">
              {l2Cats.map((c, idx) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="flex items-center gap-2 font-semibold text-[#1D2129]">
                      {c.name}
                      <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[#4E5969]">
                        {c.skill_count} 个技能
                      </span>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-normal text-emerald-700">
                        可见：{(c.allowed_dept_ids || ['dept-root']).map(deptLabel).join(', ')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#86909C]">{c.description}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={idx === 0}
                      onClick={() => updateCategory(c.id, { sort_order: Math.max(1, c.sort_order - 15) })}
                      className="rounded border border-[#E5E7EB] p-1 text-[#4E5969] disabled:opacity-30"
                      title="上移"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      disabled={idx === l2Cats.length - 1}
                      onClick={() => updateCategory(c.id, { sort_order: c.sort_order + 15 })}
                      className="rounded border border-[#E5E7EB] p-1 text-[#4E5969] disabled:opacity-30"
                      title="下移"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      disabled={c.skill_count > 0 || c.parent_source === 'builtin'}
                      title={c.skill_count > 0 ? '该分类下仍有关联技能不可删除' : '删除分类'}
                      onClick={() => deleteCategory(c)}
                      className="rounded border border-[#E5E7EB] px-2.5 py-1 text-rose-600 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: SKILL POLICIES & PERMISSION LOOKUP ==================== */}
      {tab === 'policies' && (
        <PolicyManagerPanel
          resourceType="skill"
          resourceLabel="技能"
          resources={skills.map((s) => ({ id: s.id, name: `${s.name} (${s.slug})` }))}
          departments={departments}
          users={users}
        />
      )}

      {/* ==================== TAB 5: MEMBER CUSTOM SKILL POLICY ==================== */}
      {tab === 'member' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="text-sm font-semibold text-[#1D2129]">成员自定义技能上传策略</div>
            <p className="text-xs leading-relaxed text-[#4E5969]">
              控制企业成员是否可以自行上传个人技能包。成员自定义技能仅对本人可见，且同样受安全中心「禁止高风险技能」约束。
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                { id: 'allow_all', label: '允许所有用户' },
                { id: 'restrict', label: '限定策略（仅白名单部门）' },
                { id: 'block', label: '屏蔽策略（黑名单部门禁止）' },
                { id: 'deny_all', label: '禁止所有用户' },
              ].map((opt) => {
                const cur = secCfg.member_custom_skill_policy?.mode || 'restrict'
                return (
                  <button
                    key={opt.id}
                    onClick={() =>
                      saveSecPatch({
                        member_custom_skill_policy: { ...(secCfg.member_custom_skill_policy || {}), mode: opt.id },
                      })
                    }
                    className={`rounded-lg border px-3 py-2 text-left font-medium ${
                      cur === opt.id
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="text-sm font-semibold text-[#1D2129]">新增官方内置技能默认状态</div>
            <p className="text-xs leading-relaxed text-[#4E5969]">
              适用于「先审后用」的企业：设为默认禁用后，平台后续新增的内置技能需管理员审核并手动启用后才下发给员工。
            </p>
            <div className="flex gap-2 text-xs">
              {[
                { val: true, label: '默认启用' },
                { val: false, label: '默认禁用（先审后用）' },
              ].map((o) => (
                <button
                  key={String(o.val)}
                  onClick={() => saveSecPatch({ new_builtin_skill_default_enabled: o.val })}
                  className={`rounded-lg border px-4 py-2 font-medium ${
                    (secCfg.new_builtin_skill_default_enabled ?? true) === o.val
                      ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                      : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 6: USAGE ANALYTICS ==================== */}
      {tab === 'stats' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              {[7, 30].map((d) => (
                <button
                  key={d}
                  onClick={() => setStatsDays(d as any)}
                  className={`rounded-lg px-3 py-1.5 font-medium ${
                    statsDays === d ? 'bg-[#0D9468] text-white' : 'border border-[#E5E7EB] bg-white text-[#4E5969]'
                  }`}
                >
                  近 {d} 天
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => downloadWithAuth(`/api/v1/skills/stats?days=${statsDays}&export=csv`, `corpdock-skills-stats-${statsDays}d.csv`).catch((e) => notify('导出失败: ' + e.message))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
            >
              <Download className="h-3.5 w-3.5" />
              导出 CSV 报表
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">累计真实技能调用次数（近 {statsDays} 天）</div>
              <div className="mt-1 text-2xl font-bold text-[#0B7A56]">{stats?.total_invokes ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">技能与 Agent 挂载绑定总数</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600">{stats?.total_bindings ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">企业已收录技能包</div>
              <div className="mt-1 text-2xl font-bold text-[#1D2129]">{skills.length}</div>
            </div>
          </div>

          {(stats?.trend || []).length > 0 && (
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
              <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
                <BarChart3 className="h-4 w-4 text-[#0B7A56]" />
                每日调用趋势
              </div>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={stats.trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F2F3F5" />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="invokes" stroke="#0D9468" fill="#EEF7F3" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#F2F3F5] bg-[#FAFAFB] text-[11px] font-medium text-[#86909C]">
                <tr>
                  <th className="px-4 py-3">技能名称</th>
                  <th className="px-4 py-3">来源</th>
                  <th className="px-4 py-3">分类</th>
                  <th className="px-4 py-3">调用次数</th>
                  <th className="px-4 py-3">去重调用人数</th>
                  <th className="px-4 py-3">绑定 Agent 数</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F5]">
                {(stats?.items || []).map((it: any) => (
                  <tr key={it.skill_id}>
                    <td className="px-4 py-3 font-medium text-[#1D2129]">{it.skill_name}</td>
                    <td className="px-4 py-3 text-[#4E5969]">{it.source === 'builtin' ? '官方内置' : '企业自建'}</td>
                    <td className="px-4 py-3 text-[#4E5969]">{it.category}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#0B7A56]">{it.invoke_count}</td>
                    <td className="px-4 py-3 font-mono text-[#4E5969]">{it.unique_users}</td>
                    <td className="px-4 py-3 font-mono text-[#4E5969]">{it.bound_agents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              total={skillsPager.total}
              page={skillsPager.page}
              pageSize={skillsPager.pageSize}
              onPageChange={skillsPager.setPage}
              onPageSizeChange={skillsPager.setPageSize}
            />
          </div>
        </div>
      )}

      {/* ==================== MULTI-FILE SKILL BUNDLE IDE MODAL ==================== */}
      {ideSkill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
          <div className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <FolderOpen className="h-4 w-4 text-[#0B7A56]" />
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                    {ideSkill.name}
                    <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[#4E5969]">
                      /workspace/skills/{ideSkill.slug}/
                    </span>
                    <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[#0B7A56]">
                      {ideSkill.version}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#86909C]">
                    Agent 运行时自动将下方完整目录树挂载到隔离 Docker 沙箱，支持执行 scripts/ 脚本与阅读 references/ 规范
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onTrySkill && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = ideSkill
                      setIdeSkill(null)
                      onTrySkill(target)
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                    title="直接跳转到对话工作台并挂载此技能进行实测（若已开启人工确认可当场验证确认卡）"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    在对话中试用
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => downloadWithAuth(`/api/v1/skills/${ideSkill.id}/export-zip`, `${ideSkill.slug || ideSkill.id}.zip`).catch((e) => notify('导出失败: ' + e.message))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出 .zip
                </button>
                <button onClick={() => setIdeSkill(null)} className="text-[#86909C] hover:text-[#1D2129]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-12">
              {/* Left File Tree + Scope + Env Vars */}
              <div className="col-span-4 flex flex-col justify-between overflow-y-auto border-r border-[#E5E7EB] bg-[#FAFAFB] p-4 text-xs">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1D2129]">技能包文件树 ({ideFiles.length})</span>
                    <button
                      onClick={() => setShowNewFileInput((v) => !v)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#0B7A56] hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      新建文件
                    </button>
                  </div>

                  {showNewFileInput && (
                    <div className="flex gap-1.5">
                      <input
                        id="skills-ide-new-file"
                        name="ide_new_file_path"
                        aria-label="新建技能文件路径"
                        value={newFilePath}
                        onChange={(e) => setNewFilePath(e.target.value)}
                        placeholder="如 scripts/run.py 或 references/guide.md"
                        className="h-8 flex-1 rounded-lg border border-[#0D9468] bg-white px-2 font-mono text-[11px]"
                      />
                      <button
                        onClick={createIDEFile}
                        className="rounded-lg bg-[#0D9468] px-2.5 text-[11px] font-medium text-white"
                      >
                        创建
                      </button>
                    </div>
                  )}

                  <div className="space-y-1">
                    {ideFiles.map((f) => (
                      <div
                        key={f.path}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-2 transition ${
                          activeFilePath === f.path
                            ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                            : 'text-[#4E5969] hover:bg-white'
                        }`}
                      >
                        <button
                          onClick={() => selectIDEFile(f)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-[11px]"
                        >
                          <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{f.path}</span>
                        </button>
                        {f.path !== 'SKILL.md' && (
                          <button
                            onClick={() => deleteIDEFile(f.path)}
                            className="ml-1 text-[#86909C] hover:text-rose-600"
                            title="删除文件"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Visibility Scope & Space Env Vars */}
                <div className="mt-5 space-y-3 border-t border-[#E5E7EB] pt-4">
                  <div>
                    <div className="mb-1.5 font-semibold text-[#1D2129]">部门可见范围</div>
                    <div className="flex flex-wrap gap-1.5">
                      {departments.map((d) => {
                        const checked = ideDepts.includes(d.id)
                        return (
                          <label
                            key={d.id}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${
                              checked ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]' : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                            }`}
                          >
                            <input
                              id={`skills-ide-dept-${d.id}`}
                              name={`ide_dept_${d.id}`}
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setIdeDepts(checked ? ideDepts.filter((x) => x !== d.id) : [...ideDepts, d.id])
                              }
                              className="accent-[#0D9468]"
                            />
                            {d.name}
                          </label>
                        )
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 font-semibold text-[#1D2129]">空间级技能密钥/变量（AES-256 加密）</div>
                    {(ideSkill.env_vars || []).length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1">
                        {ideSkill.env_vars.map((ev: any) => (
                          <span key={ev.key} className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700">
                            {ev.key}=***
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        id="skills-ide-env-key"
                        name="ide_env_key"
                        aria-label="技能环境变量名"
                        value={envKey}
                        onChange={(e) => setEnvKey(e.target.value)}
                        placeholder="变量名如 REPORT_BRAND"
                        className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 font-mono text-[11px]"
                      />
                      <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                        <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                        <input
                          id="skills-ide-env-val"
                          name="ide_env_val"
                          aria-label="技能环境变量密文值"
                          type="password"
                          autoComplete="new-password"
                          value={envVal}
                          onChange={(e) => setEnvVal(e.target.value)}
                          placeholder="密文值"
                          className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 font-mono text-[11px]"
                        />
                      </form>
                    </div>
                  </div>

                  {/* Human-in-the-Loop Skill Confirmation Gate */}
                  <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/35 p-3">
                    <label className="flex cursor-pointer items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1 font-semibold text-indigo-950">
                          <Hand className="h-3.5 w-3.5 text-indigo-600" />
                          <span>执行前需人工确认 (HITL)</span>
                        </div>
                        <div className="mt-0.5 text-[10.5px] leading-relaxed text-[#4E5969]">
                          开启后，助手加载并执行此技能时会在对话中暂停，等待用户点「同意并继续」或「本会话免确认」。
                        </div>
                      </div>
                      <input
                        id="skills-ide-require-approval"
                        name="ide_require_approval"
                        type="checkbox"
                        checked={ideRequireApproval}
                        onChange={(e) => setIdeRequireApproval(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[#0D9468]"
                      />
                    </label>
                    {ideRequireApproval && (
                      <div className="mt-2">
                        <label htmlFor="skills-ide-approval-prompt" className="mb-1 block text-[10.5px] font-medium text-indigo-900">
                          自定义确认卡片提示语（可选）
                        </label>
                        <input
                          id="skills-ide-approval-prompt"
                          name="ide_approval_prompt"
                          value={ideApprovalPrompt}
                          onChange={(e) => setIdeApprovalPrompt(e.target.value)}
                          placeholder="如：该技能涉及对外报价或批量脚本，请核对参数后放行"
                          className="h-8 w-full rounded-lg border border-indigo-200 bg-white px-2.5 text-[11px] text-[#1D2129] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    onClick={saveIDEScopeAndEnv}
                    className="w-full rounded-lg border border-[#0D9468] bg-white py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    保存范围、确认门禁与环境变量
                  </button>
                </div>
              </div>

              {/* Right Code Editor */}
              <div className="col-span-8 flex flex-col">
                <div className="flex items-center justify-between border-b border-[#F2F3F5] bg-white px-4 py-2.5 text-xs">
                  <span className="font-mono font-semibold text-[#1D2129]">{activeFilePath}</span>
                  <button
                    onClick={saveIDEFile}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存文件并触发安全扫描
                  </button>
                </div>
                <textarea
                  id="skills-ide-editor"
                  name="ide_file_content"
                  aria-label="技能文件代码编辑器"
                  value={editorText}
                  onChange={(e) => setEditorText(e.target.value)}
                  spellCheck={false}
                  className="flex-1 resize-none bg-[#FAFAFB] p-4 font-mono text-xs leading-relaxed text-[#1D2129] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SECURITY SCAN REPORT & RISK OVERRIDE MODAL ==================== */}
      {scanModalSkill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
              <div className="flex items-center gap-2">
                {scanModalSkill.scan_status === 'blocked' ? (
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                )}
                <h3 className="text-sm font-semibold text-[#1D2129]">静态安全扫描报告 · {scanModalSkill.name}</h3>
              </div>
              <button type="button" aria-label="关闭安全扫描报告" onClick={() => setScanModalSkill(null)} className="text-[#86909C]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5">
                <div>
                  <div className="font-semibold text-[#1D2129]">
                    {scanModalSkill.scan_report?.summary || '静态代码与提示词注入扫描已完成'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#86909C]">
                    风险等级：{scanModalSkill.scan_risk_level} · 扫描时间：{scanModalSkill.scan_report?.scanned_at || '刚刚'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadWithAuth(`/api/v1/skills/${scanModalSkill.id}/scan-report?format=md`, `skill-scan-${scanModalSkill.slug || scanModalSkill.id}.md`).catch((e) => notify('下载失败: ' + e.message))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#0B7A56]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载报告 (.md)
                  </button>
                  <button
                    onClick={async () => {
                      await apiJSON(`/api/v1/skills/${scanModalSkill.id}/scan`, { method: 'POST' })
                      await loadAll()
                      setScanModalSkill(null)
                      notify('已完成重新扫描')
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[#4E5969]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重新扫描
                  </button>
                </div>
              </div>

              {(scanModalSkill.scan_report?.findings || []).length === 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">
                  所有文件均未命中破坏性命令、反弹 Shell、凭据外发、硬编码密钥或提示词注入规则，安全可用！
                </div>
              ) : (
                <div className="space-y-2.5">
                  {scanModalSkill.scan_report!.findings.map((f: ScanFinding, i: number) => (
                    <div key={i} className="rounded-xl border border-rose-200 bg-rose-50/40 p-3.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-rose-700">
                          [{f.severity.toUpperCase()}] {f.title} ({f.rule_id})
                        </span>
                        <span className="font-mono text-[10px] text-[#4E5969]">
                          {f.file_path} : L{f.line}
                        </span>
                      </div>
                      <pre className="mt-1.5 overflow-x-auto rounded bg-white p-2 font-mono text-[11px] text-[#1D2129]">
                        {f.snippet}
                      </pre>
                      <div className="mt-1.5 text-[11px] text-[#4E5969]">修复建议：{f.remediation}</div>
                    </div>
                  ))}
                </div>
              )}

              {scanModalSkill.scan_status === 'blocked' && !scanModalSkill.scan_override_by && (
                <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <div className="font-semibold text-amber-900">
                    确认属于误报或业务必需？超管可「确认风险并仍要下发」（将强制记录安全审计日志）
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="skills-override-reason"
                      name="override_reason"
                      aria-label="特批放行原因"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="填写特批放行原因（将记入操作审计日志）..."
                      className="h-9 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-xs"
                    />
                    <button
                      onClick={() => overrideRisk(scanModalSkill)}
                      className="rounded-lg bg-amber-600 px-4 text-xs font-medium text-white hover:bg-amber-700"
                    >
                      确认风险并仍要下发
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== CREATE / ZIP IMPORT MODAL ==================== */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">上传 / 新建企业技能包</h3>
              <button type="button" aria-label="关闭新建技能弹窗" onClick={() => setShowCreate(false)} className="text-[#86909C]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5 text-xs">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'template', label: '中小企业场景模板（一键安装）' },
                  { id: 'zip', label: '上传 .zip 技能包（含 scripts/references）' },
                  { id: 'manual', label: '在线新建技能骨架' },
                ].map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setCreateMode(m.id as any)}
                    className={`rounded-lg border px-3.5 py-2 font-medium ${
                      createMode === m.id
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {createMode === 'template' ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {ENTERPRISE_SKILL_TEMPLATES.map((tpl) => {
                    const installed = skills.some((s) => s.slug === tpl.slug)
                    const busy = installingTplSlug === tpl.slug
                    return (
                      <div
                        key={tpl.slug}
                        className="flex flex-col justify-between rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 transition hover:border-[#0D9468]/50 hover:bg-white"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#1D2129]">{tpl.name}</span>
                            <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                              {tpl.badge}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[10px] text-[#86909C]">
                            {tpl.slug} · {tpl.files.length} 个技能文件
                          </div>
                          <p className="mt-2 text-[11px] leading-relaxed text-[#4E5969]">{tpl.description}</p>
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t border-[#F2F3F5] pt-2.5">
                          <span className="text-[10px] text-[#86909C]">
                            含 SKILL.md + references 规范
                          </span>
                          <button
                            type="button"
                            disabled={installed || busy}
                            onClick={() => installSkillTemplate(tpl)}
                            className={`rounded-lg px-3 py-1 text-[11px] font-medium transition ${
                              installed
                                ? 'border border-[#C5E6D8] bg-[#EEF7F3] text-[#0B7A56]'
                                : 'bg-[#0D9468] text-white hover:bg-[#0B7A56] disabled:opacity-50'
                            }`}
                          >
                            {installed ? '✓ 已安装' : busy ? '安装扫描中...' : '一键安装'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="skills-new-name" className="mb-1 block font-medium text-[#1D2129]">显示名称</label>
                      <input
                        id="skills-new-name"
                        name="skill_new_name"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="如：合同风控审查技能"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                      />
                    </div>
                    <div>
                      <label htmlFor="skills-new-slug" className="mb-1 block font-medium text-[#1D2129]">技能标识 (slug)</label>
                      <input
                        id="skills-new-slug"
                        name="skill_new_slug"
                        value={newSlug}
                        onChange={(e) => setNewSlug(e.target.value)}
                        placeholder="如：contract-audit（ZIP 可自动读取）"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="skills-new-cat" className="mb-1 block font-medium text-[#1D2129]">所属二级分类</label>
                      <select
                        id="skills-new-cat"
                        name="skill_new_category"
                        value={newCatId}
                        onChange={(e) => setNewCatId(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                      >
                        {l2Cats.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="skills-new-ver" className="mb-1 block font-medium text-[#1D2129]">版本号</label>
                      <input
                        id="skills-new-ver"
                        name="skill_new_version"
                        value={newVer}
                        onChange={(e) => setNewVer(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="skills-new-desc" className="mb-1 block font-medium text-[#1D2129]">描述（直接影响 Agent 触发判断）</label>
                    <input
                      id="skills-new-desc"
                      name="skill_new_desc"
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="一句话写清适用场景与输入输出约定"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                    />
                  </div>

                  {createMode === 'zip' ? (
                    <div className="rounded-xl border border-dashed border-[#0D9468]/50 bg-[#F6FBF9] p-5 text-center">
                      <input
                        id="skills-zip-upload"
                        name="skill_zip_upload"
                        aria-label="选择本地 ZIP 技能包上传"
                        ref={zipRef}
                        type="file"
                        accept=".zip"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) handleZipUpload(f)
                        }}
                      />
                      <p className="text-xs font-medium text-[#1D2129]">
                        规范目录结构：根目录含 <code className="text-[#0B7A56]">SKILL.md</code>，可选{' '}
                        <code>manifest.yaml</code> / <code>scripts/</code> / <code>references/</code> / <code>assets/</code>
                      </p>
                      <p className="mt-1 text-[11px] text-[#86909C]">上传后自动校验 Zip-Slip 并运行静态安全扫描</p>
                      <button
                        disabled={zipUploading}
                        onClick={() => zipRef.current?.click()}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {zipUploading ? '解压并扫描中...' : '选择本地 .zip 技能包上传'}
                      </button>
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="skills-new-md" className="mb-1 block font-medium text-[#1D2129]">SKILL.md 初始内容（创建后可在多文件 IDE 中继续添加 scripts/）</label>
                      <textarea
                        id="skills-new-md"
                        name="skill_new_md"
                        rows={6}
                        value={newMD}
                        onChange={(e) => setNewMD(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] p-3 font-mono text-xs"
                      />
                    </div>
                  )}
                </>
              )}

              <div className="space-y-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 font-medium text-[#1D2129]">
                    <input
                      id="skills-new-save-enable"
                      name="skill_new_save_enable"
                      type="checkbox"
                      checked={newSaveEnable}
                      onChange={(e) => setNewSaveEnable(e.target.checked)}
                      className="accent-[#0D9468]"
                    />
                    扫描通过后自动启用并下发
                  </label>
                  {createMode === 'manual' && (
                    <label className="inline-flex items-center gap-1.5 font-medium text-rose-700">
                      <input
                        id="skills-new-require-approval"
                        name="skill_new_require_approval"
                        type="checkbox"
                        checked={newRequireApproval}
                        onChange={(e) => setNewRequireApproval(e.target.checked)}
                        className="accent-rose-600"
                      />
                      执行前需人工确认 (HITL)
                    </label>
                  )}
                </div>
                {createMode === 'manual' && newRequireApproval && (
                  <input
                    id="skills-new-approval-prompt"
                    name="skill_new_approval_prompt"
                    aria-label="人工确认提示词"
                    value={newApprovalPrompt}
                    onChange={(e) => setNewApprovalPrompt(e.target.value)}
                    placeholder="可选：暂停等待确认时展示给员工/主管的说明（如：即将执行财务核验，请确认范围后放行）"
                    className="h-8 w-full rounded-lg border border-rose-200 bg-white px-2.5 text-[11.5px] text-[#1D2129] placeholder:text-[#A1A1AA] focus:border-rose-400 focus:outline-none"
                  />
                )}
              </div>
            </div>
            {createMode === 'manual' && (
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button onClick={() => setShowCreate(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]">
                  取消
                </button>
                <button onClick={createManualSkill} className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]">
                  创建并触发安全扫描
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Batch Scope Modal */}
      {showBatchScope && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white p-5 text-xs shadow-2xl">
            <h3 className="text-sm font-semibold text-[#1D2129]">批量修改 {selectedIds.length} 个技能的可见范围</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {departments.map((d) => {
                const c = batchDepts.includes(d.id)
                return (
                  <label key={d.id} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${c ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]' : 'border-[#E5E7EB]'}`}>
                    <input
                      id={`skills-batch-dept-${d.id}`}
                      name={`batch_dept_${d.id}`}
                      type="checkbox"
                      checked={c}
                      onChange={() => setBatchDepts(c ? batchDepts.filter((x) => x !== d.id) : [...batchDepts, d.id])}
                      className="accent-[#0D9468]"
                    />
                    {d.name}
                  </label>
                )
              })}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowBatchScope(false)} className="rounded-lg border border-[#E5E7EB] px-3 py-1.5">
                取消
              </button>
              <button onClick={() => runBatch('scope')} className="rounded-lg bg-[#0D9468] px-4 py-1.5 font-medium text-white">
                确认批量更新
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create L2 Category Modal */}
      {showNewCat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-5 text-xs shadow-2xl">
            <h3 className="text-sm font-semibold text-[#1D2129]">新增二级技能分类</h3>
            <input id="skills-cat-name" name="cat_name" aria-label="二级技能分类名称" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="分类名称（如：财务审计）" className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3" />
            <input id="skills-cat-desc" name="cat_desc" aria-label="二级技能分类描述" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} placeholder="分类描述" className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3" />
            <select id="skills-cat-pos" name="cat_pos" aria-label="二级技能分类排序位置" value={catPos} onChange={(e) => setCatPos(e.target.value as any)} className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5">
              <option value="bottom">追加到末尾</option>
              <option value="top">置顶到首位</option>
            </select>
            <div>
              <div className="mb-1 font-medium text-[#1D2129]">分类可见部门</div>
              <div className="flex flex-wrap gap-1.5">
                {departments.map((d) => {
                  const c = catDepts.includes(d.id)
                  return (
                    <label key={d.id} className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-1 ${c ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]' : 'border-[#E5E7EB]'}`}>
                      <input id={`skills-cat-dept-${d.id}`} name={`cat_dept_${d.id}`} type="checkbox" checked={c} onChange={() => setCatDepts(c ? catDepts.filter((x) => x !== d.id) : [...catDepts, d.id])} className="accent-[#0D9468]" />
                      {d.name}
                    </label>
                  )
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setShowNewCat(false)} className="rounded-lg border border-[#E5E7EB] px-3 py-1.5">取消</button>
              <button onClick={createCategory} className="rounded-lg bg-[#0D9468] px-4 py-1.5 font-medium text-white">创建分类</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
