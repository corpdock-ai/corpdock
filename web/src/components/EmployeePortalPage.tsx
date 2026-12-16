import { useEffect, useState } from 'react'
import { Alert, Button, Card, Empty, Input, Progress, Tag, Tooltip } from 'antd'
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Briefcase,
  CheckCircle2,
  Code2,
  Database,
  Package,
  Search,
  ShieldCheck,
  Slash,
  Sparkles,
  Star,
  Terminal,
  Users,
} from 'lucide-react'
import {
  AgentItem,
  CustomCommandItem,
  DepartmentItem,
  KBItem,
  SkillItem,
  apiJSON,
} from '../lib/api'
import { DEFAULT_CREDITS_PER_USD, formatCredits, usdToCredits } from '../lib/credits'
import { PageHeader, Pagination, SearchableSelect } from './ui'
import { paginateItems } from '../lib/pagination'

interface StarterPack {
  id: string
  name: string
  department: string
  tagline: string
  color: string
  agent_slug: string
  agent_name: string
  agent_desc: string
  command_name: string
  command_desc: string
  sandbox_enabled: boolean
  installed: boolean
}

interface Props {
  agents: AgentItem[]
  skills: SkillItem[]
  kbs: KBItem[]
  departments: DepartmentItem[]
  currentUserRole?: string
  onOpenExecutive?: () => void
  onOpenQuotaSettings?: () => void
  onReloadGlobal?: () => void
  onLaunchChat: (opts: {
    agentId?: string
    prompt?: string
    skillSlug?: string
    kbIds?: string[]
  }) => void
}

function getPackVisual(dept: string) {
  const s = (dept || '').toLowerCase()
  if (s.includes('人') || s.includes('hr') || s.includes('行政')) {
    return { bg: 'bg-[#F5F3FF]', text: 'text-[#7C3AED]', icon: Users }
  }
  if (s.includes('财') || s.includes('法') || s.includes('fin') || s.includes('合规')) {
    return { bg: 'bg-[#ECFDF5]', text: 'text-[#059669]', icon: ShieldCheck }
  }
  if (s.includes('销') || s.includes('增') || s.includes('sale') || s.includes('市')) {
    return { bg: 'bg-[#EFF6FF]', text: 'text-[#2563EB]', icon: Briefcase }
  }
  return { bg: 'bg-[#F4F5F7]', text: 'text-[#4E5969]', icon: Code2 }
}

export default function EmployeePortalPage({
  agents,
  skills,
  kbs,
  departments,
  currentUserRole,
  onOpenQuotaSettings,
  onReloadGlobal,
  onLaunchChat,
}: Props) {
  const [myUsage, setMyUsage] = useState<{
    display_name: string
    department_name: string
    monthly_budget_usd: number
    used_budget_usd: number
    remaining_usd: number
    usage_pct: number
    sessions_30d: number
    queries_30d: number
    tokens_30d: number
    pending_quota_requests: number
  } | null>(null)
  const [deptFilter, setDeptFilter] = useState('dept-root')
  const [keyword, setKeyword] = useState('')
  const [commands, setCommands] = useState<CustomCommandItem[]>([])
  const [featuredSkills, setFeaturedSkills] = useState<any[]>([])
  const [teamPresets, setTeamPresets] = useState<
    Array<{
      id: string
      title: string
      category: string
      prompt: string
      scope: string
      department_id?: string
      creator_name?: string
      usage_count: number
    }>
  >([])
  const [starterPacks, setStarterPacks] = useState<StarterPack[]>([])
  const [installingId, setInstallingId] = useState('')
  const [packToast, setPackToast] = useState('')
  const [favAgentIds, setFavAgentIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('corpdock_portal_fav_agents')
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [onlyFavAgents, setOnlyFavAgents] = useState(false)
  const [agentsPage, setAgentsPage] = useState(1)
  const [presetsPage, setPresetsPage] = useState(1)

  function toggleFavAgent(id: string) {
    setFavAgentIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      try {
        localStorage.setItem('corpdock_portal_fav_agents', JSON.stringify(next))
      } catch {}
      return next
    })
  }

  const isAdmin =
    !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'

  function loadPacks() {
    apiJSON<{ items: StarterPack[] }>('/api/v1/portal/starter-packs')
      .then((res) => setStarterPacks(res.items || []))
      .catch(() => {})
  }

  useEffect(() => {
    loadPacks()
    apiJSON<{ items: any[] }>('/api/v1/prompt-presets')
      .then((res) => setTeamPresets(res.items || []))
      .catch(() => {})
    apiJSON<any>('/api/v1/me/usage-summary')
      .then((res) => {
        if (res && typeof res.monthly_budget_usd === 'number') setMyUsage(res)
      })
      .catch(() => {})
  }, [agents.length])

  async function installPack(pack: StarterPack) {
    setInstallingId(pack.id)
    try {
      await apiJSON<{ ok: boolean; agent_id?: string }>(
        `/api/v1/portal/starter-packs/${encodeURIComponent(pack.id)}/install`,
        { method: 'POST' },
      )
      setPackToast(`已启用「${pack.name}」，包含专属助手与 /${pack.command_name} 快捷指令`)
      setTimeout(() => setPackToast(''), 4000)
      loadPacks()
      onReloadGlobal?.()
      apiJSON<{ commands: CustomCommandItem[]; featured_skills: any[] }>(
        `/api/v1/portal/overview?dept_id=${encodeURIComponent(deptFilter)}`,
      )
        .then((ov) => {
          setCommands(ov.commands || [])
          setFeaturedSkills(ov.featured_skills || [])
        })
        .catch(() => {})
    } catch (e: any) {
      setPackToast('启用失败：' + (e?.message || '请确认拥有管理员或部门主管权限'))
      setTimeout(() => setPackToast(''), 4000)
    } finally {
      setInstallingId('')
    }
  }

  useEffect(() => {
    apiJSON<{ commands: CustomCommandItem[]; featured_skills: any[] }>(
      `/api/v1/portal/overview?dept_id=${encodeURIComponent(deptFilter)}`,
    )
      .then((res) => {
        setCommands(res.commands || [])
        setFeaturedSkills(res.featured_skills || [])
      })
      .catch(() => {})
  }, [deptFilter])

  const visibleAgents = agents
    .filter((a) => {
      if (!a.enabled) return false
      if (onlyFavAgents && !favAgentIds.includes(a.id)) return false
      const allowed = a.allowed_dept_ids || ['dept-root']
      const deptOk =
        deptFilter === 'dept-root' ||
        allowed.includes('dept-root') ||
        allowed.includes(deptFilter)
      if (!deptOk) return false
      if (!keyword.trim()) return true
      const kw = keyword.trim().toLowerCase()
      return (
        a.name.toLowerCase().includes(kw) ||
        (a.description || '').toLowerCase().includes(kw) ||
        (a.slug || '').toLowerCase().includes(kw)
      )
    })
    .sort((a, b) => {
      const fa = favAgentIds.includes(a.id) ? 1 : 0
      const fb = favAgentIds.includes(b.id) ? 1 : 0
      return fb - fa
    })

  useEffect(() => {
    setAgentsPage(1)
    setPresetsPage(1)
  }, [keyword, deptFilter, onlyFavAgents])

  const kwLower = keyword.trim().toLowerCase()
  const primaryAgentId = visibleAgents[0]?.id || agents.find((a) => a.enabled)?.id || agents[0]?.id

  const explicitFeatured =
    featuredSkills.length > 0
      ? featuredSkills
      : skills.filter((s) => s.enabled && s.is_featured)
  const baseFeatured =
    explicitFeatured.length > 0 ? explicitFeatured : skills.filter((s) => s.enabled).slice(0, 6)
  const shownFeatured = kwLower
    ? baseFeatured.filter(
        (sk: any) =>
          (sk.name || '').toLowerCase().includes(kwLower) ||
          (sk.description || '').toLowerCase().includes(kwLower) ||
          (sk.slug || '').toLowerCase().includes(kwLower),
      )
    : baseFeatured
  const usingFallbackSkills = explicitFeatured.length === 0 && shownFeatured.length > 0

  const visibleCommands = kwLower
    ? commands.filter(
        (cmd) =>
          cmd.name.toLowerCase().includes(kwLower) ||
          (cmd.description || '').toLowerCase().includes(kwLower) ||
          (cmd.prompt_template || '').toLowerCase().includes(kwLower),
      )
    : commands

  const visibleStarterPacks = starterPacks.filter((pk) => {
    if (!isAdmin && !pk.installed) return false
    if (!kwLower) return true
    return (
      pk.name.toLowerCase().includes(kwLower) ||
      pk.department.toLowerCase().includes(kwLower) ||
      pk.tagline.toLowerCase().includes(kwLower) ||
      pk.agent_name.toLowerCase().includes(kwLower)
    )
  })
  const showStarterPacksEarly = visibleAgents.length < 6

  return (
    <div className="dock-page">
      {/* Unified Single-Row App Hub Header */}
      <div className="space-y-3">
        <PageHeader
          className="mb-0"
          title="应用广场"
          subtitle="选择常用助手、精选技能或快捷指令，直接开始处理日常工作。"
          extra={
            <>
              <div className="w-44">
                <SearchableSelect
                  ariaLabel="按部门筛选应用"
                  value={deptFilter}
                  onChange={(id) => setDeptFilter(id || 'dept-root')}
                  placeholder="全部部门"
                  options={[
                    { value: 'dept-root', label: '全部部门' },
                    ...departments.filter((d) => d.id !== 'dept-root').map((d) => ({
                      value: d.id,
                      label: d.name,
                    })),
                  ]}
                />
              </div>
              <Input
                id="portal-search"
                name="portal_search"
                aria-label="搜索助手或应用"
                allowClear
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索助手或应用..."
                className="w-full sm:w-56"
              />
            </>
          }
        />

        {/* Compact Personal Quota Strip */}
        {myUsage && (() => {
          const rate = (myUsage as any).credits_per_usd || DEFAULT_CREDITS_PER_USD
          const usedCr = usdToCredits(myUsage.used_budget_usd, rate)
          const budgetCr = usdToCredits(myUsage.monthly_budget_usd, rate)
          const remCr = usdToCredits(myUsage.remaining_usd, rate)
          const pct = Math.min(100, Math.max(0, Math.round(myUsage.usage_pct)))
          const strokeColor =
            myUsage.usage_pct >= 85
              ? '#EF4444'
              : myUsage.usage_pct >= 65
                ? '#F59E0B'
                : '#0D9468'
          return (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DDEBE5] bg-[#F6FBF9] px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3.5">
                <span className="font-medium text-[#1F2329]">
                  本月个人额度
                  <span className="ml-2 font-mono font-semibold tabular-nums text-[#1F2329]">
                    {formatCredits(usedCr)} / {formatCredits(budgetCr)} 积分
                  </span>
                </span>
                <div className="w-32">
                  <Progress
                    percent={pct}
                    showInfo={false}
                    size="small"
                    strokeColor={strokeColor}
                    railColor="#EEF0F3"
                  />
                </div>
                <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-[#646A73]">
                  <span className="whitespace-nowrap">{`剩余 ${formatCredits(remCr, { withUnit: true })}`}</span>
                  <span>·</span>
                  <span className="whitespace-nowrap">{`近 30 天共提问 ${myUsage.queries_30d} 次`}</span>
                </span>
                {myUsage.pending_quota_requests > 0 && (
                  <Tag variant="filled" color="gold" className="m-0">
                    {myUsage.pending_quota_requests} 条提额待审批
                  </Tag>
                )}
              </div>
              {onOpenQuotaSettings && (
                <Button
                  type="link"
                  size="small"
                  onClick={onOpenQuotaSettings}
                  className="px-0 text-xs font-medium"
                >
                  <span className="inline-flex items-center gap-1">
                    {myUsage.usage_pct >= 75 ? '额度紧张 · 申请提额' : '个人额度与提额'}
                    <ArrowRight className="h-3 w-3" />
                  </span>
                </Button>
              )}
            </div>
          )
        })()}
      </div>

      {/* Published Agents Marketplace (3-col Crisp AntD Card Grid) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
              可用助手
              <span className="ml-1.5 text-xs font-normal text-[#8F959E]">{visibleAgents.length}</span>
            </h2>
            {favAgentIds.length > 0 && (
              <Button
                size="small"
                type={onlyFavAgents ? 'primary' : 'default'}
                ghost={onlyFavAgents}
                onClick={() => setOnlyFavAgents((v) => !v)}
                icon={
                  <Star
                    className={`h-3 w-3 ${onlyFavAgents ? 'fill-[#0D9468] text-[#0D9468]' : 'fill-amber-400 text-amber-400'}`}
                  />
                }
              >
                已收藏 ({favAgentIds.length})
              </Button>
            )}
          </div>
          <span className="text-xs text-[#8F959E]">点击星标置顶常用助手，点击卡片立即对话</span>
        </div>

        {visibleAgents.length === 0 && (keyword.trim() || onlyFavAgents || deptFilter !== 'dept-root') ? (
          <Card>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配项">
              <Button onClick={() => {
                setKeyword('')
                setOnlyFavAgents(false)
                setDeptFilter('dept-root')
              }}>重置</Button>
            </Empty>
          </Card>
        ) : visibleAgents.length === 0 ? (
          <Card variant="outlined" className="border-[#EAECEF]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl space-y-1">
                <h3 className="m-0 text-[15px] font-semibold text-[#1F2329]">
                  直接开始使用通用办公助手
                </h3>
                <p className="m-0 text-[13px] leading-relaxed text-[#646A73]">
                  已自动关联本部门可见的 {kbs.length} 个知识库与团队文档，可直接查询资料、分析表格与整理文档。
                </p>
              </div>
              <Button
                type="primary"
                onClick={() => onLaunchChat({})}
                icon={<ArrowRight className="h-3.5 w-3.5" />}
                iconPlacement="end"
              >
                开始对话
              </Button>
            </div>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {[
                '查询公司最新差旅住宿上限、餐补及审批流要求（附原文出处）',
                '检索团队文档中的核心制度并整理一页速查清单',
                '帮我写一段 Python 脚本分析即将上传的销售明细并输出中文柱状图',
              ].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onLaunchChat({ prompt: sp })}
                  className="group flex items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-3.5 py-2.5 text-left text-xs text-[#4E5969] transition hover:bg-[#EDF7F3] hover:text-[#0D9468]"
                >
                  <span className="line-clamp-2">{sp}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-45 transition group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </Card>
        ) : (() => {
          const pagedAgents = paginateItems(visibleAgents, agentsPage, 9)
          return (
            <>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {pagedAgents.items.map((a) => {
                  const isFav = favAgentIds.includes(a.id)
                  const avatarBg = a.avatar_color || '#0D9468'
                  return (
                    <Card
                      key={a.id}
                      variant="outlined"
                      hoverable
                      onClick={() => onLaunchChat({ agentId: a.id })}
                      className="group h-full border-[#EAECEF] transition-colors hover:border-[#0D9468]/45"
                      styles={{
                        body: {
                          padding: 20,
                          height: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        },
                      }}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className="flex size-11 shrink-0 items-center justify-center rounded-[14px] text-base font-semibold"
                              style={{ color: avatarBg, backgroundColor: `color-mix(in srgb, ${avatarBg} 11%, white)` }}
                            >
                              {a.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h3 className="m-0 truncate text-[14px] font-semibold text-[#1F2329] transition-colors group-hover:text-[#0D9468]">
                                  {a.name}
                                </h3>
                                <Tag variant="filled" className="m-0 font-mono text-[10px] leading-4">
                                  {a.version}
                                </Tag>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[#8F959E]">
                                <span className="whitespace-nowrap">{`已服务 ${a.session_count} 次会话`}</span>
                                {(a.kb_ids || []).length > 0 && (
                                  <>
                                    <span>·</span>
                                    <span className="whitespace-nowrap">{`${a.kb_ids.length} 知识库`}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <Tooltip title={isFav ? '取消置顶收藏' : '星标置顶常用助手'}>
                            <Button
                              type="text"
                              size="small"
                              aria-label={isFav ? `取消收藏 ${a.name}` : `收藏并置顶 ${a.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleFavAgent(a.id)
                              }}
                              icon={
                                <Star
                                  className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : 'text-[#A1A7B3]'}`}
                                />
                              }
                            />
                          </Tooltip>
                        </div>

                        <p className="m-0 line-clamp-2 min-h-[36px] text-xs leading-relaxed text-[#646A73]">
                          {a.description || '企业专属智能体，支持知识库检索与任务执行。'}
                        </p>

                        {(a.starter_prompts || []).length > 0 && (
                          <div className="space-y-1.5">
                            {a.starter_prompts.slice(0, 2).map((sp, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onLaunchChat({ agentId: a.id, prompt: sp })
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-2.5 py-1.5 text-left text-[11.5px] text-[#4E5969] transition hover:bg-[#EDF7F3] hover:text-[#0D9468]"
                              >
                                <span className="truncate">{sp}</span>
                                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-45" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-[#F0F2F5] pt-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#646A73]">
                          {a.sandbox_enabled && (
                            <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                              <Terminal className="h-3 w-3 text-[#0D9468]" />
                              隔离沙箱
                            </Tag>
                          )}
                          {(a.skill_ids || []).length > 0 && (
                            <Tag variant="filled" className="m-0 text-[11px]">
                              {a.skill_ids.length} 技能
                            </Tag>
                          )}
                          {!a.sandbox_enabled && (a.skill_ids || []).length === 0 && (
                            <span className="inline-flex items-center gap-1 text-[#8F959E]">
                              <Bot className="h-3 w-3" />
                              通用对话
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#0D9468] transition group-hover:bg-[#EDF7F3]">
                          立即对话
                          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </Card>
                  )
                })}
              </div>
              {pagedAgents.totalPages > 1 && (
                <div className="pt-1">
                  <Pagination
                    total={pagedAgents.total}
                    page={pagedAgents.page}
                    pageSize={pagedAgents.pageSize}
                    onPageChange={setAgentsPage}
                    compact
                    unit="个助手"
                  />
                </div>
              )}
            </>
          )
        })()}
      </section>

      {/* One-Click Department Starter Packs (shown early only for fresh workspaces with <6 agents) */}
      {showStarterPacksEarly && visibleStarterPacks.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
              部门开箱包
              <span className="ml-2 text-xs font-normal text-[#8F959E]">
                1 键配齐助手 + 快捷指令
              </span>
            </h2>
            <span className="text-xs text-[#8F959E]">
              免写提示词一键启用部门常用助手
            </span>
          </div>
          {packToast && (
            <Alert
              type={packToast.startsWith('启用失败') ? 'error' : 'success'}
              showIcon
              title={packToast}
            />
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {visibleStarterPacks.map((pk) => {
              const matchedAgent = agents.find((a) => a.slug === pk.agent_slug)
              const vis = getPackVisual(pk.department)
              const PackIcon = vis.icon
              return (
                <Card
                  key={pk.id}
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
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className={`flex size-11 items-center justify-center rounded-[14px] ${vis.bg} ${vis.text}`}>
                        <PackIcon className="h-[18px] w-[18px]" />
                      </div>
                      {pk.installed ? (
                        <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          已启用
                        </Tag>
                      ) : (
                        <Tag variant="filled" className="m-0 text-[11px]">
                          {pk.department}
                        </Tag>
                      )}
                    </div>

                    <div>
                      <h3 className="m-0 text-[14px] font-semibold text-[#1F2329]">{pk.name}</h3>
                      <p className="mt-1 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                        {pk.tagline}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag variant="filled" className="m-0 text-[11px]">
                        {pk.agent_name}
                      </Tag>
                      <Tag variant="filled" className="m-0 font-mono text-[11px]">
                        /{pk.command_name}
                      </Tag>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-[#F0F2F5] pt-3">
                    {pk.installed && matchedAgent ? (
                      <Button
                        block
                        size="small"
                        type="default"
                        onClick={() => onLaunchChat({ agentId: matchedAgent.id })}
                        icon={<ArrowRight className="h-3.5 w-3.5" />}
                        iconPlacement="end"
                        className="border-[#0D9468]/35 text-[#0D9468]"
                      >
                        立即对话
                      </Button>
                    ) : isAdmin ? (
                      <Button
                        block
                        size="small"
                        loading={installingId === pk.id}
                        onClick={() => installPack(pk)}
                        icon={<Package className="h-3.5 w-3.5" />}
                      >
                        {installingId === pk.id ? '启用中...' : '一键启用'}
                      </Button>
                    ) : (
                      <div className="rounded-md bg-[#F8F9FB] py-1 text-center text-xs text-[#8F959E]">
                        联系部门主管启用
                      </div>
                    )}
                  </div>
                </Card>
              )
            })}
          </div>
        </section>
      )}

      {/* Team Shared Prompt Presets Section */}
      {(() => {
        const kw = keyword.trim().toLowerCase()
        const visiblePresets = teamPresets.filter((tp) => {
          const deptMatch =
            deptFilter === 'dept-root' ||
            tp.scope === 'all' ||
            tp.department_id === deptFilter
          if (!deptMatch) return false
          if (!kw) return true
          return (
            tp.title.toLowerCase().includes(kw) ||
            tp.prompt.toLowerCase().includes(kw) ||
            (tp.category || '').toLowerCase().includes(kw)
          )
        })
        if (visiblePresets.length === 0) return null
        const pagedPresets = paginateItems(visiblePresets, presetsPage, 6)
        return (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
                团队共享提问模板
                <span className="ml-1.5 text-xs font-normal text-[#8F959E]">{visiblePresets.length}</span>
              </h2>
              <span className="text-xs text-[#8F959E]">点击即用，沉淀团队最佳实践</span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {pagedPresets.items.map((tp) => (
                <Card
                  key={tp.id}
                  variant="outlined"
                  hoverable
                  onClick={() => {
                    apiJSON(`/api/v1/prompt-presets/${encodeURIComponent(tp.id)}/use`, { method: 'POST' }).catch(() => {})
                    onLaunchChat({
                      agentId: primaryAgentId,
                      prompt: tp.prompt,
                    })
                  }}
                  className="group h-full border-[#EAECEF] hover:border-[#0D9468]/45"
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
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-[#1F2329] transition-colors group-hover:text-[#0D9468]">
                        {tp.title}
                      </span>
                      <Tag variant="filled" className="m-0 shrink-0 text-[11px]">
                        {tp.category || '常用'}
                      </Tag>
                    </div>
                    <p className="mt-1.5 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                      {tp.prompt}
                    </p>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-[#F0F2F5] pt-2.5 text-[11px] text-[#8F959E]">
                    <span>
                      {tp.scope === 'all' ? '全员共享' : '部门专属'}
                      {tp.creator_name ? ` · ${tp.creator_name}` : ''}
                    </span>
                    <span className="font-medium text-[#4E5969] group-hover:text-[#0D9468]">
                      已用 {tp.usage_count || 0} 次 →
                    </span>
                  </div>
                </Card>
              ))}
            </div>
            {pagedPresets.totalPages > 1 && (
              <div className="pt-1">
                <Pagination
                  total={pagedPresets.total}
                  page={pagedPresets.page}
                  pageSize={pagedPresets.pageSize}
                  onPageChange={setPresetsPage}
                  compact
                  unit="套模板"
                />
              </div>
            )}
          </section>
        )
      })()}

      {/* Featured Skills & Slash Commands — adaptive layout: hide empty commands card so skills expand cleanly */}
      {(shownFeatured.length > 0 || visibleCommands.length > 0) && (
        <div
          className={`grid grid-cols-1 gap-6 ${shownFeatured.length > 0 && visibleCommands.length > 0 ? 'lg:grid-cols-2' : ''}`}
        >
          {/* Featured Skills */}
          {shownFeatured.length > 0 && (
            <section className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
                  精选企业技能
                  <span className="ml-1.5 text-xs font-normal text-[#8F959E]">
                    {usingFallbackSkills ? `${shownFeatured.length} 项推荐可用` : `${shownFeatured.length} 项精选`}
                  </span>
                </h2>
              </div>
              <Card
                variant="outlined"
                className="border-[#EAECEF]"
                styles={{ body: { padding: 0 } }}
              >
                <div
                  className={
                    visibleCommands.length === 0
                      ? 'grid grid-cols-1 divide-y divide-[#F0F2F5] lg:grid-cols-2 lg:divide-y-0'
                      : 'divide-y divide-[#F0F2F5]'
                  }
                >
                  {shownFeatured.map((sk: any) => (
                    <div
                      key={sk.id}
                      className={`group flex min-w-0 items-center justify-between gap-3 px-4 py-3 transition hover:bg-[#F8F9FB] ${
                        visibleCommands.length === 0 ? 'border-b border-[#F0F2F5] odd:lg:border-r' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#F5F3FF] text-[#7C3AED]">
                          <Sparkles className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-[#1F2329]">
                              {sk.name}
                            </span>
                            <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                              @{sk.slug}
                            </Tag>
                            {sk.require_approval && (
                              <Tag variant="filled" color="gold" className="m-0 text-[10.5px]">
                                需人工确认
                              </Tag>
                            )}
                          </div>
                          <p className="mt-0.5 mb-0 truncate text-xs text-[#646A73]">{sk.description}</p>
                        </div>
                      </div>
                      <Button
                        size="small"
                        onClick={() =>
                          onLaunchChat({
                            agentId: primaryAgentId,
                            skillSlug: sk.slug,
                            prompt: `请严格按企业技能「${sk.name}」执行任务：`,
                          })
                        }
                      >
                        带此技能对话
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
            </section>
          )}

          {/* Enterprise Slash Commands (only rendered when >= 1 command exists) */}
          {visibleCommands.length > 0 && (
            <section className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
                  团队快捷指令
                  <span className="ml-1.5 text-xs font-normal text-[#8F959E]">{visibleCommands.length} 条可用</span>
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {visibleCommands.map((cmd) => (
                  <Card
                    key={cmd.id}
                    variant="outlined"
                    hoverable
                    onClick={() =>
                      onLaunchChat({
                        agentId: primaryAgentId,
                        prompt: cmd.prompt_template,
                        kbIds: cmd.kb_ids,
                      })
                    }
                    className="group h-full border-[#EAECEF] hover:border-[#0D9468]/45"
                    styles={{
                      body: {
                        padding: 14,
                        height: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                      },
                    }}
                  >
                    <div className="w-full">
                      <div className="flex items-center justify-between gap-2">
                        <Tag
                          variant="filled"
                          color="success"
                          className="m-0 inline-flex items-center gap-1 font-mono text-xs font-semibold"
                        >
                          <Slash className="h-3 w-3" />
                          {cmd.name}
                        </Tag>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#8F959E] opacity-0 transition group-hover:opacity-100" />
                      </div>
                      <p className="mt-2 mb-0 line-clamp-2 text-xs leading-relaxed text-[#4E5969]">
                        {cmd.description || cmd.prompt_template}
                      </p>
                    </div>
                    {cmd.kb_ids?.length > 0 && (
                      <div className="mt-3 flex w-full min-w-0 items-center gap-1.5 text-[11px] text-[#8F959E]">
                        <Database className="h-3 w-3 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          {cmd.kb_ids.map((id) => kbs.find((k) => k.id === id)?.name || id).join(', ')}
                        </span>
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Department Starter Packs tucked neatly at bottom when workspace already has >=6 agents */}
      {!showStarterPacksEarly && visibleStarterPacks.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-[15px] font-semibold text-[#1F2329]">
              部门开箱包
              <span className="ml-2 text-xs font-normal text-[#8F959E]">
                1 键配齐助手 + 快捷指令
              </span>
            </h2>
            <span className="text-xs text-[#8F959E]">管理员可按需一键启用更多部门场景</span>
          </div>
          {packToast && (
            <Alert
              type={packToast.startsWith('启用失败') ? 'error' : 'success'}
              showIcon
              title={packToast}
            />
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {visibleStarterPacks.map((pk) => {
              const matchedAgent = agents.find((a) => a.slug === pk.agent_slug)
              const vis = getPackVisual(pk.department)
              const PackIcon = vis.icon
              return (
                <Card
                  key={pk.id}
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
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className={`flex size-11 items-center justify-center rounded-[14px] ${vis.bg} ${vis.text}`}>
                        <PackIcon className="h-[18px] w-[18px]" />
                      </div>
                      {pk.installed ? (
                        <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          已启用
                        </Tag>
                      ) : (
                        <Tag variant="filled" className="m-0 text-[11px]">
                          {pk.department}
                        </Tag>
                      )}
                    </div>
                    <div>
                      <h3 className="m-0 text-[14px] font-semibold text-[#1F2329]">{pk.name}</h3>
                      <p className="mt-1 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                        {pk.tagline}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag variant="filled" className="m-0 text-[11px]">{pk.agent_name}</Tag>
                      <Tag variant="filled" className="m-0 font-mono text-[11px]">/{pk.command_name}</Tag>
                    </div>
                  </div>
                  <div className="mt-4 border-t border-[#F0F2F5] pt-3">
                    {pk.installed && matchedAgent ? (
                      <Button
                        block
                        size="small"
                        type="default"
                        onClick={() => onLaunchChat({ agentId: matchedAgent.id })}
                        icon={<ArrowRight className="h-3.5 w-3.5" />}
                        iconPlacement="end"
                        className="border-[#0D9468]/35 text-[#0D9468]"
                      >
                        立即对话
                      </Button>
                    ) : (
                      <Button
                        block
                        size="small"
                        loading={installingId === pk.id}
                        onClick={() => installPack(pk)}
                        icon={<Package className="h-3.5 w-3.5" />}
                      >
                        {installingId === pk.id ? '启用中...' : '一键启用'}
                      </Button>
                    )}
                  </div>
                </Card>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
