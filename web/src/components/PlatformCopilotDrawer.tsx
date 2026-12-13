import { useState } from 'react'
import { ArrowRight, Sparkles, X } from 'lucide-react'
import { AgentEvent, KBItem, SkillItem } from '../lib/api'
import AgentChatPanel from './AgentChatPanel'

interface Props {
  open: boolean
  currentNav: string
  kbs: KBItem[]
  skills: SkillItem[]
  currentUserRole?: string
  onClose: () => void
  onNavigateDaily: (nav: string) => void
  onOpenSettings: (section: string) => void
}

const CONTEXT_GUIDE: Record<
  string,
  { title: string; subtitle: string; prompts: string[]; actionLabel?: string; actionTarget?: { kind: 'nav' | 'settings'; id: string } }
> = {
  chat: {
    title: '对话小助手',
    subtitle: '随时问我如何高效提问、使用 @ 引用资料或整理表格报告。',
    prompts: [
      '帮我总结一下当前知识库里有哪些制度可以查询',
      '帮我列一份本周工作汇报大纲',
    ],
    actionLabel: '去逛应用广场',
    actionTarget: { kind: 'nav', id: 'portal' },
  },
  portal: {
    title: '应用广场小助手',
    subtitle: '我可以帮你挑选最合适的部门助手，或快速查看本月企业省钱账单。',
    prompts: [
      '根据我们公司的知识库，推荐 3 个最值得启用的部门助手',
      '怎么把常用提问保存成团队都能用的 / 快捷指令？',
    ],
    actionLabel: '查看经营驾驶舱',
    actionTarget: { kind: 'settings', id: 'executive' },
  },
  knowledge: {
    title: '知识库小助手',
    subtitle: '帮你规划知识库分类、整理零散资料并发现员工常问的知识盲区。',
    prompts: [
      '文档库和常见问题库，我应该怎么分工搭配？',
      '帮我设计一套 50 人公司的知识库目录与部门权限方案',
    ],
    actionLabel: '查看知识盲区雷达',
    actionTarget: { kind: 'settings', id: 'executive' },
  },
  wiki: {
    title: '团队文档小助手',
    subtitle: '帮你把散落的会议纪要、制度和项目资料整理成互相关联的团队文档。',
    prompts: [
      '帮我起草一份团队新人入职手册 Wiki 目录结构',
      '如何让团队文档的改动同步回知识库？',
    ],
  },
  agents: {
    title: '助手配置小助手',
    subtitle: '告诉我这个助手服务哪个部门，我帮你润色角色指令、挑选知识库和开场问题。',
    prompts: [
      '帮我写一段严谨的「财务报销审核助手」角色指令',
      '给销售团队的助手配哪些工具最安全实用？',
    ],
  },
  artifacts: {
    title: '文件整理小助手',
    subtitle: '帮你解读生成的表格、汇总报告要点或继续修改交付物。',
    prompts: [
      '怎么让助手直接输出带图表的 Excel 月度汇总报表？',
    ],
  },
  automations: {
    title: '定时任务小助手',
    subtitle: '帮你设计日报、周报、预算巡检等自动定时推送任务。',
    prompts: [
      '帮我写一个每周五下午 5 点自动汇总项目进展的定时任务提示词',
    ],
  },
  toolbox: {
    title: '工具箱小助手',
    subtitle: '协助你编写标准业务技能包、规划外部连接审批规则与常用指令。',
    prompts: [
      '帮我写一个「合同条款风控审查」标准业务技能（SKILL.md）草稿',
    ],
  },
}

export default function PlatformCopilotDrawer({
  open,
  currentNav,
  kbs,
  skills,
  currentUserRole,
  onClose,
  onNavigateDaily,
  onOpenSettings,
}: Props) {
  const [sessionId, setSessionId] = useState('')
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prefill, setPrefill] = useState('')

  if (!open) return null
  const guide = CONTEXT_GUIDE[currentNav] || CONTEXT_GUIDE.chat
  const isAdmin = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'

  return (
    <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[400px] flex-col border-l border-black/[0.08] bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <div className="text-[13px] font-semibold text-[#18181B]">企坞小助手 · {guide.title}</div>
            <div className="text-[10.5px] text-[#8E95A2]">结合当前页面随时为你答疑</div>
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭企坞小助手"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Contextual page helper strip */}
      <div className="space-y-2 border-b border-black/[0.06] bg-[#F8F9FA] px-4 py-3 text-xs">
        <p className="leading-relaxed text-[#52525B]">{guide.subtitle}</p>
        <div className="flex flex-wrap gap-1.5">
          {guide.prompts.map((p, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setPrefill(p)}
              className="rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-left text-[11px] text-[#27272A] transition hover:border-[#0D9468]/50 hover:text-[#0B7A56]"
            >
              {p}
            </button>
          ))}
        </div>
        {guide.actionLabel &&
          guide.actionTarget &&
          (guide.actionTarget.kind !== 'settings' || isAdmin) && (
            <button
              type="button"
              onClick={() => {
                onClose()
                if (guide.actionTarget!.kind === 'settings') onOpenSettings(guide.actionTarget!.id)
                else onNavigateDaily(guide.actionTarget!.id)
              }}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0B7A56] hover:underline"
            >
              {guide.actionLabel}
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
      </div>

      {/* Live Compact Chat inside Copilot Drawer */}
      <div className="min-h-0 flex-1">
        <AgentChatPanel
          compact
          sessionId={sessionId}
          onSessionChange={setSessionId}
          events={events}
          onEventsChange={setEvents}
          kbs={kbs}
          skills={skills}
          currentUserRole={currentUserRole}
          prefillPrompt={prefill}
          onConsumedPrefill={() => setPrefill('')}
        />
      </div>
    </aside>
  )
}
