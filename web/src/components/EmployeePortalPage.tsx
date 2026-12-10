import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Bot,
  Database,
  Search,
  Slash,
  Sparkles,
  Star,
  Terminal,
} from 'lucide-react'
import {
  AgentItem,
  CustomCommandItem,
  DepartmentItem,
  KBItem,
  SkillItem,
  apiJSON,
} from '../lib/api'

interface Props {
  agents: AgentItem[]
  skills: SkillItem[]
  kbs: KBItem[]
  departments: DepartmentItem[]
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
  onLaunchChat,
}: Props) {
  const [deptFilter, setDeptFilter] = useState('dept-root')
  const [keyword, setKeyword] = useState('')
  const [commands, setCommands] = useState<CustomCommandItem[]>([])
  const [featuredSkills, setFeaturedSkills] = useState<any[]>([])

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

  const visibleAgents = agents.filter((a) => {
    if (!a.enabled) return false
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

  const shownFeatured =
    featuredSkills.length > 0
      ? featuredSkills
      : skills.filter((s) => s.enabled && s.is_featured)

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-6">
      {/* Hero Banner */}
      <div className="rounded-2xl border border-[#A7D7C0] bg-gradient-to-r from-[#E6F4EE]/75 via-white to-[#F2FAF6] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#065F46] shadow-2xs">
              <Sparkles className="h-3 w-3" />
              CorpDock 员工 AI 应用广场 · 飞书 / 钉钉 / 企微 / Web 统一入口
            </div>
            <h1 className="text-xl font-bold text-[#1D2129]">今天想让哪位企业数字员工帮你干活？</h1>
            <p className="text-xs text-[#4E5969]">
              已按部门权限自动过滤可用智能体、企业技能包与 / 快捷指令；点击任意卡片即刻进入沙箱与 RAG 工作台。
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select
              id="portal-dept-filter"
              name="portal_dept_filter"
              aria-label="按部门视角筛选应用广场"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="h-9 max-w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129]"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  视角：{d.name}
                </option>
              ))}
            </select>
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#86909C]" />
              <input
                id="portal-search"
                name="portal_search"
                aria-label="搜索数字员工或能力"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索数字员工或能力..."
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Published Agents Marketplace */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <Bot className="h-4 w-4 text-[#065F46]" />
            企业已发布数字员工 ({visibleAgents.length})
          </h2>
          <span className="text-[11px] text-[#86909C]">支持点击示例问题一键直达对话</span>
        </div>

        {visibleAgents.length === 0 ? (
          <div className="rounded-2xl border border-[#A7D7C0]/80 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F4EE] px-2.5 py-0.5 text-[11px] font-medium text-[#065F46]">
                  <Sparkles className="h-3 w-3" />
                  开箱即用 · 内置 33 工具通用企业助手
                </div>
                <h3 className="text-base font-semibold text-[#1D2129]">
                  当前尚未发布专属智能体，可直接开启全能力通用对话
                </h3>
                <p className="text-xs leading-relaxed text-[#4E5969]">
                  已自动挂载当前部门可见的 {kbs.length} 个企业知识库、Living Wiki、联网搜索与断网数据分析沙箱；也可前往「智能体」页为各部门定制专属提示词与工具白名单。
                </p>
              </div>
              <button
                type="button"
                onClick={() => onLaunchChat({})}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#047857] px-4 py-2.5 text-xs font-medium text-white shadow-xs hover:bg-[#065F46]"
              >
                立即开启通用对话
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
              {[
                '查询公司最新差旅住宿上限、餐补及审批流要求（附原文出处）',
                '检索企业 Living Wiki 中的核心制度并整理一页速查清单',
                '帮我写一段 Python 脚本分析即将上传的销售明细并输出中文柱状图',
              ].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onLaunchChat({ prompt: sp })}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-3 py-2.5 text-left text-xs text-[#4E5969] transition hover:border-[#047857]/50 hover:bg-[#E6F4EE]/50 hover:text-[#065F46]"
                >
                  <span className="line-clamp-2">{sp}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                </button>
              ))}
            </div>
          </div>
        ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {visibleAgents.map((a) => (
            <div
              key={a.id}
              className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#047857]/50 hover:shadow-md"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white shadow-xs"
                      style={{ backgroundColor: a.avatar_color || '#047857' }}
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
                        已服务 {a.session_count} 次会话 · {a.sandbox_enabled ? '含 Docker 沙箱' : '纯对话'}
                      </div>
                    </div>
                  </div>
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
                </div>

                {/* Quick starter buttons */}
                {(a.starter_prompts || []).length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {a.starter_prompts.slice(0, 2).map((sp, i) => (
                      <button
                        key={i}
                        onClick={() => onLaunchChat({ agentId: a.id, prompt: sp })}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] px-2.5 py-1.5 text-left text-[11px] text-[#4E5969] transition hover:border-[#047857]/40 hover:bg-[#E6F4EE]/50 hover:text-[#065F46]"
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
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2 text-xs font-medium text-white hover:bg-[#065F46]"
              >
                立即开始对话
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        )}
      </section>

      {/* Featured Skills & Slash Commands 2-Column Strip */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Featured Skills */}
        <section className="min-w-0 space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Star className="h-4 w-4 shrink-0 text-amber-500" />
              企业精选技能推荐（一键 @ 挂载）
            </h2>
            <span className="text-[11px] text-[#86909C]">{shownFeatured.length} 项精选</span>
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
                  className="shrink-0 rounded-lg border border-[#047857]/40 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#065F46] hover:bg-[#E6F4EE]"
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
              <Slash className="h-4 w-4 shrink-0 text-[#065F46]" />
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
                className="flex flex-col items-start justify-between rounded-xl border border-[#F2F3F5] bg-[#F8FAFC] p-3 text-left transition hover:border-[#047857]/50 hover:bg-[#E6F4EE]/40"
              >
                <span className="rounded bg-[#E6F4EE] px-2 py-0.5 font-mono text-xs font-semibold text-[#065F46]">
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
