import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Briefcase,
  CheckCircle2,
  Code2,
  Database,
  Loader2,
  Package,
  Search,
  ShieldCheck,
  Slash,
  Sparkles,
  Star,
  Terminal,
  TrendingUp,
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
import { Pagination, SearchableSelect } from './ui'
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
  return { bg: 'bg-[#F4F4F5]', text: 'text-[#3F3F46]', icon: Code2 }
}

export default function EmployeePortalPage({
  agents,
  skills,
  kbs,
  departments,
  currentUserRole,
  onOpenExecutive,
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
      const kw = keyword.toLowerCase()
      return (
        a.name.toLowerCase().includes(kw) ||
        a.description.toLowerCase().includes(kw) ||
        a.slug.toLowerCase().includes(kw)
      )
    })
    .sort((a, b) => {
      const fa = favAgentIds.includes(a.id) ? 1 : 0
      const fb = favAgentIds.includes(b.id) ? 1 : 0
      return fb - fa
    })

  const explicitFeatured =
    featuredSkills.length > 0
      ? featuredSkills
      : skills.filter((s) => s.enabled && s.is_featured)
  const shownFeatured =
    explicitFeatured.length > 0 ? explicitFeatured : skills.filter((s) => s.enabled).slice(0, 4)
  const usingFallbackSkills = explicitFeatured.length === 0 && shownFeatured.length > 0

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-8 px-6 py-6 sm:px-8">
      {/* Clean Borderless Header (Linear × LobeChat Discover — DESIGN_SYSTEM.md §4.2) */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">应用广场</h1>
            <p className="text-[13px] text-[#71717A]">
              选择常用助手、精选技能或快捷指令，直接开始处理日常工作。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && onOpenExecutive && (
              <button
                type="button"
                onClick={onOpenExecutive}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#27272A] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
              >
                <TrendingUp className="h-3.5 w-3.5 text-[#0D9468]" />
                经营驾驶舱
              </button>
            )}
            <div className="w-44">
              <SearchableSelect
                ariaLabel="按部门筛选应用"
                value={deptFilter}
                onChange={setDeptFilter}
                placeholder="全部部门"
                options={departments.map((d) => ({
                  value: d.id,
                  label: d.name,
                }))}
              />
            </div>
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                id="portal-search"
                name="portal_search"
                aria-label="搜索助手或应用"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索助手或应用..."
                className="h-9 w-full rounded-xl border border-black/[0.08] bg-white pl-8.5 pr-3 text-[12.5px] text-[#18181B] placeholder:text-[#9CA3AF] shadow-2xs transition focus:border-[#0D9468] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Sleek Borderless Personal Quota Strip */}
        {myUsage && (() => {
          const rate = (myUsage as any).credits_per_usd || DEFAULT_CREDITS_PER_USD
          const usedCr = usdToCredits(myUsage.used_budget_usd, rate)
          const budgetCr = usdToCredits(myUsage.monthly_budget_usd, rate)
          const remCr = usdToCredits(myUsage.remaining_usd, rate)
          return (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F7F8FA] px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3.5">
                <span className="font-medium text-[#3F3F46]">
                  本月个人额度
                  <span className="ml-2 font-mono font-semibold tabular-nums text-[#18181B]">
                    {formatCredits(usedCr)} / {formatCredits(budgetCr)} 积分
                  </span>
                </span>
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-black/[0.07]">
                  <div
                    className={`h-full rounded-full transition-all ${
                      myUsage.usage_pct >= 85
                        ? 'bg-rose-500'
                        : myUsage.usage_pct >= 65
                          ? 'bg-amber-500'
                          : 'bg-[#0D9468]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(3, myUsage.usage_pct))}%` }}
                  />
                </div>
                <span className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[#71717A]">
                  <span className="whitespace-nowrap">{`剩余 ${formatCredits(remCr, { withUnit: true })}`}</span>
                  <span>·</span>
                  <span className="whitespace-nowrap">{`近 30 天共提问 ${myUsage.queries_30d} 次`}</span>
                </span>
                {myUsage.pending_quota_requests > 0 && (
                  <span className="rounded-full bg-amber-100/80 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                    {myUsage.pending_quota_requests} 条提额待审批
                  </span>
                )}
              </div>
              {onOpenQuotaSettings && (
                <button
                  type="button"
                  onClick={onOpenQuotaSettings}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B7A56] transition hover:text-[#085E42]"
                >
                  {myUsage.usage_pct >= 75 ? '额度紧张 · 申请提额' : '个人额度与提额'}
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>
          )
        })()}
      </header>

      {/* Published Agents Marketplace (LobeChat Tactile Cards) */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]">
              可用助手
              <span className="ml-1.5 font-normal text-[#8E95A2]">{visibleAgents.length}</span>
            </h2>
            {favAgentIds.length > 0 && (
              <button
                type="button"
                onClick={() => setOnlyFavAgents((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                  onlyFavAgents
                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                    : 'bg-[#F4F5F7] text-[#52525B] hover:bg-[#EAECEF]'
                }`}
              >
                <Star className={`h-3 w-3 ${onlyFavAgents ? 'fill-[#0D9468] text-[#0D9468]' : 'fill-amber-400 text-amber-400'}`} />
                已收藏 ({favAgentIds.length})
              </button>
            )}
          </div>
          <span className="text-[12px] text-[#8E95A2]">点击星标置顶常用助手，点击卡片立即对话</span>
        </div>

        {visibleAgents.length === 0 ? (
          <div className="cd-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl space-y-1.5">
                <h3 className="text-[15px] font-semibold text-[#18181B]">
                  直接开始使用通用办公助手
                </h3>
                <p className="text-[13px] leading-relaxed text-[#71717A]">
                  已自动关联本部门可见的 {kbs.length} 个知识库与团队文档，可直接查询资料、分析表格与整理文档。
                </p>
              </div>
              <button
                type="button"
                onClick={() => onLaunchChat({})}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
              >
                开始对话
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-5 grid gap-2.5 sm:grid-cols-3">
              {[
                '查询公司最新差旅住宿上限、餐补及审批流要求（附原文出处）',
                '检索团队文档中的核心制度并整理一页速查清单',
                '帮我写一段 Python 脚本分析即将上传的销售明细并输出中文柱状图',
              ].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onLaunchChat({ prompt: sp })}
                  className="group flex items-center justify-between gap-2 rounded-xl bg-[#F7F8FA] px-3.5 py-3 text-left text-[12.5px] text-[#52525B] transition hover:bg-[#EEF7F3]/70 hover:text-[#0B7A56]"
                >
                  <span className="line-clamp-2">{sp}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-40 transition group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        ) : (() => {
          const pagedAgents = paginateItems(visibleAgents, agentsPage, 9)
          return (
            <>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {pagedAgents.items.map((a) => {
                  const isFav = favAgentIds.includes(a.id)
                  const avatarBg = a.avatar_color || '#0D9468'
                  return (
                    <div
                      key={a.id}
                      onClick={() => onLaunchChat({ agentId: a.id })}
                      className="cd-card-interactive group flex cursor-pointer flex-col justify-between p-5"
                    >
                      <div className="space-y-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold text-white shadow-xs"
                              style={{
                                background: `linear-gradient(135deg, ${avatarBg}, ${avatarBg}dd)`,
                              }}
                            >
                              {a.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="truncate text-[14.5px] font-semibold text-[#18181B] group-hover:text-[#0B7A56] transition-colors">
                                  {a.name}
                                </h3>
                                <span className="shrink-0 rounded-md bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                                  {a.version}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#8E95A2]">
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
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleFavAgent(a.id)
                            }}
                            aria-label={isFav ? `取消收藏 ${a.name}` : `收藏并置顶 ${a.name}`}
                            title={isFav ? '取消置顶收藏' : '星标置顶常用助手'}
                            className="rounded-lg p-1.5 text-[#A1A1AA] transition hover:bg-[#F4F5F7] hover:text-amber-500"
                          >
                            <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                          </button>
                        </div>

                        <p className="line-clamp-2 min-h-[38px] text-[12.5px] leading-relaxed text-[#52525B]">
                          {a.description || '企业专属智能体，支持知识库检索与任务执行。'}
                        </p>

                        {/* Quick starter prompts (subtle borderless chips) */}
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
                                className="flex w-full items-center justify-between gap-2 rounded-lg bg-[#F7F8FA] px-2.5 py-1.5 text-left text-[11.5px] text-[#52525B] transition hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                              >
                                <span className="truncate">{sp}</span>
                                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-45" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Quiet Single-Row Footer (no screaming green brick) */}
                      <div className="mt-4 flex items-center justify-between border-t border-black/[0.05] pt-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                          {a.sandbox_enabled && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                              <Terminal className="h-3 w-3 text-[#0D9468]" />
                              隔离沙箱
                            </span>
                          )}
                          {(a.skill_ids || []).length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                              {a.skill_ids.length} 技能
                            </span>
                          )}
                          {!a.sandbox_enabled && (a.skill_ids || []).length === 0 && (
                            <span className="inline-flex items-center gap-1 text-[#8E95A2]">
                              <Bot className="h-3 w-3" />
                              通用对话
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#F4F5F7] px-2.5 py-1 text-[12px] font-medium text-[#27272A] transition group-hover:bg-[#0D9468] group-hover:text-white">
                          立即对话
                          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </div>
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

      {/* One-Click Department Starter Packs (Calm Squircle Cards — NO 4 solid green bricks) */}
      {starterPacks.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]">
              部门开箱包
              <span className="ml-2 text-[12px] font-normal text-[#8E95A2]">
                1 键配齐助手 + 快捷指令
              </span>
            </h2>
            <span className="text-[12px] text-[#8E95A2]">
              专为 100 人以下团队打造，免写提示词直接启用
            </span>
          </div>
          {packToast && (
            <div className="rounded-xl bg-[#EEF7F3] px-4 py-2.5 text-[12.5px] font-medium text-[#0B7A56]">
              {packToast}
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {starterPacks.map((pk) => {
              const matchedAgent = agents.find((a) => a.slug === pk.agent_slug)
              const vis = getPackVisual(pk.department)
              const PackIcon = vis.icon
              return (
                <div
                  key={pk.id}
                  className="cd-card-interactive flex flex-col justify-between p-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${vis.bg} ${vis.text}`}>
                        <PackIcon className="h-[18px] w-[18px]" />
                      </div>
                      {pk.installed ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[11px] font-medium text-[#0B7A56]">
                          <CheckCircle2 className="h-3 w-3" />
                          已启用
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-[#8E95A2]">{pk.department}</span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-[14px] font-semibold text-[#18181B]">{pk.name}</h3>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-[#71717A]">
                        {pk.tagline}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A]">
                      <span className="rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">{pk.agent_name}</span>
                      <span className="rounded-md bg-[#F4F5F7] px-2 py-0.5 font-mono text-[#52525B]">
                        /{pk.command_name}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 pt-2">
                    {pk.installed && matchedAgent ? (
                      <button
                        type="button"
                        onClick={() => onLaunchChat({ agentId: matchedAgent.id })}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[#EEF7F3] text-[12.5px] font-medium text-[#0B7A56] transition hover:bg-[#DFF2E9]"
                      >
                        立即对话
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    ) : isAdmin ? (
                      <button
                        type="button"
                        disabled={installingId === pk.id}
                        onClick={() => installPack(pk)}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-black/[0.09] bg-[#FAFAFB] text-[12.5px] font-medium text-[#18181B] transition hover:border-[#0D9468]/45 hover:bg-[#EEF7F3] hover:text-[#0B7A56] disabled:opacity-60"
                      >
                        {installingId === pk.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            启用中...
                          </>
                        ) : (
                          <>
                            <Package className="h-3.5 w-3.5 opacity-65" />
                            一键启用
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="rounded-xl bg-[#F7F8FA] py-1.5 text-center text-[11.5px] text-[#8E95A2]">
                        联系部门主管启用
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Team Shared Prompt Presets Section (Borderless Cards, No Matryoshka Nesting) */}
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
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]">
                团队共享提问模板
                <span className="ml-1.5 font-normal text-[#8E95A2]">{visiblePresets.length}</span>
              </h2>
              <span className="text-[12px] text-[#8E95A2]">点击即用，沉淀团队最佳实践</span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {pagedPresets.items.map((tp) => (
                <button
                  key={tp.id}
                  type="button"
                  onClick={() => {
                    apiJSON(`/api/v1/prompt-presets/${encodeURIComponent(tp.id)}/use`, { method: 'POST' }).catch(() => {})
                    onLaunchChat({
                      agentId: agents[0]?.id,
                      prompt: tp.prompt,
                    })
                  }}
                  className="cd-card-interactive group flex flex-col justify-between p-4 text-left"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-[#18181B] group-hover:text-[#0B7A56] transition-colors">
                        {tp.title}
                      </span>
                      <span className="shrink-0 rounded-full bg-[#F4F5F7] px-2 py-0.5 text-[10.5px] font-medium text-[#52525B]">
                        {tp.category || '常用'}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-[#71717A]">{tp.prompt}</p>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[11px] text-[#8E95A2]">
                    <span>
                      {tp.scope === 'all' ? '全员共享' : '部门专属'}
                      {tp.creator_name ? ` · ${tp.creator_name}` : ''}
                    </span>
                    <span className="font-medium text-[#52525B] group-hover:text-[#0B7A56]">
                      已用 {tp.usage_count || 0} 次 →
                    </span>
                  </div>
                </button>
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

      {/* Featured Skills & Slash Commands 2-Column Clean Hairline Lists */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Featured Skills */}
        <section className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]">
              精选企业技能
              <span className="ml-1.5 font-normal text-[#8E95A2]">
                {usingFallbackSkills ? `${shownFeatured.length} 项推荐可用` : `${shownFeatured.length} 项精选`}
              </span>
            </h2>
          </div>
          <div className="cd-card divide-y divide-black/[0.05] overflow-hidden">
            {shownFeatured.map((sk: any) => (
              <div
                key={sk.id}
                className="group flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-[#FAFAFB]"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F5F3FF] text-[#7C3AED]">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-[#18181B]">{sk.name}</span>
                      <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10.5px] text-[#71717A]">
                        @{sk.slug}
                      </span>
                      {sk.require_approval && (
                        <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                          需人工确认
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-[#71717A]">{sk.description}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onLaunchChat({
                      agentId: agents[0]?.id,
                      skillSlug: sk.slug,
                      prompt: `请严格按企业技能「${sk.name}」执行任务：`,
                    })
                  }
                  className="shrink-0 rounded-lg bg-[#F4F5F7] px-3 py-1.5 text-[12px] font-medium text-[#27272A] transition hover:bg-[#0D9468] hover:text-white"
                >
                  带此技能对话
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Enterprise Slash Commands */}
        <section className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]">
              团队快捷指令
              <span className="ml-1.5 font-normal text-[#8E95A2]">{commands.length} 条可用</span>
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {commands.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                onClick={() =>
                  onLaunchChat({
                    agentId: agents[0]?.id,
                    prompt: cmd.prompt_template,
                    kbIds: cmd.kb_ids,
                  })
                }
                className="cd-card-interactive group flex flex-col items-start justify-between p-4 text-left"
              >
                <div className="w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#EEF7F3] px-2 py-0.5 font-mono text-[12px] font-semibold text-[#0B7A56]">
                      <Slash className="h-3 w-3" />
                      {cmd.name}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[#9CA3AF] opacity-0 transition group-hover:opacity-100" />
                  </div>
                  <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-[#52525B]">
                    {cmd.description || cmd.prompt_template}
                  </p>
                </div>
                {cmd.kb_ids?.length > 0 && (
                  <span className="mt-3 flex w-full min-w-0 items-center gap-1.5 text-[11px] text-[#8E95A2]">
                    <Database className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {cmd.kb_ids.map((id) => kbs.find((k) => k.id === id)?.name || id).join(', ')}
                    </span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
