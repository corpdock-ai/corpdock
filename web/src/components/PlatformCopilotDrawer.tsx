import { useEffect, useState } from 'react'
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
    subtitle: '支持 HTML/表格分屏边看边改、人工确认卡改参放行、/compact 压缩与无损撤销、/pin 固定规则及规划/确认模式切换。',
    prompts: [
      '帮我总结一下当前知识库里有哪些制度可以查询',
      '对话太长时，如何用 /compact 压缩上下文或用 /pin 固定回答口径？',
      '怎么开启「写入确认」模式并在确认卡里修改参数后放行？',
    ],
    actionLabel: '去逛应用广场',
    actionTarget: { kind: 'nav', id: 'portal' },
  },
  portal: {
    title: '应用广场小助手',
    subtitle: '这里汇总了部门助手、团队共享提示词模板、精选技能与 / 快捷指令。',
    prompts: [
      '根据我们公司的知识库，推荐 3 个最值得启用的部门助手',
      '怎么把部门常用的复盘/写周报提示词发布到应用广场给全组复用？',
    ],
    actionLabel: '查看经营驾驶舱',
    actionTarget: { kind: 'settings', id: 'executive' },
  },
  knowledge: {
    title: '知识库小助手',
    subtitle: '支持制度版本对比回滚、网页一键同步更新、30 日引用热度体检与到期批量复核。',
    prompts: [
      '如何查看哪些制度最常被员工引用、哪些过期文档需要批量复核？',
      '帮我设计一套 50 人公司的知识库目录与部门权限隔离方案',
    ],
    actionLabel: '查看知识盲区雷达',
    actionTarget: { kind: 'settings', id: 'executive' },
  },
  wiki: {
    title: '团队文档小助手',
    subtitle: '帮你把散落的会议纪要、制度和项目资料整理成带双向链接的团队文档。',
    prompts: [
      '帮我起草一份团队新人入职手册 Wiki 目录结构',
      '如何让团队文档的改动同步回知识库并查看历史版本差异？',
    ],
  },
  agents: {
    title: '助手配置小助手',
    subtitle: '支持最大循环轮次、人工确认门控、防死循环守卫、自动上下文压缩阈值、静态前缀预算预估与主备模型自动容灾。',
    prompts: [
      '帮我写一段严谨的「财务报销审核助手」角色指令',
      '如何为高敏助手配置「写入全确认」、循环轮次上限与自动压缩线？',
    ],
  },
  artifacts: {
    title: '文件整理小助手',
    subtitle: '支持 HTML 网页/源码切换预览、表格/Word/PDF/图表分屏查看、一键入知识库与批量打包 ZIP。',
    prompts: [
      '怎么让助手直接输出带图表的 Excel 或单文件 HTML 汇报页并分屏边看边改？',
    ],
  },
  automations: {
    title: '定时任务小助手',
    subtitle: '支持一键克隆任务、运行成功率与 P95 耗时分析、CSV 导出与飞书/钉钉/企微群推送。',
    prompts: [
      '帮我写一个每周五下午 5 点自动汇总项目进展的定时任务提示词',
    ],
  },
  toolbox: {
    title: '工具箱小助手',
    subtitle: '支持标准 SKILL.md 技能包安全扫描、导出全员技能手册、只读 SQL 工作台与 MCP 连接器。',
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

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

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
