import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Database,
  Loader2,
  Package,
  Search,
  Slash,
  Sparkles,
  Star,
  Terminal,
  TrendingUp,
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
import { Pagination } from './ui'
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
      const res = await apiJSON<{ ok: boolean; agent_id?: string }>(
        `/api/v1/portal/starter-packs/${encodeURIComponent(pack.id)}/install`,
        { method: 'POST' },
      )
      setPackToast(`已启用「${pack.name}」，包含专属助手与 /${pack.command_name} 快捷指令`)
      setTimeout(() => setPackToast(''), 4000)
      loadPacks()
      onReloadGlobal?.()
      // Also reload portal commands
      apiJSON<{ commands: CustomCommandItem[]; featured_skills: any[] }>(
        `/api/v1/portal/overview?dept_id=${encodeURIComponent(deptFilter)}`,
      )
        .then((ov) => {
          setCommands(ov.commands || [])
          setFeaturedSkills(ov.featured_skills || [])
        })
        .catch(() => {})
      if (res.agent_id) {
        // Keep user on portal so they see installed state + toast
      }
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
    <div className="mx-auto max-w-[1400px] space-y-6 p-6">
      {/* Hero Banner */}
      <div className="rounded-2xl border border-black/[0.07] bg-[#F8F9FA] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-[#18181B]">应用广场</h1>
            <p className="text-xs text-[#71717A]">
              选择常用助手、精选技能或快捷指令，直接开始处理日常工作。
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {isAdmin && onOpenExecutive && (
              <button
                type="button"
                onClick={onOpenExecutive}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3] px-3 text-xs font-medium text-[#0B7A56] transition hover:bg-[#E1F3EB]"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                经营驾驶舱
              </button>
            )}
            <select
              id="portal-dept-filter"
              name="portal_dept_filter"
              aria-label="按部门筛选应用"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="h-9 max-w-full rounded-xl border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#18181B]"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  部门：{d.name}
                </option>
              ))}
            </select>
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#A1A1AA]" />
              <input
                id="portal-search"
                name="portal_search"
                aria-label="搜索助手或应用"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索助手或应用..."
                className="h-9 w-full rounded-xl border border-black/[0.1] bg-white pl-8 pr-3 text-xs"
              />
            </div>
          </div>
        </div>
        {myUsage && (() => {
          const rate = (myUsage as any).credits_per_usd || DEFAULT_CREDITS_PER_USD
          const usedCr = usdToCredits(myUsage.used_budget_usd, rate)
          const budgetCr = usdToCredits(myUsage.monthly_budget_usd, rate)
          const remCr = usdToCredits(myUsage.remaining_usd, rate)
          return (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium text-[#18181B]">
                本月个人额度：
                <span className="ml-1 font-mono font-semibold text-[#0B7A56]">
                  {formatCredits(usedCr)} / {formatCredits(budgetCr)} 积分
                </span>
              </span>
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-black/[0.07]">
                <div
                  className={`h-full rounded-full ${
                    myUsage.usage_pct >= 85 ? 'bg-rose-500' : myUsage.usage_pct >= 65 ? 'bg-amber-500' : 'bg-[#0D9468]'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(3, myUsage.usage_pct))}%` }}
                />
              </div>
              <span className="text-[11px] text-[#71717A]">
                剩余 {formatCredits(remCr, { withUnit: true })} · 近 30 天 {myUsage.queries_30d} 次提问（{myUsage.sessions_30d} 会话）
              </span>
              {myUsage.pending_quota_requests > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                  {myUsage.pending_quota_requests} 条提额待审批
                </span>
              )}
            </div>
            {onOpenQuotaSettings && (
              <button
                type="button"
                onClick={onOpenQuotaSettings}
                className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                {myUsage.usage_pct >= 75 ? '额度紧张 · 申请提额' : '个人额度与提额'}
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
          )
        })()}
      </div>

      {/* Published Agents Marketplace */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <Bot className="h-4 w-4 text-[#0D9468]" />
              可用助手 ({visibleAgents.length})
            </h2>
            {favAgentIds.length > 0 && (
              <button
                type="button"
                onClick={() => setOnlyFavAgents((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                  onlyFavAgents
                    ? 'border-[#0D9468] bg-[#0D9468] text-white'
                    : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                }`}
              >
                <Star className={`h-3 w-3 ${onlyFavAgents ? 'fill-white' : 'fill-amber-400 text-amber-500'}`} />
                已收藏 ({favAgentIds.length})
              </button>
            )}
          </div>
          <span className="text-xs text-[#8E95A2]">点击星标置顶常用助手，点击卡片立即对话</span>
        </div>

        {visibleAgents.length === 0 ? (
          <div className="rounded-2xl border border-black/[0.08] bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl space-y-1.5">
                <h3 className="text-base font-semibold text-[#18181B]">
                  直接开始使用通用办公助手
                </h3>
                <p className="text-xs leading-relaxed text-[#71717A]">
                  已自动关联本部门可见的 {kbs.length} 个知识库与团队文档，可直接查询资料、分析表格与整理文档。
                </p>
              </div>
              <button
                type="button"
                onClick={() => onLaunchChat({})}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 py-2.5 text-xs font-medium text-white shadow-xs hover:bg-[#0A7C57]"
              >
                开始对话
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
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
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-3 py-2.5 text-left text-xs text-[#4E5969] transition hover:border-[#0D9468]/50 hover:bg-[#EEF7F3]/50 hover:text-[#0B7A56]"
                >
                  <span className="line-clamp-2">{sp}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                </button>
              ))}
            </div>
          </div>
        ) : (() => {
          const pagedAgents = paginateItems(visibleAgents, agentsPage, 9)
          return (
            <>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {pagedAgents.items.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#0D9468]/50 hover:shadow-md"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white shadow-xs"
                            style={{ backgroundColor: a.avatar_color || '#0D9468' }}
                          >
                            {a.name.slice(0, 1)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <h3 className="truncate text-sm font-semibold text-[#1D2129]">{a.name}</h3>
                              <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                                {a.version}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#86909C]">
                              已服务 {a.session_count} 次会话 · {a.sandbox_enabled ? '支持数据处理' : '纯对话'}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleFavAgent(a.id)}
                          aria-label={favAgentIds.includes(a.id) ? `取消收藏 ${a.name}` : `收藏并置顶 ${a.name}`}
                          title={favAgentIds.includes(a.id) ? '取消置顶收藏' : '星标置顶常用助手'}
                          className="rounded-lg p-1.5 text-[#A1A1AA] transition hover:bg-[#F7F8FA] hover:text-amber-500"
                        >
                          <Star className={`h-4 w-4 ${favAgentIds.includes(a.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                        </button>
                      </div>

                      <p className="line-clamp-2 text-xs leading-relaxed text-[#4E5969]">{a.description}</p>

                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {(a.kb_ids || []).length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-blue-700">
                            <Database className="h-2.5 w-2.5" />
                            {a.kb_ids.length} 知识库
                          </span>
                        )}
                        {(a.skill_ids || []).length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-violet-700">
                            <Sparkles className="h-2.5 w-2.5" />
                            {a.skill_ids.length} 企业技能
                          </span>
                        )}
                        {a.sandbox_enabled && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700">
                            <Terminal className="h-2.5 w-2.5" />
                            隔离沙箱
                          </span>
                        )}
                        {a.approval_policy === 'confirm_writes' && (
                          <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                            写入需确认
                          </span>
                        )}
                        {a.approval_policy === 'plan_only' && (
                          <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                            只读规划
                          </span>
                        )}
                        {typeof a.max_iterations === 'number' && a.max_iterations > 0 && a.max_iterations !== 12 && (
                          <span className="inline-flex items-center rounded-md bg-[#F4F5F7] px-2 py-0.5 font-mono text-[#52525B]">
                            上限 {a.max_iterations} 轮
                          </span>
                        )}
                      </div>

                      {/* Quick starter buttons */}
                      {(a.starter_prompts || []).length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          {a.starter_prompts.slice(0, 2).map((sp, i) => (
                            <button
                              key={i}
                              onClick={() => onLaunchChat({ agentId: a.id, prompt: sp })}
                              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] px-2.5 py-1.5 text-left text-[11px] text-[#4E5969] transition hover:border-[#0D9468]/40 hover:bg-[#EEF7F3]/50 hover:text-[#0B7A56]"
                            >
                              <span className="truncate">{sp}</span>
                              <ArrowRight className="h-3 w-3 shrink-0 opacity-60" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => onLaunchChat({ agentId: a.id })}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D9468] py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
                    >
                      立即开始对话
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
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

      {/* One-Click Department Starter Packs */}
      {starterPacks.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <Package className="h-4 w-4 text-[#0D9468]" />
              部门开箱包（1 键配齐助手 + 快捷指令）
            </h2>
            <span className="text-xs text-[#8E95A2]">
              专为 100 人以下团队打造，免写提示词直接启用
            </span>
          </div>
          {packToast && (
            <div className="rounded-xl border border-[#0D9468]/25 bg-[#EEF7F3] px-3.5 py-2 text-xs font-medium text-[#0B7A56]">
              {packToast}
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {starterPacks.map((pk) => {
              const matchedAgent = agents.find((a) => a.slug === pk.agent_slug)
              return (
                <div
                  key={pk.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 transition hover:border-[#0D9468]/45 hover:shadow-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold text-white"
                        style={{ backgroundColor: pk.color || '#0D9468' }}
                      >
                        {pk.department}
                      </span>
                      {pk.installed && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          <CheckCircle2 className="h-3 w-3" />
                          已启用
                        </span>
                      )}
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#18181B]">{pk.name}</div>
                    <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[#71717A]">
                      {pk.tagline}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px] text-[#52525B]">
                      <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5">{pk.agent_name}</span>
                      <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono">
                        /{pk.command_name}
                      </span>
                    </div>
                  </div>
                  {pk.installed && matchedAgent ? (
                    <button
                      type="button"
                      onClick={() => onLaunchChat({ agentId: matchedAgent.id })}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#0D9468]/35 bg-[#EEF7F3] py-1.5 text-xs font-medium text-[#0B7A56] transition hover:bg-[#DFF2E9]"
                    >
                      立即对话
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  ) : isAdmin ? (
                    <button
                      type="button"
                      disabled={installingId === pk.id}
                      onClick={() => installPack(pk)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D9468] py-1.5 text-xs font-medium text-white transition hover:bg-[#0B7A56] disabled:opacity-60"
                    >
                      {installingId === pk.id ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          启用中...
                        </>
                      ) : (
                        '一键启用'
                      )}
                    </button>
                  ) : (
                    <div className="rounded-xl bg-[#F8F9FA] py-1.5 text-center text-[11px] text-[#8E95A2]">
                      联系部门主管启用
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Team Shared Prompt Presets Section (Sprint 82) */}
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
          <section className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                <Sparkles className="h-4 w-4 shrink-0 text-[#0D9468]" />
                团队共享提问模板（部门精选）
              </h2>
              <span className="text-[11px] text-[#86909C]">{visiblePresets.length} 套模板 · 点击即用</span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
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
                  className="group flex flex-col justify-between rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 text-left transition hover:border-[#0D9468]/50 hover:bg-[#F6FBF9]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#18181B] group-hover:text-[#0B7A56]">
                        {tp.title}
                      </span>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#0B7A56] shadow-2xs">
                        {tp.category || '常用'}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#52525B]">{tp.prompt}</p>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[10.5px] text-[#86909C]">
                    <span>
                      {tp.scope === 'all' ? '全员共享' : '部门专属'}
                      {tp.creator_name ? ` · ${tp.creator_name}` : ''}
                    </span>
                    <span className="font-medium text-[#0B7A56]">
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

      {/* Featured Skills & Slash Commands 2-Column Strip */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Featured Skills */}
        <section className="min-w-0 space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Star className="h-4 w-4 shrink-0 text-amber-500" />
              企业精选技能推荐（一键 @ 挂载）
            </h2>
            <span className="text-[11px] text-[#86909C]">
              {usingFallbackSkills ? `${shownFeatured.length} 项推荐可用` : `${shownFeatured.length} 项精选`}
            </span>
          </div>
          <div className="space-y-2.5">
            {shownFeatured.map((sk: any) => (
              <div
                key={sk.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F2F3F5] bg-[#F8FAFC] p-3 sm:flex-nowrap sm:gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-xs font-semibold text-[#1D2129]">{sk.name}</span>
                    <span className="max-w-full truncate rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                      @{sk.slug}
                    </span>
                    {sk.require_approval && (
                      <span className="shrink-0 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                        需人工确认
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#86909C]">{sk.description}</p>
                </div>
                <button
                  onClick={() =>
                    onLaunchChat({
                      agentId: agents[0]?.id,
                      skillSlug: sk.slug,
                      prompt: `请严格按企业技能「${sk.name}」执行任务：`,
                    })
                  }
                  className="shrink-0 rounded-lg border border-[#0D9468]/40 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                >
                  带此技能对话
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Enterprise Slash Commands */}
        <section className="min-w-0 space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Slash className="h-4 w-4 shrink-0 text-[#0B7A56]" />
              团队高频 / 快捷指令模板
            </h2>
            <span className="text-[11px] text-[#86909C]">{commands.length} 条可用</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {commands.map((cmd) => (
              <button
                key={cmd.id}
                onClick={() =>
                  onLaunchChat({
                    agentId: agents[0]?.id,
                    prompt: cmd.prompt_template,
                    kbIds: cmd.kb_ids,
                  })
                }
                className="flex flex-col items-start justify-between rounded-xl border border-[#F2F3F5] bg-[#F8FAFC] p-3 text-left transition hover:border-[#0D9468]/50 hover:bg-[#EEF7F3]/40"
              >
                <span className="rounded bg-[#EEF7F3] px-2 py-0.5 font-mono text-xs font-semibold text-[#0B7A56]">
                  /{cmd.name}
                </span>
                <span className="mt-1.5 line-clamp-2 text-[11px] text-[#4E5969]">
                  {cmd.description || cmd.prompt_template}
                </span>
                {cmd.kb_ids?.length > 0 && (
                  <span className="mt-2 text-[10px] text-[#86909C]">
                    自动挂载：{cmd.kb_ids.map((id) => kbs.find((k) => k.id === id)?.name || id).join(', ')}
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
