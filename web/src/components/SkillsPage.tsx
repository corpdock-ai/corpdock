import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Dropdown,
  Empty,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip as AntTooltip,
  type MenuProps,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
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
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts'
import { DepartmentItem, SkillItem, UserItem, apiHeaders, apiJSON, downloadWithAuth } from '../lib/api'
import { ENTERPRISE_SKILL_TEMPLATES, EnterpriseSkillTemplate } from '../lib/skillTemplates'
import { buildSkillsHandbookMarkdown } from '../lib/skillsHandbook'
import PolicyManagerPanel from './PolicyManagerPanel'
import { FilterToolbar, PageHeader, Pagination, SearchableSelect, SurfaceCard, Switch, usePagination } from './ui'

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
    if (!ideSkill || !newFilePath.trim()) {
      notify('请先填写新建文件路径（如 scripts/helper.py）')
      return
    }
    const p = newFilePath.trim()
    const starter = p.endsWith('.py')
      ? '#!/usr/bin/env python3\nimport sys\nprint("CorpDock skill script ready")\n'
      : p.endsWith('.md')
        ? `# ${p}\n\n在此编写参考文档或规范。`
        : ''
    try {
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
    } catch (err: any) {
      notify(`新增文件失败：${err?.message || '请检查路径或权限'}`)
    }
  }

  async function deleteIDEFile(p: string) {
    if (!ideSkill) return
    try {
      await apiJSON(`/api/v1/skills/${ideSkill.id}/files?path=${encodeURIComponent(p)}`, { method: 'DELETE' })
      notify(`已删除文件 ${p}`)
      await openSkillIDE(ideSkill)
    } catch (err: any) {
      notify(`删除文件失败：${err?.message || '请稍后重试'}`)
    }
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
    try {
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
    } catch (err: any) {
      notify(`更新技能配置失败：${err?.message || '请稍后重试'}`)
    }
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
    if (!newName.trim()) {
      notify('请先填写技能名称')
      return
    }
    try {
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
    } catch (err: any) {
      notify(`创建技能失败：${err?.message || '请稍后重试'}`)
    }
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
    try {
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
    } catch (e: any) {
      notify(`批量操作失败：${e?.message || '请检查管理员权限'}`)
    }
  }

  async function overrideRisk(sk: SkillItem) {
    try {
      await apiJSON(`/api/v1/skills/${sk.id}/override-risk`, {
        method: 'POST',
        body: JSON.stringify({ reason: overrideReason.trim() || '超管复核确认业务必需，特批放行' }),
      })
      setScanModalSkill(null)
      setOverrideReason('')
      notify('已确认风险特批放行并写入企业安全审计日志')
      await loadAll()
      onReloadGlobal()
    } catch (e: any) {
      notify(`特批放行失败：${e?.message || '仅企业超管可执行'}`)
    }
  }

  async function toggleFeatured(sk: SkillItem) {
    try {
      await apiJSON(`/api/v1/skills/${sk.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_featured: !sk.is_featured }),
      })
      notify(sk.is_featured ? `已取消推荐「${sk.name}」` : `已设为精选推荐「${sk.name}」`)
      await loadAll()
    } catch (err: any) {
      notify(`更新推荐状态失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function saveSecPatch(patch: Record<string, any>) {
    try {
      const updated = await apiJSON<any>('/api/v1/security/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      })
      setSecCfg(updated)
      notify('策略已保存并即时生效')
    } catch (err: any) {
      notify(`保存策略失败：${err?.message || '请检查权限'}`)
    }
  }

  async function createCategory() {
    if (!catName.trim()) {
      notify('请先填写技能分类名称')
      return
    }
    try {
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
    } catch (err: any) {
      notify(`创建分类失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function updateCategory(id: string, patch: any) {
    try {
      await apiJSON(`/api/v1/skill-categories/${id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      })
      notify('技能分类已更新')
      loadAll()
    } catch (err: any) {
      notify(`更新分类失败：${err?.message || '请稍后重试'}`)
    }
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

  function exportHandbook() {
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
      if (
        !sk.name.toLowerCase().includes(kw) &&
        !sk.slug.toLowerCase().includes(kw) &&
        !(sk.description || '').toLowerCase().includes(kw)
      ) {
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
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EDF7F3] text-[#0D9468]">
          <FileSpreadsheet className="h-4 w-4" />
        </div>
      )
    }
    if (hay.includes('制度') || hay.includes('合规') || hay.includes('知识') || hay.includes('policy')) {
      return (
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sky-50 text-sky-600">
          <BookOpen className="h-4 w-4" />
        </div>
      )
    }
    if (hay.includes('开发') || hay.includes('代码') || hay.includes('sql') || hay.includes('dev')) {
      return (
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-50 text-violet-600">
          <Code2 className="h-4 w-4" />
        </div>
      )
    }
    return (
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
        <Layers className="h-4 w-4" />
      </div>
    )
  }

  const moreMenuItems: MenuProps['items'] = [
    ...(canManageSkills
      ? [
          {
            key: 'rescan',
            label: rescanningAll ? '全量复扫中...' : '全量安全复扫',
            icon: <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />,
            disabled: rescanningAll || skills.length === 0,
            onClick: handleRescanAllSkills,
          },
        ]
      : []),
    {
      key: 'handbook',
      label: '导出技能手册 (.md)',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: exportHandbook,
    },
  ]

  const tabItems = [
    { key: 'list', label: `技能列表 (${skills.length})`, adminOnly: false },
    { key: 'categories', label: `分类管理 (${l2Cats.length})`, adminOnly: true },
    { key: 'policies', label: '权限与策略', adminOnly: true },
    { key: 'stats', label: '调用统计', adminOnly: true },
  ]
    .filter((t) => !t.adminOnly || canManageSkills)
    .map(({ key, label }) => ({ key, label }))

  const skillColumns: ColumnsType<SkillItem> = [
    {
      title: '技能名称 / 包结构',
      key: 'name',
      ellipsis: true,
      render: (_, sk) => (
        <div className="flex min-w-0 items-start gap-2.5">
          {renderSkillGlyph(sk.category || '', sk.slug || '')}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openSkillIDE(sk)}
                title={sk.name}
                className="min-w-0 truncate bg-transparent p-0 text-left text-[13px] font-semibold text-[#1F2329] hover:text-[#0D9468]"
              >
                {sk.name}
              </button>
              {sk.is_featured && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />}
              {sk.require_approval && (
                <AntTooltip title={sk.approval_prompt || '执行该技能前会暂停并等待用户人工确认'}>
                  <Tag variant="filled" color="geekblue" className="m-0 inline-flex shrink-0 items-center gap-0.5 text-[10.5px]">
                    <Hand className="h-2.5 w-2.5" />
                    需确认
                  </Tag>
                </AntTooltip>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-[#8F959E]">
              <span className="truncate">{sk.slug}</span>
              <span className="shrink-0">·</span>
              <span className="shrink-0 text-[#0D9468]">{sk.file_count ?? 1} 文件</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '分类 / 来源',
      key: 'category',
      width: 108,
      render: (_, sk) => (
        <div className="space-y-1">
          <div className="truncate text-xs font-medium text-[#1F2329]">{sk.category}</div>
          <Tag
            variant="filled"
            color={sk.source === 'builtin' ? 'success' : undefined}
            className="m-0 text-[10.5px]"
          >
            {sk.source === 'builtin' ? '官方内置' : '企业自建'}
          </Tag>
        </div>
      ),
    },
    {
      title: '版本',
      dataIndex: 'version',
      key: 'version',
      width: 66,
      render: (ver: string) => <span className="font-mono text-xs text-[#646A73]">{ver}</span>,
    },
    {
      title: '可见范围',
      key: 'depts',
      width: 124,
      render: (_, sk) => (
        <Tag variant="filled" color="success" className="m-0 inline-flex max-w-full items-center gap-1 text-[11px]">
          <Lock className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">
            {(sk.allowed_dept_ids || ['dept-root']).map(deptLabel).join(', ')}
          </span>
        </Tag>
      ),
    },
    {
      title: '安全扫描',
      key: 'scan',
      width: 98,
      render: (_, sk) => {
        const isBlocked = sk.scan_status === 'blocked' && !sk.scan_override_by
        if (sk.scan_status === 'builtin_exempt') {
          return <span className="text-xs text-[#8F959E]">内置免扫</span>
        }
        if (isBlocked) {
          return (
            <Tag
              variant="filled"
              color="error"
              className="m-0 inline-flex cursor-pointer items-center gap-1 text-[11px]"
              onClick={() => setScanModalSkill(sk)}
            >
              <ShieldAlert className="h-3 w-3" />
              风险阻断
            </Tag>
          )
        }
        if (sk.scan_override_by) {
          return (
            <Tag
              variant="filled"
              color="gold"
              className="m-0 inline-flex cursor-pointer items-center gap-1 text-[11px]"
              onClick={() => setScanModalSkill(sk)}
            >
              <AlertTriangle className="h-3 w-3" />
              已特批放行
            </Tag>
          )
        }
        return (
          <Tag
            variant="filled"
            color="success"
            className="m-0 inline-flex cursor-pointer items-center gap-1 text-[11px]"
            onClick={() => setScanModalSkill(sk)}
          >
            <ShieldCheck className="h-3 w-3" />
            已通过
          </Tag>
        )
      },
    },
    {
      title: '绑定 / 调用',
      key: 'usage',
      width: 108,
      render: (_, sk) => (
        <span className="whitespace-nowrap font-mono text-xs text-[#646A73]">
          {sk.bound_agent_count ?? 0} 助手 · {sk.invoke_count ?? 0} 次
        </span>
      ),
    },
    {
      title: '启用',
      key: 'enabled',
      width: 62,
      render: (_, sk) => {
        const isBlocked = sk.scan_status === 'blocked' && !sk.scan_override_by
        return (
          <Switch
            id={`skill-toggle-${sk.id}`}
            size="sm"
            disabled={isBlocked}
            checked={sk.enabled}
            ariaLabel={isBlocked ? `技能 ${sk.name} 命中高危扫描不可启用` : `启用或停用技能 ${sk.name}`}
            onChange={() => toggleSkillEnabled(sk)}
          />
        )
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 186,
      align: 'right',
      render: (_, sk) => (
        <Space size={4}>
          {canManageSkills && (
            <AntTooltip title={sk.is_featured ? '取消应用广场精选推荐' : '设为应用广场精选技能'}>
              <Button
                size="small"
                type="text"
                aria-label={sk.is_featured ? `取消精选 ${sk.name}` : `设为精选 ${sk.name}`}
                icon={
                  <Star
                    className={`h-3.5 w-3.5 ${sk.is_featured ? 'fill-amber-400 text-amber-400' : 'text-[#A1A7B3]'}`}
                  />
                }
                onClick={() => toggleFeatured(sk)}
              />
            </AntTooltip>
          )}
          <Button
            size="small"
            type="link"
            icon={<FolderOpen className="h-3.5 w-3.5" />}
            onClick={() => openSkillIDE(sk)}
            className="px-1"
          >
            文件与配置
          </Button>
          <AntTooltip title="导出 .zip 技能包">
            <Button
              size="small"
              type="text"
              aria-label={`导出 ${sk.name} 技能包`}
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() =>
                downloadWithAuth(`/api/v1/skills/${sk.id}/export-zip`, `${sk.slug || sk.id}.zip`).catch((e) =>
                  notify('导出失败: ' + e.message),
                )
              }
            />
          </AntTooltip>
          {sk.source !== 'builtin' && (
            <AntTooltip title="删除">
              <Button
                size="small"
                type="text"
                danger
                aria-label={`删除 ${sk.name}`}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => deleteSkill(sk)}
              />
            </AntTooltip>
          )}
        </Space>
      ),
    },
  ]

  const statsColumns: ColumnsType<any> = [
    { title: '技能名称', dataIndex: 'skill_name', key: 'skill_name', render: (v) => <span className="font-medium text-[#1F2329]">{v}</span> },
    { title: '来源', dataIndex: 'source', key: 'source', render: (v) => (v === 'builtin' ? '官方内置' : '企业自建') },
    { title: '分类', dataIndex: 'category', key: 'category' },
    { title: '调用次数', dataIndex: 'invoke_count', key: 'invoke_count', render: (v) => <span className="font-mono font-semibold text-[#0D9468]">{v}</span> },
    { title: '去重调用人数', dataIndex: 'unique_users', key: 'unique_users', render: (v) => <span className="font-mono">{v}</span> },
    { title: '绑定 Agent 数', dataIndex: 'bound_agents', key: 'bound_agents', render: (v) => <span className="font-mono">{v}</span> },
  ]

  return (
    <div className="dock-page">
      <PageHeader
        className="mb-0"
        title="企业业务技能"
        subtitle="上传或管理团队常用业务技能包，支持自动安全检查、按部门下发权限与一键调用。"
        extra={
          <>
            {canManageSkills ? (
              <>
                <Dropdown menu={{ items: moreMenuItems }} trigger={['click']}>
                  <Button>
                    <span className="inline-flex items-center gap-1">
                      更多操作
                      <ChevronDown className="h-3.5 w-3.5 text-[#8F959E]" />
                    </span>
                  </Button>
                </Dropdown>
                <Button
                  icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />}
                  onClick={() => {
                    setCreateMode('template')
                    setShowCreate(true)
                  }}
                >
                  企业场景模板库
                </Button>
                <Button
                  type="primary"
                  icon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setCreateMode('zip')
                    setShowCreate(true)
                  }}
                >
                  上传 / 新建技能包
                </Button>
              </>
            ) : (
              <Button icon={<Download className="h-3.5 w-3.5" />} onClick={exportHandbook}>
                导出技能手册
              </Button>
            )}
          </>
        }
      />

      {toast && (
        <Alert
          type={toast.includes('失败') || toast.includes('阻断') ? 'warning' : 'success'}
          showIcon
          closable
          onClose={() => setToast('')}
          title={toast}
        />
      )}

      {/* Enterprise Skill Governance Tabs */}
      <Tabs activeKey={tab} onChange={(k) => setTab(k as SkillsTab)} items={tabItems} />

      {/* ==================== TAB 1: SKILL LIST ==================== */}
      {tab === 'list' && (
        <div className="space-y-4">
          <FilterToolbar
            className="mb-0"
            left={
              <>
                <Segmented
                  size="small"
                  value={sourceFilter}
                  onChange={(val) => {
                    setSourceFilter(val as typeof sourceFilter)
                    setSelectedIds([])
                  }}
                  options={[
                    { value: 'all', label: `全部 (${skills.length})` },
                    { value: 'custom', label: `企业自建 (${skills.filter((s) => s.source !== 'builtin').length})` },
                    { value: 'builtin', label: `官方内置 (${skills.filter((s) => s.source === 'builtin').length})` },
                  ]}
                />
                <Button
                  size="small"
                  type={approvalOnly ? 'primary' : 'default'}
                  ghost={approvalOnly}
                  onClick={() => {
                    setApprovalOnly((v) => !v)
                    setSelectedIds([])
                  }}
                >
                  需人工确认 ({skills.filter((s) => s.require_approval).length})
                </Button>
              </>
            }
            right={
              <>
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
                <Input
                  id="skill-search-input"
                  name="skill_search"
                  aria-label="按技能名称或 slug 搜索"
                  allowClear
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value)
                    setSelectedIds([])
                  }}
                  prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                  placeholder="按技能名称或标识搜索..."
                  className="w-56"
                />
              </>
            }
          />

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C5E6D8] bg-[#EDF7F3] px-4 py-2 text-xs">
              <span className="font-semibold text-[#0B7A56]">已选 {selectedIds.length} 项技能</span>
              <Space size={8}>
                <Button size="small" onClick={() => runBatch('enable')}>
                  批量启用
                </Button>
                <Button size="small" onClick={() => runBatch('disable')}>
                  批量停用
                </Button>
                <Button size="small" type="primary" ghost onClick={() => setShowBatchScope(true)}>
                  批量改可见范围
                </Button>
              </Space>
            </div>
          )}

          <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
            <Table
              rowKey="id"
              size="middle"
              tableLayout="fixed"
              columns={skillColumns}
              dataSource={skillsPager.items}
              pagination={false}
              rowSelection={{
                columnWidth: 44,
                selectedRowKeys: selectedIds,
                onChange: (keys) => setSelectedIds(keys as string[]),
              }}
              locale={{ emptyText: <Empty description="暂无匹配的企业业务技能" /> }}
            />
            <div className="border-t border-[#F0F2F5]">
              <Pagination
                total={skillsPager.total}
                page={skillsPager.page}
                pageSize={skillsPager.pageSize}
                onPageChange={skillsPager.setPage}
                onPageSizeChange={skillsPager.setPageSize}
              />
            </div>
          </Card>
        </div>
      )}

      {/* ==================== TAB 2: FEATURED SKILLS ==================== */}
      {tab === 'featured' && (
        <div className="space-y-4">
          <SurfaceCard
            title="员工端「精选技能区」实时预览"
            extra={
              <Space size={12}>
                <span className="inline-flex items-center gap-2 text-xs font-medium text-[#1F2329]">
                  <Switch
                    id="skills-featured-enabled"
                    size="sm"
                    checked={secCfg.featured_skills_enabled !== false}
                    onChange={(next) => saveSecPatch({ featured_skills_enabled: next })}
                    ariaLabel="精选技能显示在客户端"
                  />
                  <span>显示在客户端</span>
                </span>
                <Tag variant="filled" color="success" className="m-0">
                  当前精选 {featuredSkills.length} / {secCfg.featured_skills_limit || 20}
                </Tag>
              </Space>
            }
          >
            <p className="mb-3 mt-0 text-xs text-[#646A73]">
              配置员工工作台技能市场顶部置顶推荐的精选技能（上限 20 个）
            </p>
            {featuredSkills.length === 0 ? (
              <Empty description="暂未设置精选技能，可从下方候选列表中加入" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {featuredSkills.map((sk) => (
                  <div key={sk.id} className="rounded-md bg-[#EDF7F3]/75 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold text-[#1F2329]">{sk.name}</span>
                      <Button size="small" type="link" danger className="px-0" onClick={() => toggleFeatured(sk)}>
                        移出
                      </Button>
                    </div>
                    <p className="mt-1 mb-0 line-clamp-2 text-xs text-[#646A73]">{sk.description}</p>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard title="候选技能列表（仅已启用且扫描通过的技能可加入精选）">
            <div className="grid gap-2.5 md:grid-cols-3">
              {skills
                .filter((s) => s.enabled)
                .map((sk) => (
                  <div
                    key={sk.id}
                    className="flex items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#1F2329]">{sk.name}</div>
                      <div className="text-[11px] text-[#8F959E]">{sk.category}</div>
                    </div>
                    <Button
                      size="small"
                      type={sk.is_featured ? 'default' : 'primary'}
                      ghost={!sk.is_featured}
                      icon={sk.is_featured ? <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> : <Plus className="h-3 w-3" />}
                      onClick={() => toggleFeatured(sk)}
                    >
                      {sk.is_featured ? '已精选' : '加入精选'}
                    </Button>
                  </div>
                ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* ==================== TAB 3: 2-LEVEL CATEGORIES ==================== */}
      {tab === 'categories' && (
        <div className="space-y-4">
          <SurfaceCard title="一级分类名称管理（固定 4 栏 · 支持显示开关）">
            <div className="grid gap-3 md:grid-cols-4">
              {l1Cats.map((c) => (
                <div key={c.id} className="space-y-1.5 rounded-md bg-[#F8F9FB] p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1F2329]">{c.name}</span>
                    <Checkbox
                      id={`skills-cat-vis-${c.id}`}
                      checked={c.visible}
                      onChange={(e) => updateCategory(c.id, { visible: e.target.checked })}
                    >
                      <span className="text-xs text-[#4E5969]">显示</span>
                    </Checkbox>
                  </div>
                  <div className="font-mono text-[11px] text-[#8F959E]">{c.name_en}</div>
                  <div className="text-xs text-[#646A73]">{c.description}</div>
                </div>
              ))}
            </div>
          </SurfaceCard>

          <SurfaceCard
            title="二级业务分类（支持部门可见范围控制与排序）"
            extra={
              <Button size="small" type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowNewCat(true)}>
                新增二级分类
              </Button>
            }
            bodyPadding={0}
          >
            <div className="divide-y divide-[#F0F2F5] text-xs">
              {l2Cats.map((c, idx) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-[#1F2329]">
                      <span>{c.name}</span>
                      <Tag variant="filled" className="m-0 font-mono text-[11px] font-normal">
                        {c.skill_count} 个技能
                      </Tag>
                      <Tag variant="filled" color="success" className="m-0 text-[11px] font-normal">
                        可见：{(c.allowed_dept_ids || ['dept-root']).map(deptLabel).join(', ')}
                      </Tag>
                    </div>
                    <div className="mt-0.5 text-xs text-[#8F959E]">{c.description}</div>
                  </div>
                  <Space size={6}>
                    <AntTooltip title="上移">
                      <Button
                        size="small"
                        disabled={idx === 0}
                        icon={<ArrowUp className="h-3.5 w-3.5" />}
                        onClick={() => updateCategory(c.id, { sort_order: Math.max(1, c.sort_order - 15) })}
                      />
                    </AntTooltip>
                    <AntTooltip title="下移">
                      <Button
                        size="small"
                        disabled={idx === l2Cats.length - 1}
                        icon={<ArrowDown className="h-3.5 w-3.5" />}
                        onClick={() => updateCategory(c.id, { sort_order: c.sort_order + 15 })}
                      />
                    </AntTooltip>
                    <AntTooltip title={c.skill_count > 0 ? '该分类下仍有关联技能不可删除' : '删除分类'}>
                      <Button
                        size="small"
                        danger
                        disabled={c.skill_count > 0 || c.parent_source === 'builtin'}
                        onClick={() => deleteCategory(c)}
                      >
                        删除
                      </Button>
                    </AntTooltip>
                  </Space>
                </div>
              ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* ==================== TAB 3: SKILL POLICIES & MEMBER UPLOAD GOVERNANCE ==================== */}
      {tab === 'policies' && (
        <div className="space-y-4">
          <PolicyManagerPanel
            resourceType="skill"
            resourceLabel="技能"
            resources={skills.map((s) => ({ id: s.id, name: `${s.name} (${s.slug})` }))}
            departments={departments}
            users={users}
          />
          <div className="grid gap-4 md:grid-cols-2">
            <SurfaceCard title="成员自定义技能上传策略">
              <p className="mb-3 mt-0 text-xs leading-relaxed text-[#646A73]">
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
                  const active = cur === opt.id
                  return (
                    <Button
                      key={opt.id}
                      type={active ? 'primary' : 'default'}
                      ghost={active}
                      className="h-auto py-2 text-left"
                      onClick={() =>
                        saveSecPatch({
                          member_custom_skill_policy: { ...(secCfg.member_custom_skill_policy || {}), mode: opt.id },
                        })
                      }
                    >
                      {opt.label}
                    </Button>
                  )
                })}
              </div>
            </SurfaceCard>

            <SurfaceCard title="新增官方内置技能默认状态">
              <p className="mb-3 mt-0 text-xs leading-relaxed text-[#646A73]">
                适用于「先审后用」的企业：设为默认禁用后，平台后续新增的内置技能需管理员审核并手动启用后才下发给员工。
              </p>
              <Space size={8}>
                {[
                  { val: true, label: '默认启用' },
                  { val: false, label: '默认禁用（先审后用）' },
                ].map((o) => {
                  const active = (secCfg.new_builtin_skill_default_enabled ?? true) === o.val
                  return (
                    <Button
                      key={String(o.val)}
                      type={active ? 'primary' : 'default'}
                      ghost={active}
                      onClick={() => saveSecPatch({ new_builtin_skill_default_enabled: o.val })}
                    >
                      {o.label}
                    </Button>
                  )
                })}
              </Space>
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* ==================== TAB 6: USAGE ANALYTICS ==================== */}
      {tab === 'stats' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              value={statsDays}
              onChange={(val) => setStatsDays(val as 7 | 30)}
              options={[
                { value: 7, label: '近 7 天' },
                { value: 30, label: '近 30 天' },
              ]}
            />
            <Button
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() =>
                downloadWithAuth(
                  `/api/v1/skills/stats?days=${statsDays}&export=csv`,
                  `corpdock-skills-stats-${statsDays}d.csv`,
                ).catch((e) => notify('导出失败: ' + e.message))
              }
            >
              导出 CSV 报表
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic
                title={`累计真实技能调用次数（近 ${statsDays} 天）`}
                value={stats?.total_invokes ?? 0}
                styles={{ content: { color: '#0D9468' } }}
              />
            </Card>
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic
                title="技能与 Agent 挂载绑定总数"
                value={stats?.total_bindings ?? 0}
                styles={{ content: { color: '#059669' } }}
              />
            </Card>
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic title="企业已收录技能包" value={skills.length} />
            </Card>
          </div>

          {(stats?.trend || []).length > 0 && (
            <SurfaceCard
              title={
                <span className="inline-flex items-center gap-1.5">
                  <BarChart3 className="h-4 w-4 text-[#0D9468]" />
                  每日调用趋势
                </span>
              }
            >
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={stats.trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F0F2F5" />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <RechartsTooltip />
                    <Area type="monotone" dataKey="invokes" stroke="#0D9468" fill="#EDF7F3" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </SurfaceCard>
          )}

          <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
            <Table
              rowKey="skill_id"
              size="middle"
              columns={statsColumns}
              dataSource={stats?.items || []}
              pagination={false}
            />
            <div className="border-t border-[#F0F2F5]">
              <Pagination
                total={skillsPager.total}
                page={skillsPager.page}
                pageSize={skillsPager.pageSize}
                onPageChange={skillsPager.setPage}
                onPageSizeChange={skillsPager.setPageSize}
              />
            </div>
          </Card>
        </div>
      )}

      {/* ==================== MULTI-FILE SKILL BUNDLE IDE MODAL ==================== */}
      <Modal
        open={!!ideSkill}
        onCancel={() => setIdeSkill(null)}
        footer={null}
        width={1120}
        destroyOnHidden
        title={
          ideSkill ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
              <div className="flex items-center gap-2.5">
                <FolderOpen className="h-4 w-4 text-[#0D9468]" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#1F2329]">
                    <span>{ideSkill.name}</span>
                    <Tag variant="filled" className="m-0 font-mono text-[11px] font-normal">
                      /workspace/skills/{ideSkill.slug}/
                    </Tag>
                    <Tag variant="filled" color="success" className="m-0 font-mono text-[11px] font-normal">
                      {ideSkill.version}
                    </Tag>
                  </div>
                  <div className="text-[11px] font-normal text-[#8F959E]">
                    Agent 运行时自动将下方完整目录树挂载到隔离 Docker 沙箱，支持执行 scripts/ 脚本与阅读 references/ 规范
                  </div>
                </div>
              </div>
              <Space size={8}>
                {onTrySkill && (
                  <Button
                    type="primary"
                    size="small"
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                    onClick={() => {
                      const target = ideSkill
                      setIdeSkill(null)
                      onTrySkill(target)
                    }}
                  >
                    在对话中试用
                  </Button>
                )}
                <Button
                  size="small"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() =>
                    downloadWithAuth(`/api/v1/skills/${ideSkill.id}/export-zip`, `${ideSkill.slug || ideSkill.id}.zip`).catch(
                      (e) => notify('导出失败: ' + e.message),
                    )
                  }
                >
                  导出 .zip
                </Button>
              </Space>
            </div>
          ) : null
        }
        styles={{
          body: { padding: 0, height: '74vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
        }}
      >
        {ideSkill && (
          <div className="grid min-h-0 flex-1 grid-cols-12 border-t border-[#EAECEF]">
            {/* Left File Tree + Scope + Env Vars */}
            <div className="col-span-4 flex flex-col justify-between overflow-y-auto border-r border-[#EAECEF] bg-[#F8F9FB] p-4 text-xs">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#1F2329]">技能包文件树 ({ideFiles.length})</span>
                  <Button
                    size="small"
                    type="link"
                    icon={<Plus className="h-3 w-3" />}
                    onClick={() => setShowNewFileInput((v) => !v)}
                    className="px-0"
                  >
                    新建文件
                  </Button>
                </div>

                {showNewFileInput && (
                  <div className="flex gap-1.5">
                    <Input
                      id="skills-ide-new-file"
                      name="ide_new_file_path"
                      aria-label="新建技能文件路径"
                      size="small"
                      value={newFilePath}
                      onChange={(e) => setNewFilePath(e.target.value)}
                      placeholder="如 scripts/run.py"
                      className="flex-1 font-mono"
                    />
                    <Button size="small" type="primary" onClick={createIDEFile}>
                      创建
                    </Button>
                  </div>
                )}

                <div className="space-y-1">
                  {ideFiles.map((f) => (
                    <div
                      key={f.path}
                      className={`flex items-center justify-between rounded-md px-2.5 py-1.5 transition ${
                        activeFilePath === f.path
                          ? 'bg-[#EDF7F3] font-medium text-[#0D9468]'
                          : 'text-[#4E5969] hover:bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectIDEFile(f)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 bg-transparent p-0 text-left font-mono text-xs"
                      >
                        <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{f.path}</span>
                      </button>
                      {f.path !== 'SKILL.md' && (
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<Trash2 className="h-3 w-3" />}
                          onClick={() => deleteIDEFile(f.path)}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Visibility Scope & Space Env Vars */}
              <div className="mt-5 space-y-3 border-t border-[#EAECEF] pt-4">
                <div>
                  <div className="mb-1.5 font-semibold text-[#1F2329]">部门可见范围</div>
                  <Select
                    mode="multiple"
                    size="small"
                    value={ideDepts}
                    onChange={setIdeDepts}
                    className="w-full"
                    options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  />
                </div>

                <div>
                  <div className="mb-1 font-semibold text-[#1F2329]">空间级技能密钥/变量（AES-256 加密）</div>
                  {(ideSkill.env_vars || []).length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      {ideSkill.env_vars.map((ev: any) => (
                        <Tag key={ev.key} variant="filled" color="success" className="m-0 font-mono text-[10.5px]">
                          {ev.key}=***
                        </Tag>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      id="skills-ide-env-key"
                      name="ide_env_key"
                      aria-label="技能环境变量名"
                      size="small"
                      value={envKey}
                      onChange={(e) => setEnvKey(e.target.value)}
                      placeholder="变量名如 REPORT_BRAND"
                      className="font-mono"
                    />
                    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                      <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                      <Input.Password
                        id="skills-ide-env-val"
                        name="ide_env_val"
                        aria-label="技能环境变量密文值"
                        size="small"
                        autoComplete="new-password"
                        value={envVal}
                        onChange={(e) => setEnvVal(e.target.value)}
                        placeholder="密文值"
                        className="font-mono"
                      />
                    </form>
                  </div>
                </div>

                {/* Human-in-the-Loop Skill Confirmation Gate */}
                <div className="rounded-md bg-white p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1 font-semibold text-[#1F2329]">
                        <Hand className="h-3.5 w-3.5 text-indigo-600" />
                        <span>执行前需人工确认 (HITL)</span>
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-[#646A73]">
                        开启后，助手加载并执行此技能时会在对话中暂停等待用户确认。
                      </div>
                    </div>
                    <Checkbox
                      id="skills-ide-require-approval"
                      checked={ideRequireApproval}
                      onChange={(e) => setIdeRequireApproval(e.target.checked)}
                    />
                  </div>
                  {ideRequireApproval && (
                    <div className="mt-2">
                      <label htmlFor="skills-ide-approval-prompt" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        自定义确认卡片提示语（可选）
                      </label>
                      <Input
                        id="skills-ide-approval-prompt"
                        name="ide_approval_prompt"
                        size="small"
                        value={ideApprovalPrompt}
                        onChange={(e) => setIdeApprovalPrompt(e.target.value)}
                        placeholder="如：该技能涉及对外报价或批量脚本，请核对参数后放行"
                      />
                    </div>
                  )}
                </div>

                <Button block onClick={saveIDEScopeAndEnv}>
                  保存范围、确认门禁与环境变量
                </Button>
              </div>
            </div>

            {/* Right Code Editor */}
            <div className="col-span-8 flex flex-col">
              <div className="flex items-center justify-between border-b border-[#EAECEF] bg-white px-4 py-2.5 text-xs">
                <span className="font-mono font-semibold text-[#1F2329]">{activeFilePath}</span>
                <Button type="primary" size="small" icon={<Save className="h-3.5 w-3.5" />} onClick={saveIDEFile}>
                  保存文件并触发安全扫描
                </Button>
              </div>
              <textarea
                id="skills-ide-editor"
                name="ide_file_content"
                aria-label="技能文件代码编辑器"
                value={editorText}
                onChange={(e) => setEditorText(e.target.value)}
                spellCheck={false}
                className="flex-1 resize-none border-0 bg-[#F8F9FB] p-4 font-mono text-xs leading-relaxed text-[#1F2329] focus:outline-none"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ==================== SECURITY SCAN REPORT & RISK OVERRIDE MODAL ==================== */}
      <Modal
        open={!!scanModalSkill}
        onCancel={() => setScanModalSkill(null)}
        footer={null}
        width={760}
        destroyOnHidden
        title={
          scanModalSkill ? (
            <span className="inline-flex items-center gap-2">
              {scanModalSkill.scan_status === 'blocked' ? (
                <ShieldAlert className="h-4 w-4 text-rose-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
              )}
              <span>静态安全扫描报告 · {scanModalSkill.name}</span>
            </span>
          ) : null
        }
      >
        {scanModalSkill && (
          <div className="space-y-4 pt-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#F8F9FB] p-3.5">
              <div>
                <div className="font-semibold text-[#1F2329]">
                  {scanModalSkill.scan_report?.summary || '静态代码与提示词注入扫描已完成'}
                </div>
                <div className="mt-0.5 text-[11px] text-[#8F959E]">
                  风险等级：{scanModalSkill.scan_risk_level} · 扫描时间：{scanModalSkill.scan_report?.scanned_at || '刚刚'}
                </div>
              </div>
              <Space size={8}>
                <Button
                  size="small"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() =>
                    downloadWithAuth(
                      `/api/v1/skills/${scanModalSkill.id}/scan-report?format=md`,
                      `skill-scan-${scanModalSkill.slug || scanModalSkill.id}.md`,
                    ).catch((e) => notify('下载失败: ' + e.message))
                  }
                >
                  下载报告 (.md)
                </Button>
                <Button
                  size="small"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={async () => {
                    try {
                      await apiJSON(`/api/v1/skills/${scanModalSkill.id}/scan`, { method: 'POST' })
                      await loadAll()
                      setScanModalSkill(null)
                      notify('已完成重新扫描')
                    } catch (err: any) {
                      notify(`重新扫描失败：${err?.message || '请稍后重试'}`)
                    }
                  }}
                >
                  重新扫描
                </Button>
              </Space>
            </div>

            {(scanModalSkill.scan_report?.findings || []).length === 0 ? (
              <Alert
                type="success"
                showIcon
                title="所有文件均未命中破坏性命令、反弹 Shell、凭据外发、硬编码密钥或提示词注入规则，安全可用。"
              />
            ) : (
              <div className="space-y-2.5">
                {scanModalSkill.scan_report!.findings.map((f: ScanFinding, i: number) => (
                  <div key={i} className="rounded-md border border-rose-200 bg-rose-50/40 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-rose-700">
                        [{f.severity.toUpperCase()}] {f.title} ({f.rule_id})
                      </span>
                      <span className="font-mono text-[11px] text-[#646A73]">
                        {f.file_path} : L{f.line}
                      </span>
                    </div>
                    <pre className="mt-1.5 mb-0 overflow-x-auto rounded bg-white p-2 font-mono text-[11px] text-[#1F2329]">
                      {f.snippet}
                    </pre>
                    <div className="mt-1.5 text-[11px] text-[#4E5969]">修复建议：{f.remediation}</div>
                  </div>
                ))}
              </div>
            )}

            {scanModalSkill.scan_status === 'blocked' && !scanModalSkill.scan_override_by && (
              <>
                <Divider className="my-2" />
                <div className="space-y-2.5 rounded-md bg-amber-50 p-3.5">
                  <div className="font-semibold text-amber-900">
                    确认属于误报或业务必需？超管可「确认风险并仍要下发」（将强制记录安全审计日志）
                  </div>
                  <div className="flex gap-2">
                    <Input
                      id="skills-override-reason"
                      name="override_reason"
                      aria-label="特批放行原因"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="填写特批放行原因（将记入操作审计日志）..."
                      className="flex-1"
                    />
                    <Button type="primary" danger onClick={() => overrideRisk(scanModalSkill)}>
                      确认风险并仍要下发
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* ==================== CREATE / ZIP IMPORT MODAL ==================== */}
      <Modal
        open={showCreate}
        onCancel={() => setShowCreate(false)}
        title="上传 / 新建企业技能包"
        width={700}
        destroyOnHidden
        footer={
          createMode === 'manual' ? (
            <Space>
              <Button onClick={() => setShowCreate(false)}>取消</Button>
              <Button type="primary" onClick={createManualSkill}>
                创建并触发安全扫描
              </Button>
            </Space>
          ) : null
        }
      >
        <div className="space-y-4 pt-2 text-xs">
          <Segmented
            block
            value={createMode}
            onChange={(val) => setCreateMode(val as typeof createMode)}
            options={[
              { value: 'template', label: '中小企业场景模板（一键安装）' },
              { value: 'zip', label: '上传 .zip 技能包' },
              { value: 'manual', label: '在线新建技能骨架' },
            ]}
          />

          {createMode === 'template' ? (
            <div className="grid gap-3 md:grid-cols-2">
              {ENTERPRISE_SKILL_TEMPLATES.map((tpl) => {
                const installed = skills.some((s) => s.slug === tpl.slug)
                const busy = installingTplSlug === tpl.slug
                return (
                  <div
                    key={tpl.slug}
                    className="flex flex-col justify-between rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-3.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1F2329]">{tpl.name}</span>
                        <Tag variant="filled" color="success" className="m-0 text-[10.5px]">
                          {tpl.badge}
                        </Tag>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#8F959E]">
                        {tpl.slug} · {tpl.files.length} 个技能文件
                      </div>
                      <p className="mt-2 mb-0 text-xs leading-relaxed text-[#646A73]">{tpl.description}</p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[#EAECEF] pt-2.5">
                      <span className="text-[11px] text-[#8F959E]">含 SKILL.md + references 规范</span>
                      <Button
                        size="small"
                        type={installed ? 'default' : 'primary'}
                        disabled={installed}
                        loading={busy}
                        icon={installed ? <Check className="h-3 w-3 text-[#0D9468]" /> : undefined}
                        onClick={() => installSkillTemplate(tpl)}
                      >
                        {installed ? '已安装' : busy ? '安装扫描中' : '一键安装'}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="skills-new-name" className="mb-1 block font-medium text-[#4E5969]">
                    显示名称
                  </label>
                  <Input
                    id="skills-new-name"
                    name="skill_new_name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="如：合同风控审查技能"
                  />
                </div>
                <div>
                  <label htmlFor="skills-new-slug" className="mb-1 block font-medium text-[#4E5969]">
                    技能标识 (slug)
                  </label>
                  <Input
                    id="skills-new-slug"
                    name="skill_new_slug"
                    value={newSlug}
                    onChange={(e) => setNewSlug(e.target.value)}
                    placeholder="如：contract-audit（ZIP 可自动读取）"
                    className="font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="skills-new-cat" className="mb-1 block font-medium text-[#4E5969]">
                    所属二级分类
                  </label>
                  <Select
                    id="skills-new-cat"
                    value={newCatId}
                    onChange={setNewCatId}
                    className="w-full"
                    options={l2Cats.map((c) => ({ value: c.id, label: c.name }))}
                  />
                </div>
                <div>
                  <label htmlFor="skills-new-ver" className="mb-1 block font-medium text-[#4E5969]">
                    版本号
                  </label>
                  <Input
                    id="skills-new-ver"
                    name="skill_new_version"
                    value={newVer}
                    onChange={(e) => setNewVer(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="skills-new-desc" className="mb-1 block font-medium text-[#4E5969]">
                  描述（直接影响 Agent 触发判断）
                </label>
                <Input
                  id="skills-new-desc"
                  name="skill_new_desc"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="一句话写清适用场景与输入输出约定"
                />
              </div>

              {createMode === 'zip' ? (
                <div className="rounded-md border border-dashed border-[#0D9468]/50 bg-[#EDF7F3]/50 p-5 text-center">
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
                  <p className="m-0 text-xs font-medium text-[#1F2329]">
                    规范目录结构：根目录含 <code className="text-[#0D9468]">SKILL.md</code>，可选{' '}
                    <code>manifest.yaml</code> / <code>scripts/</code> / <code>references/</code> / <code>assets/</code>
                  </p>
                  <p className="mt-1 mb-3 text-[11px] text-[#646A73]">上传后自动校验 Zip-Slip 并运行静态安全扫描</p>
                  <Button
                    type="primary"
                    loading={zipUploading}
                    icon={<Upload className="h-3.5 w-3.5" />}
                    onClick={() => zipRef.current?.click()}
                  >
                    {zipUploading ? '解压并扫描中...' : '选择本地 .zip 技能包上传'}
                  </Button>
                </div>
              ) : (
                <div>
                  <label htmlFor="skills-new-md" className="mb-1 block font-medium text-[#4E5969]">
                    SKILL.md 初始内容（创建后可在多文件 IDE 中继续添加 scripts/）
                  </label>
                  <Input.TextArea
                    id="skills-new-md"
                    name="skill_new_md"
                    rows={6}
                    value={newMD}
                    onChange={(e) => setNewMD(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              )}
            </>
          )}

          <div className="space-y-2 rounded-md bg-[#F8F9FB] p-3">
            <div className="flex flex-wrap items-center gap-5">
              <Checkbox
                id="skills-new-save-enable"
                checked={newSaveEnable}
                onChange={(e) => setNewSaveEnable(e.target.checked)}
              >
                <span className="text-xs font-medium text-[#1F2329]">扫描通过后自动启用并下发</span>
              </Checkbox>
              {createMode === 'manual' && (
                <Checkbox
                  id="skills-new-require-approval"
                  checked={newRequireApproval}
                  onChange={(e) => setNewRequireApproval(e.target.checked)}
                >
                  <span className="text-xs font-medium text-rose-700">执行前需人工确认 (HITL)</span>
                </Checkbox>
              )}
            </div>
            {createMode === 'manual' && newRequireApproval && (
              <Input
                id="skills-new-approval-prompt"
                name="skill_new_approval_prompt"
                aria-label="人工确认提示词"
                size="small"
                value={newApprovalPrompt}
                onChange={(e) => setNewApprovalPrompt(e.target.value)}
                placeholder="可选：暂停等待确认时展示给员工/主管的说明（如：即将执行财务核验，请确认范围后放行）"
              />
            )}
          </div>
        </div>
      </Modal>

      {/* Batch Scope Modal */}
      <Modal
        open={showBatchScope}
        onCancel={() => setShowBatchScope(false)}
        title={`批量修改 ${selectedIds.length} 个技能的可见范围`}
        okText="确认批量更新"
        cancelText="取消"
        onOk={() => runBatch('scope')}
        width={480}
        destroyOnHidden
      >
        <div className="pt-2">
          <div className="mb-1.5 text-xs font-medium text-[#4E5969]">选择可见部门</div>
          <Select
            mode="multiple"
            value={batchDepts}
            onChange={setBatchDepts}
            className="w-full"
            options={departments.map((d) => ({ value: d.id, label: d.name }))}
          />
        </div>
      </Modal>

      {/* Create L2 Category Modal */}
      <Modal
        open={showNewCat}
        onCancel={() => setShowNewCat(false)}
        title="新增二级技能分类"
        okText="创建分类"
        cancelText="取消"
        onOk={createCategory}
        width={480}
        destroyOnHidden
      >
        <div className="space-y-3 pt-2 text-xs">
          <div>
            <label htmlFor="skills-cat-name" className="mb-1 block font-medium text-[#4E5969]">
              分类名称 *
            </label>
            <Input
              id="skills-cat-name"
              name="cat_name"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="如：财务审计"
            />
          </div>
          <div>
            <label htmlFor="skills-cat-desc" className="mb-1 block font-medium text-[#4E5969]">
              分类描述
            </label>
            <Input
              id="skills-cat-desc"
              name="cat_desc"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="简短描述该分类下的技能用途"
            />
          </div>
          <div>
            <label htmlFor="skills-cat-pos" className="mb-1 block font-medium text-[#4E5969]">
              排序位置
            </label>
            <Select
              id="skills-cat-pos"
              value={catPos}
              onChange={(v) => setCatPos(v as 'bottom' | 'top')}
              className="w-full"
              options={[
                { value: 'bottom', label: '追加到末尾' },
                { value: 'top', label: '置顶到首位' },
              ]}
            />
          </div>
          <div>
            <div className="mb-1 font-medium text-[#4E5969]">分类可见部门</div>
            <Select
              mode="multiple"
              value={catDepts}
              onChange={setCatDepts}
              className="w-full"
              options={departments.map((d) => ({ value: d.id, label: d.name }))}
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
