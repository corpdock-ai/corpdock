import { useEffect, useRef, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import { useConfirmAction } from '../lib/confirmDialog'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Tabs,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import {
  Brain,
  Check,
  ChevronDown,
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
} from 'lucide-react'
import { CustomCommandItem, KBItem, UserMemoryItem, apiJSON, downloadWithAuth } from '../lib/api'
import { buildMemoriesMarkdown, parseCommandPackJSON } from '../lib/commandPack'
import { FilterToolbar, PageHeader, Pagination, SurfaceCard, usePagination } from './ui'

interface Props {
  kbs: KBItem[]
  initialTab?: 'commands' | 'memories'
  hideTabs?: boolean
  currentUserRole?: string
}

const MEM_CATEGORIES: Record<string, { label: string; tagColor: string }> = {
  profile: { label: '个人画像', tagColor: 'blue' },
  preference: { label: '协作偏好', tagColor: 'geekblue' },
  fact: { label: '工作事实', tagColor: 'green' },
  todo: { label: '长期目标/待办', tagColor: 'gold' },
  interest: { label: '关注主题', tagColor: 'purple' },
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
  const confirmAction = useConfirmAction()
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
    try {
      if (editCmdId) {
        await apiJSON(`/api/v1/commands/${editCmdId}`, { method: 'PUT', body: JSON.stringify(payload) })
        notify('自定义指令已更新')
      } else {
        await apiJSON('/api/v1/commands', { method: 'POST', body: JSON.stringify(payload) })
        notify('自定义 / 指令已创建，对话工作台输入 / 即可唤起')
      }
      setCmdModal(false)
      loadAll()
    } catch (err: any) {
      notify(`保存指令失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function deleteCmd(cmd: CustomCommandItem) {
    if (!(await confirmAction({ title: `确认删除指令 /${cmd.name}？` }))) return
    try {
      await apiJSON(`/api/v1/commands/${cmd.id}`, { method: 'DELETE' })
      notify('指令已删除')
      loadAll()
    } catch (e: any) {
      notify(`删除指令失败：${e?.message || '请检查权限'}`)
    }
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
    if (!mContent.trim()) {
      notify('请先填写长期记忆内容')
      return
    }
    try {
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
    } catch (err: any) {
      notify(`保存长期记忆失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function updateMemStatus(m: UserMemoryItem, status: string) {
    try {
      await apiJSON(`/api/v1/memories/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      })
      notify(status === 'active' ? '已启用该记忆条目' : '已停用该记忆条目')
      loadAll()
    } catch (e: any) {
      notify(`更新记忆状态失败：${e?.message || '请稍后重试'}`)
    }
  }

  async function deleteMem(m: UserMemoryItem) {
    try {
      await apiJSON(`/api/v1/memories/${m.id}`, { method: 'DELETE' })
      notify('记忆条目已移除')
      loadAll()
    } catch (e: any) {
      notify(`删除记忆失败：${e?.message || '请稍后重试'}`)
    }
  }

  async function handleImportMemories() {
    if (!importRaw.trim()) {
      notify('请先粘贴要导入的长期记忆文本或 JSON')
      return
    }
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
    try {
      const res = await apiJSON<{ imported: number }>('/api/v1/memories/import', {
        method: 'POST',
        body: JSON.stringify({ items }),
      })
      setImportModal(false)
      setImportRaw('')
      notify(`成功批量导入 ${res.imported} 条长期记忆`)
      loadAll()
    } catch (err: any) {
      notify(`批量导入长期记忆失败：${err?.message || '请稍后重试'}`)
    }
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

  function handleExportCommandsJSON() {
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

  const commandMoreMenu: MenuProps['items'] = [
    ...(canManageCommands
      ? [
          {
            key: 'import',
            label: importingCmds ? '导入中...' : '导入 JSON',
            icon: <Upload className="h-3.5 w-3.5" />,
            disabled: importingCmds,
            onClick: () => cmdImportRef.current?.click(),
          },
        ]
      : []),
    {
      key: 'export',
      label: '导出 JSON',
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: commands.length === 0,
      onClick: handleExportCommandsJSON,
    },
  ]

  const memoryMoreMenu: MenuProps['items'] = [
    {
      key: 'import-ai',
      label: '从其他 AI 导入',
      icon: <Upload className="h-3.5 w-3.5" />,
      onClick: () => setImportModal(true),
    },
    { type: 'divider' },
    {
      key: 'export-md',
      label: '导出 Markdown',
      icon: <FileText className="h-3.5 w-3.5" />,
      disabled: memories.length === 0,
      onClick: handleExportMemoriesMarkdown,
    },
    {
      key: 'export-json',
      label: '导出 JSON',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: () =>
        downloadWithAuth('/api/v1/memories/export', 'corpdock-memories.json').catch((e) =>
          notify('导出失败: ' + e.message),
        ),
    },
  ]

  const headerActions =
    tab === 'commands' ? (
      <>
        {canManageCommands && (
          <Button
            type={showPresets ? 'default' : 'default'}
            icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />}
            onClick={() => setShowPresets((v) => !v)}
            className={showPresets ? 'border-[#0D9468] text-[#0D9468]' : ''}
          >
            场景模板库 ({SMB_COMMAND_PRESETS.length})
          </Button>
        )}
        <Dropdown menu={{ items: commandMoreMenu }} trigger={['click']}>
          <Button>
            <span className="inline-flex items-center gap-1">
              导入 / 导出
              <ChevronDown className="h-3.5 w-3.5 text-[#8F959E]" />
            </span>
          </Button>
        </Dropdown>
        {canManageCommands && (
          <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreateCmd}>
            新建 / 指令
          </Button>
        )}
      </>
    ) : (
      <>
        <Dropdown menu={{ items: memoryMoreMenu }} trigger={['click']}>
          <Button>
            <span className="inline-flex items-center gap-1">
              导入 / 导出
              <ChevronDown className="h-3.5 w-3.5 text-[#8F959E]" />
            </span>
          </Button>
        </Dropdown>
        <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreateMem}>
          新增记忆
        </Button>
      </>
    )

  return (
    <div className="dock-page">
      <input
        ref={cmdImportRef}
        type="file"
        accept="application/json,.json"
        aria-label="导入团队指令 JSON 文件"
        onChange={handleImportCommandPackFile}
        className="hidden"
      />

      <PageHeader
        className="mb-0"
        title={
          hideTabs && tab === 'commands'
            ? '常用指令'
            : hideTabs && tab === 'memories'
              ? '我的长期记忆'
              : '自定义指令与长期记忆'
        }
        subtitle="沉淀团队高频 / 常用指令模板，管理助手记住的个人偏好，随时可查可删。"
        extra={headerActions}
      />

      {toast && (
        <Alert
          type={toast.includes('失败') ? 'error' : 'success'}
          showIcon
          closable
          onClose={() => setToast('')}
          title={toast}
        />
      )}

      {!hideTabs && (
        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as 'commands' | 'memories')}
          items={[
            {
              key: 'commands',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Slash className="h-3.5 w-3.5" />
                  企业 / 自定义指令 ({commands.length})
                </span>
              ),
            },
            {
              key: 'memories',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="h-3.5 w-3.5" />
                  跨会话长期记忆 ({memories.length})
                </span>
              ),
            },
          ]}
        />
      )}

      {/* TAB 1: CUSTOM SLASH COMMANDS */}
      {tab === 'commands' && (
        <div className="space-y-4">
          {showPresets && (
            <SurfaceCard
              title="中小企业高频办公 / 指令模板库（一键装入）"
              extra={
                <Button size="small" type="text" onClick={() => setShowPresets(false)}>
                  收起
                </Button>
              }
            >
              <p className="mb-3 mt-0 text-xs text-[#646A73]">
                装入后全员即可在聊天框输入 / 或点击「模板 → 团队指令」直接调用
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {SMB_COMMAND_PRESETS.map((pr) => {
                  const exists = commands.some((c) => c.name.toLowerCase() === pr.name.toLowerCase())
                  return (
                    <div
                      key={pr.name}
                      className="flex flex-col justify-between gap-2 rounded-md bg-[#F8F9FB] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Tag variant="filled" color="success" className="m-0 font-mono text-[11px] font-semibold">
                          /{pr.name}
                        </Tag>
                        {exists ? (
                          <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1 text-[11px]">
                            <Check className="h-3 w-3" />
                            已装入
                          </Tag>
                        ) : (
                          <Button
                            size="small"
                            type="primary"
                            loading={installingPreset === pr.name}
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
                          >
                            一键装入
                          </Button>
                        )}
                      </div>
                      <p className="m-0 text-xs leading-relaxed text-[#4E5969]">{pr.description}</p>
                    </div>
                  )
                })}
              </div>
            </SurfaceCard>
          )}

          {commands.length === 0 ? (
            <Card variant="outlined" className="border-[#EAECEF]">
              <Empty description="暂无自定义指令，点击右上角「新建 / 指令」或从场景模板库一键装入。" />
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {cmdsPager.items.map((cmd) => (
                <Card
                  key={cmd.id}
                  variant="outlined"
                  className="h-full border-[#EAECEF]"
                  styles={{
                    body: {
                      padding: 16,
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                    },
                  }}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Tag variant="filled" color="success" className="m-0 font-mono text-xs font-semibold">
                          /{cmd.name}
                        </Tag>
                        <Tag
                          variant="filled"
                          color={cmd.enabled ? 'success' : 'default'}
                          className="m-0 text-[11px]"
                        >
                          {cmd.enabled ? '已启用' : '已停用'}
                        </Tag>
                      </div>
                      {canManageCommands && (
                        <Space size={4}>
                          <Tooltip title="编辑指令">
                            <Button
                              size="small"
                              type="text"
                              aria-label={`编辑指令 /${cmd.name}`}
                              icon={<Pencil className="h-3.5 w-3.5" />}
                              onClick={() => openEditCmd(cmd)}
                            />
                          </Tooltip>
                          <Tooltip title="删除指令">
                            <Button
                              size="small"
                              type="text"
                              danger
                              aria-label={`删除指令 /${cmd.name}`}
                              icon={<Trash2 className="h-3.5 w-3.5" />}
                              onClick={() => deleteCmd(cmd)}
                            />
                          </Tooltip>
                        </Space>
                      )}
                    </div>
                    <p className="m-0 text-xs text-[#646A73]">{cmd.description || '企业级标准斜杠指令'}</p>
                    <div className="rounded-md bg-[#F8F9FB] p-3 font-mono text-[11.5px] leading-relaxed text-[#1F2329] whitespace-pre-wrap">
                      {cmd.prompt_template}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#F0F2F5] pt-2.5 text-[11px] text-[#8F959E]">
                    <span>绑定知识库：</span>
                    {(cmd.kb_ids || []).length > 0 ? (
                      cmd.kb_ids.map((id) => (
                        <Tag key={id} variant="filled" className="m-0 text-[11px]">
                          {kbs.find((k) => k.id === id)?.name || id}
                        </Tag>
                      ))
                    ) : (
                      <span>随当前会话</span>
                    )}
                    {cmd.include_files && (
                      <Tag variant="filled" color="blue" className="m-0 ml-auto text-[11px]">
                        支持附加文件
                      </Tag>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {cmdsPager.total > cmdsPager.pageSize && (
            <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
              <Pagination
                total={cmdsPager.total}
                page={cmdsPager.page}
                pageSize={cmdsPager.pageSize}
                onPageChange={cmdsPager.setPage}
                onPageSizeChange={cmdsPager.setPageSize}
                pageSizeOptions={[8, 16, 32]}
              />
            </Card>
          )}
        </div>
      )}

      {/* TAB 2: LONG-TERM MEMORIES */}
      {tab === 'memories' && (
        <div className="space-y-4">
          <FilterToolbar
            className="mb-0"
            left={
              <Segmented
                size="small"
                value={memCatFilter}
                onChange={(val) => setMemCatFilter(String(val))}
                options={[
                  { value: '', label: `全部 (${memories.length})` },
                  ...Object.entries(MEM_CATEGORIES).map(([k, meta]) => ({
                    value: k,
                    label: `${meta.label} (${memories.filter((m) => m.category === k).length})`,
                  })),
                ]}
              />
            }
            right={
              <Input
                id="memories-keyword-search"
                name="memories_keyword_search"
                aria-label="搜索长期记忆"
                allowClear
                value={memSearch}
                onChange={(e) => setMemSearch(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索记忆内容..."
                className="w-56"
              />
            }
          />

          <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
            {filteredMems.length === 0 ? (
              <div className="py-10 px-4">
                <Empty description="暂无记忆条目；对话中告诉智能体「记住我偏好……」，或点击右上角「新增记忆 / 从其他 AI 导入」。" />
              </div>
            ) : (
              <div className="divide-y divide-[#F0F2F5]">
                {memsPager.items.map((m) => {
                  const cat = MEM_CATEGORIES[m.category] || {
                    label: m.category,
                    tagColor: 'default',
                  }
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-[#F8F9FB]"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag variant="filled" color={cat.tagColor} className="m-0 text-[11px]">
                            {cat.label}
                          </Tag>
                          <Tag
                            variant="filled"
                            color={
                              m.status === 'active'
                                ? 'success'
                                : m.status === 'pending'
                                  ? 'gold'
                                  : 'default'
                            }
                            className="m-0 text-[11px]"
                          >
                            {m.status === 'active' ? '生效中 · 自动注入' : m.status === 'pending' ? '待确认' : '已忽略'}
                          </Tag>
                          <span className="text-[11px] text-[#8F959E]">
                            来源：{m.source === 'auto' ? 'AI 对话自动提炼' : m.source === 'imported' ? '外部 AI 导入' : '手动录入'}
                          </span>
                        </div>
                        <p className="m-0 text-[13px] text-[#1F2329]">{m.content}</p>
                      </div>
                      <Space size={6}>
                        {m.status !== 'active' && (
                          <Button
                            size="small"
                            type="primary"
                            icon={<Check className="h-3 w-3" />}
                            onClick={() => updateMemStatus(m, 'active')}
                          >
                            采纳
                          </Button>
                        )}
                        <Tooltip title="编辑记忆条目">
                          <Button
                            size="small"
                            type="text"
                            aria-label="编辑记忆条目"
                            icon={<Pencil className="h-3.5 w-3.5" />}
                            onClick={() => openEditMem(m)}
                          />
                        </Tooltip>
                        <Tooltip title="删除记忆条目">
                          <Button
                            size="small"
                            type="text"
                            danger
                            aria-label="删除记忆条目"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            onClick={() => deleteMem(m)}
                          />
                        </Tooltip>
                      </Space>
                    </div>
                  )
                })}
              </div>
            )}
            {memsPager.total > memsPager.pageSize && (
              <div className="border-t border-[#F0F2F5]">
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
          </Card>
        </div>
      )}

      {/* COMMAND MODAL */}
      <Modal
        open={cmdModal}
        onCancel={() => setCmdModal(false)}
        title={editCmdId ? '编辑 / 指令' : '新建 / 自定义指令'}
        okText="保存指令"
        cancelText="取消"
        onOk={saveCmd}
        width={600}
        destroyOnHidden
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cmd-modal-name" className="mb-1 block font-medium text-[#4E5969]">
                命令触发词（不含斜杠）*
              </label>
              <Input
                id="cmd-modal-name"
                name="cmd_name"
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="周报 / 审查合同 / 写邮件"
                className="font-mono"
              />
            </div>
            <div>
              <label htmlFor="cmd-modal-desc" className="mb-1 block font-medium text-[#4E5969]">
                简短说明
              </label>
              <Input
                id="cmd-modal-desc"
                name="cmd_description"
                value={cDesc}
                onChange={(e) => setCDesc(e.target.value)}
                placeholder="一键生成标准结构化周报"
              />
            </div>
          </div>
          <div>
            <label htmlFor="cmd-modal-template" className="mb-1 block font-medium text-[#4E5969]">
              指令提示词模板 *
            </label>
            <Input.TextArea
              id="cmd-modal-template"
              name="cmd_template"
              value={cTemplate}
              onChange={(e) => setCTemplate(e.target.value)}
              rows={5}
              placeholder="请按【本周核心交付】【关键数据】【下周计划】【风险阻塞】四段输出..."
              className="font-mono"
            />
          </div>
          <div>
            <div className="mb-1 block font-medium text-[#4E5969]">默认关联知识库（触发指令时自动带入）</div>
            <Select
              mode="multiple"
              value={cKbIds}
              onChange={setCKbIds}
              placeholder="选择默认关联的知识库（可选）"
              className="w-full"
              options={kbs.map((k) => ({ value: k.id, label: k.name }))}
            />
          </div>
          <div className="flex items-center gap-6 pt-1">
            <Checkbox
              id="cmd-modal-include-files"
              checked={cIncludeFiles}
              onChange={(e) => setCIncludeFiles(e.target.checked)}
            >
              <span className="text-xs text-[#4E5969]">允许携带沙箱文件</span>
            </Checkbox>
            <Checkbox
              id="cmd-modal-enabled"
              checked={cEnabled}
              onChange={(e) => setCEnabled(e.target.checked)}
            >
              <span className="text-xs text-[#4E5969]">立即启用</span>
            </Checkbox>
          </div>
        </div>
      </Modal>

      {/* MEMORY MODAL */}
      <Modal
        open={memModal}
        onCancel={() => setMemModal(false)}
        title={editMemId ? '编辑长期记忆' : '新增员工长期记忆'}
        okText="保存记忆"
        cancelText="取消"
        onOk={saveMem}
        width={540}
        destroyOnHidden
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="mem-modal-category" className="mb-1 block font-medium text-[#4E5969]">
                记忆维度
              </label>
              <Select
                id="mem-modal-category"
                value={mCategory}
                onChange={setMCategory}
                className="w-full"
                options={Object.entries(MEM_CATEGORIES).map(([k, v]) => ({
                  value: k,
                  label: `${v.label} (${k})`,
                }))}
              />
            </div>
            <div>
              <label htmlFor="mem-modal-status" className="mb-1 block font-medium text-[#4E5969]">
                生效状态
              </label>
              <Select
                id="mem-modal-status"
                value={mStatus}
                onChange={setMStatus}
                className="w-full"
                options={[
                  { value: 'active', label: '生效中（自动注入 Prompt）' },
                  { value: 'pending', label: '待确认' },
                  { value: 'rejected', label: '已忽略' },
                ]}
              />
            </div>
          </div>
          <div>
            <label htmlFor="mem-modal-content" className="mb-1 block font-medium text-[#4E5969]">
              记忆内容 *
            </label>
            <Input.TextArea
              id="mem-modal-content"
              name="memory_content"
              value={mContent}
              onChange={(e) => setMContent(e.target.value)}
              rows={4}
              placeholder="例如：输出周报与财务分析时默认使用人民币万元单位，优先用 Markdown 表格对比同比环比。"
            />
          </div>
        </div>
      </Modal>

      {/* IMPORT FROM OTHER AI MODAL */}
      <Modal
        open={importModal}
        onCancel={() => setImportModal(false)}
        title="从 ChatGPT / Claude / DeepSeek 一键迁移记忆"
        okText="解析并导入记忆库"
        cancelText="取消"
        onOk={handleImportMemories}
        width={600}
        destroyOnHidden
      >
        <div className="space-y-4 pt-2 text-xs">
          <div className="rounded-md bg-[#F8F9FB] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#0D9468]">第 1 步：复制下方提示词发给你原来的 AI</span>
              <Button
                size="small"
                icon={<Copy className="h-3 w-3" />}
                onClick={async () => {
                  const ok = await copyTextReliable(IMPORT_PROMPT_TEMPLATE)
                  notify(ok ? '提取提示词已复制' : '复制失败，请手动选中复制')
                }}
              >
                复制提示词
              </Button>
            </div>
            <pre className="mt-2 mb-0 whitespace-pre-wrap font-mono text-[11px] text-[#4E5969]">
              {IMPORT_PROMPT_TEMPLATE}
            </pre>
          </div>
          <div>
            <label htmlFor="mem-import-raw" className="mb-1 block font-medium text-[#4E5969]">
              第 2 步：粘贴 AI 返回的 JSON 数组（或逐行纯文本）
            </label>
            <Input.TextArea
              id="mem-import-raw"
              name="import_memories_raw"
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              rows={6}
              placeholder='[{"category": "preference", "content": "偏好简洁中文要点，代码附注释"}]'
              className="font-mono"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
