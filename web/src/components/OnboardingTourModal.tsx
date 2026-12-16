import { useEffect, useState } from 'react'
import { Button, Modal, Space, Steps, Tag } from 'antd'
import {
  ArrowRight,
  CheckCircle2,
  Database,
  MessageSquare,
  Radio,
  Sparkles,
} from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  onNavigate?: (nav: 'chat' | 'knowledge' | 'agents') => void
}

const STEPS = [
  {
    icon: Sparkles,
    shortTitle: '欢迎',
    badge: '1 / 4 · 欢迎使用',
    title: '欢迎来到企坞 CorpDock',
    desc: '专为 100 人以下成长型企业打造的开源 AI 办公工作台：支持网页端深度协作，并原生免公网 IP 接入飞书、钉钉与企业微信群。',
    tips: [
      '全部制度文档、沙箱产物与对话记录均留在企业私有服务器，不外泄',
      '按部门权限自动硬隔离，财务、销售、研发各看各的资料与常用话术',
      '随时按 ⌘K / Ctrl+K 全局快搜知识库、团队文档、对话、助手与话术库',
    ],
  },
  {
    icon: MessageSquare,
    shortTitle: '对话画布',
    badge: '2 / 4 · 高效对话与分屏画布',
    title: '拖入文件、分屏审阅产物、就地编辑重发',
    desc: '在对话工作台可直接拖入 Excel/PDF 或粘贴截图，用 @ 指定知识库、/ 唤起团队指令，生成的图表与报表支持在右侧「分屏画布」对照查看。',
    tips: [
      '支持随时编辑历史提问重发、一键切换其他大模型重试，实时展示本次 Token 与积分消耗',
      '右侧能力抽屉可查看并一键清理当前会话的 Docker 隔离沙箱文件',
      '满意的问答可一键归档入库或生成带防泄密脱敏与企业白标的只读分享链接',
    ],
  },
  {
    icon: Database,
    shortTitle: '知识治理',
    badge: '3 / 4 · 企业知识库与制度治理',
    title: '可溯源、可比对版本、到期自动提醒的企业大脑',
    desc: '上传制度、合同与产品手册后，助手回答自动标注引用原文；支持在线修订制度、LCS 逐行差异对比、一键回滚与复审到期预警。',
    tips: [
      '内置 30 天引用热度与零命中冷门文档分析，帮管理员持续打磨知识质量',
      '支持网址直采与一键刷新外部网页文档，自动同步最新变更',
      '可将零散文档整理为带双向链接图谱与离线手册导出的「团队文档」',
    ],
  },
  {
    icon: Radio,
    shortTitle: '三端治理',
    badge: '4 / 4 · 三端融合与可控省钱治理',
    title: '部门助手、高危审批卡片与额度自助闭环',
    desc: '用一句话即可生成部门专属助手并配置灰度发布流量，同步下发至飞书/钉钉/企微群，全员积分与安全合规尽在掌握。',
    tips: [
      '涉及写入外部系统的高危工具自动暂停，推送管理员卡片点「批准」才执行',
      '员工额度不足可在「常规设置」一键申请提额，主管批准后月度预算自动到账',
      '员工离职一键停用或强制下线后，全端会话与 API 权限毫秒级即时失效',
    ],
  },
]

export default function OnboardingTourModal({ open, onClose, onNavigate }: Props) {
  const [step, setStep] = useState(0)

  useEffect(() => {
    if (!open) return
    setStep(0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setStep((s) => Math.min(STEPS.length - 1, s + 1))
      else if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const cur = STEPS[step]
  const Icon = cur.icon
  const isLast = step === STEPS.length - 1

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      centered
      width={560}
      title={
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
            <Icon className="h-4 w-4" />
          </span>
          <Tag color="success" variant="filled" className="m-0 text-xs font-medium">
            {cur.badge}
          </Tag>
        </div>
      }
    >
      <div className="mt-3 space-y-5">
        <Steps
          size="small"
          current={step}
          onChange={(idx) => setStep(idx)}
          items={STEPS.map((s) => ({ title: s.shortTitle }))}
        />

        <div className="space-y-3">
          <div>
            <h3 className="m-0 text-[16px] font-semibold text-[#1F2329]">{cur.title}</h3>
            <p className="mt-1.5 mb-0 text-xs leading-relaxed text-[#646A73]">{cur.desc}</p>
          </div>

          <div className="space-y-2.5 rounded-2xl bg-[#F7F8FA] p-5">
            {cur.tips.map((tip, i) => (
              <div key={i} className="flex items-start gap-2 text-xs text-[#27272A]">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                <span className="leading-relaxed">{tip}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#EAECEF] pt-4">
          <Button type="text" size="small" onClick={onClose} className="text-[#86909C]">
            跳过引导
          </Button>
          <Space size={8}>
            {step > 0 && <Button onClick={() => setStep((s) => s - 1)}>上一步</Button>}
            {isLast ? (
              <>
                {onNavigate && (
                  <Button
                    onClick={() => {
                      onClose()
                      onNavigate('knowledge')
                    }}
                  >
                    去逛知识库
                  </Button>
                )}
                <Button
                  type="primary"
                  icon={<ArrowRight className="h-3.5 w-3.5" />}
                  iconPlacement="end"
                  onClick={() => {
                    onClose()
                    onNavigate?.('chat')
                  }}
                >
                  开始使用
                </Button>
              </>
            ) : (
              <Button
                type="primary"
                icon={<ArrowRight className="h-3.5 w-3.5" />}
                iconPlacement="end"
                onClick={() => setStep((s) => s + 1)}
              >
                下一步
              </Button>
            )}
          </Space>
        </div>
      </div>
    </Modal>
  )
}
