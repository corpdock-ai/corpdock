import { useEffect, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Database,
  MessageSquare,
  Radio,
  Sparkles,
  X,
} from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  onNavigate?: (nav: 'chat' | 'knowledge' | 'agents') => void
}

const STEPS = [
  {
    icon: Sparkles,
    badge: '1 / 4 · 欢迎使用',
    title: '欢迎来到企坞 CorpDock',
    desc: '这是专为团队打造的私有 AI 办公工作台：既能在网页里直接提问处理文件，也能无缝融入飞书、钉钉与企业微信群。',
    tips: [
      '所有公司文档与对话记录留在企业自己的服务器，不外泄',
      '按部门权限自动隔离，财务、销售、研发各看各的资料',
      '支持随时按 ⌘K / Ctrl+K 搜索任意文档、对话与功能',
    ],
  },
  {
    icon: MessageSquare,
    badge: '2 / 4 · 高效对话',
    title: '提问、粘贴截图、@ 资料与 / 指令',
    desc: '在对话输入框里，你可以直接拖入表格或 PDF、按 Cmd+V 粘贴截图，还能用 @ 精准指定要查的知识库，或输入 / 呼出团队常用模板。',
    tips: [
      '点击「🌐 联网」开关可自由控制是否联网查找最新信息',
      '三档思考模式（快速 / 自动 / 深度）按任务复杂程度随心切换',
      '生成的 Excel、Word、PDF 与图片均可弹窗在线预览或一键下载',
    ],
  },
  {
    icon: Database,
    badge: '3 / 4 · 知识库与团队文档',
    title: '把散落文档变成随问随答的企业大脑',
    desc: '在「知识库」上传制度、合同模板、产品手册与常见问题后，助手回答时会自动标注「参考来源」，点击即可核对原文。',
    tips: [
      '支持为常用知识库加星标收藏，快速筛选全公司与部门专属库',
      '支持「图片画廊」集中浏览 PDF/Word 中提取的图表与插图',
      '可将零散文档一键整理成可协作、可回溯版本的「团队文档」',
    ],
  },
  {
    icon: Radio,
    badge: '4 / 4 · 部门助手与三端融合',
    title: '一句话创建专属助手，分发到办公群',
    desc: '在「助手管理」里用一句话就能让 AI 帮你配好财务、销售、人事专属助手，设置可见部门与预算上限，同步启用飞书、钉钉与企微。',
    tips: [
      '涉及修改外部系统的高危操作会自动暂停，等待主管点同意才执行',
      '右上角 🔔 通知中心集中提醒待审批操作、定时任务与资料更新',
      '员工离职停用后，三端权限立即同步失效',
    ],
  },
]

export default function OnboardingTourModal({ open, onClose, onNavigate }: Props) {
  const [step, setStep] = useState(0)

  useEffect(() => {
    if (!open) return
    setStep(0)
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [open, onClose])

  if (!open) return null
  const cur = STEPS[step]
  const Icon = cur.icon
  const isLast = step === STEPS.length - 1

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
              <Icon className="h-4 w-4" />
            </span>
            <span className="text-xs font-medium text-[#0B7A56]">{cur.badge}</span>
          </div>
          <button
            type="button"
            aria-label="关闭新手指引"
            onClick={onClose}
            className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div>
            <h3 className="text-base font-semibold text-[#18181B]">{cur.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#52525B]">{cur.desc}</p>
          </div>

          <div className="space-y-2 rounded-xl border border-black/[0.06] bg-[#F8F9FA] p-4">
            {cur.tips.map((tip, i) => (
              <div key={i} className="flex items-start gap-2 text-xs text-[#27272A]">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                <span className="leading-relaxed">{tip}</span>
              </div>
            ))}
          </div>

          {/* Step progress dots */}
          <div className="flex items-center justify-center gap-1.5 pt-1">
            {STEPS.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`第 ${i + 1} 步`}
                onClick={() => setStep(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? 'w-6 bg-[#0D9468]' : 'w-1.5 bg-black/[0.14] hover:bg-black/[0.25]'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[#8E95A2] hover:text-[#18181B]"
          >
            跳过引导
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="rounded-lg border border-black/[0.1] bg-white px-3.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
              >
                上一步
              </button>
            )}
            {isLast ? (
              <div className="flex items-center gap-2">
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onNavigate('knowledge')
                    }}
                    className="rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-3.5 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#DFF0E8]"
                  >
                    去逛知识库
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onNavigate?.('chat')
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57]"
                >
                  开始使用
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57]"
              >
                下一步
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
