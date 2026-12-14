import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  BookOpen,
  Bot,
  Box,
  Brain,
  Clock,
  Code2,
  Coins,
  Cpu,
  Database,
  FileText,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  LayoutGrid,
  MessageSquare,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wrench,
} from 'lucide-react'
import { SessionItem, apiJSON } from '../lib/api'
import { rankCommandItems } from '../lib/commandRank'

interface LiveGlobalHit {
  kind: 'session' | 'kb_doc' | 'wiki_page' | 'agent' | 'skill' | 'artifact' | string
  group: string
  id: string
  label: string
  hint: string
  meta?: Record<string, any>
}

export interface CommandEntry {
  id: string
  group: string
  label: string
  hint: string
  icon: any
  action: () => void
}

interface Props {
  open: boolean
  onClose: () => void
  sessions: SessionItem[]
  onNavigateDaily: (id: string) => void
  onOpenSettings: (section: string) => void
  onOpenSession: (session: SessionItem) => void
  onOpenApprovals?: () => void
  onJumpResource?: (hit: { kind: string; id: string; meta?: Record<string, any> }) => void
  currentUserRole?: string
}

export default function CommandPaletteModal({
  open,
  onClose,
  sessions,
  onNavigateDaily,
  onOpenSettings,
  onOpenSession,
  onOpenApprovals,
  onJumpResource,
  currentUserRole,
}: Props) {
  const [q, setQ] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [liveHits, setLiveHits] = useState<LiveGlobalHit[]>([])
  const [liveMs, setLiveMs] = useState<number | null>(null)
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const activeItemRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const kw = q.trim()
    if (!kw) {
      setLiveHits([])
      setLiveMs(null)
      setSearching(false)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      setSearching(true)
      apiJSON<{ items: LiveGlobalHit[]; elapsed_ms?: number }>(`/api/v1/search/global?q=${encodeURIComponent(kw)}`)
        .then((res) => {
          if (cancelled) return
          setLiveHits(res.items || [])
          setLiveMs(typeof res.elapsed_ms === 'number' ? res.elapsed_ms : null)
        })
        .catch(() => {
          if (!cancelled) setLiveHits([])
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 160)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, q])

  const entries = useMemo<CommandEntry[]>(() => {
    const isSuperAdmin = !currentUserRole || currentUserRole === 'super_admin'
    const isDeptOrSuper = isSuperAdmin || currentUserRole === 'dept_admin'
    const list: CommandEntry[] = [
      { id: 'nav-chat', group: '常用功能', label: '新对话', hint: '分屏预览与边看边改、人工确认卡改参放行、/compact 压缩、/uncompact 撤销、/pin 固定规则、/plan 与 /ask 模式', icon: MessageSquare, action: () => onNavigateDaily('chat') },
      { id: 'nav-portal', group: '常用功能', label: '应用广场', hint: '常用助手与团队快捷模板', icon: LayoutGrid, action: () => onNavigateDaily('portal') },
      { id: 'nav-kb', group: '常用功能', label: '知识库与权限矩阵', hint: '公司资料、知识库×部门 RBAC 权限矩阵 CSV、历史版本回滚与网页一键同步', icon: Database, action: () => onNavigateDaily('knowledge') },
      { id: 'nav-wiki', group: '常用功能', label: '团队文档', hint: '团队协作文档、双链图谱与质量巡检 CSV 导出', icon: BookOpen, action: () => onNavigateDaily('wiki') },
      { id: 'nav-agents', group: '常用功能', label: '助手管理', hint: '运行与上下文策略（最大轮次/人工确认/循环守卫/自动压缩）、运行健康大盘与评测回归', icon: Bot, action: () => onNavigateDaily('agents') },
      ...(onOpenApprovals
        ? [{ id: 'nav-approvals', group: '常用功能', label: '待审批与人工确认队列', hint: '处理写入操作/技能确认/MCP 审批，支持修改参数后放行与全局开关策略', icon: ShieldCheck, action: onOpenApprovals }]
        : []),
      { id: 'nav-artifacts', group: '常用功能', label: '文件', hint: '表格文档分屏预览、一键入知识库与批量打包下载 ZIP', icon: FileText, action: () => onNavigateDaily('artifacts') },
      { id: 'nav-toolbox', group: '常用功能', label: '工具箱（技能/连接器巡检）', hint: '技能全量安全复扫、MCP 连接器批量健康巡检、只读 SQL 与团队指令模板', icon: Wrench, action: () => onNavigateDaily('toolbox') },
      { id: 'nav-auto', group: '常用功能', label: '定时任务', hint: '调度健康遥测、下次执行预览、任务克隆与飞书/钉钉/企微群推送', icon: Clock, action: () => onNavigateDaily('automations') },

      { id: 'set-general', group: '系统设置', label: '常规、品牌定制与我的额度', hint: '企业品牌名称/主色调定制、退出所有设备、个人月度额度与三端绑定', icon: Settings, action: () => onOpenSettings('general') },
      ...(isDeptOrSuper ? [
        { id: 'set-executive', group: '系统设置', label: '经营驾驶舱', hint: '积分消耗大盘、全员上手指南一页纸、部门积分对账与知识盲区雷达', icon: TrendingUp, action: () => onOpenSettings('executive') },
      ] : []),
      ...(isSuperAdmin ? [
        { id: 'set-models', group: '系统设置', label: '模型管理、容灾与成本估算', hint: '对话主备容灾雷达、5~100 人团队成本估算器与多模型同题擂台', icon: Cpu, action: () => onOpenSettings('models') },
        { id: 'set-vectorstore', group: '系统设置', label: '检索引擎', hint: '知识检索与关联分析设置', icon: Database, action: () => onOpenSettings('vectorstore') },
        { id: 'set-parser', group: '系统设置', label: '文档解析', hint: 'PDF、Word 与图片识别配置', icon: Sparkles, action: () => onOpenSettings('parser') },
        { id: 'set-storage', group: '系统设置', label: '文件存储', hint: '本地存储与云端对象存储配置', icon: HardDrive, action: () => onOpenSettings('storage') },
        { id: 'set-sandbox', group: '系统设置', label: '数据处理环境', hint: '文件与表格处理资源配额及沙箱隔离策略', icon: Box, action: () => onOpenSettings('sandbox') },
        { id: 'set-web-search', group: '系统设置', label: '联网搜索', hint: '配置联网搜索引擎', icon: Globe, action: () => onOpenSettings('web_search') },
        { id: 'set-wiki', group: '系统设置', label: '文档引擎', hint: '团队文档自动整理设置', icon: BookOpen, action: () => onOpenSettings('wiki_engine') },
      ] : []),
      ...(isDeptOrSuper ? [
        { id: 'set-channels', group: '系统设置', label: '办公群接入与免公网长连接', hint: '飞书 WS / 钉钉 Stream 免公网长连接启停、企微回调巡检与网页嵌入', icon: Radio, action: () => onOpenSettings('channels') },
      ] : []),
      ...(isSuperAdmin ? [
        { id: 'set-api-gw', group: '系统设置', label: 'API 接口与密钥到期预警', hint: '管理外部系统接入密钥与 14 天密钥到期预警', icon: Code2, action: () => onOpenSettings('api_gateway') },
      ] : []),
      ...(isDeptOrSuper ? [
        { id: 'set-org', group: '系统设置', label: '成员、部门水位与批量调岗', hint: '部门额度水位卡、花名册 CSV、批量调岗、强制踢下线与入离职一键包', icon: Users, action: () => onOpenSettings('org') },
        { id: 'set-billing', group: '系统设置', label: '用量、降级与月度积分预测', hint: '按部门调额、80% 自动切经济模型、A4 积分报表 PDF 与月度预测简报', icon: Coins, action: () => onOpenSettings('billing') },
        { id: 'set-security', group: '系统设置', label: '安全合规、DLP 预设与外链管控', hint: '合规证明 PDF、举证 ZIP、审批导出、行业 DLP 预设包与外链熔断', icon: ShieldCheck, action: () => onOpenSettings('security') },
        { id: 'set-traces', group: '系统设置', label: '使用记录、安全风控雷达与审计', hint: '调用追踪（人工确认 / 子专家 / 上下文压缩 / KV 缓存筛选）、7 日安全雷达、审计留存与固化 FAQ', icon: Activity, action: () => onOpenSettings('traces_audit') },
      ] : []),
      { id: 'set-memory', group: '系统设置', label: '个人偏好记忆', hint: '搜索并导出个人长期记忆 Markdown', icon: Brain, action: () => onOpenSettings('memory') },
      ...(isSuperAdmin ? [
        { id: 'set-creds', group: '系统设置', label: '密钥管理与 90 天轮换雷达', hint: '安全托管外部系统访问密钥与 90 天密钥轮换提醒', icon: KeyRound, action: () => onOpenSettings('credentials') },
      ] : []),
      { id: 'set-about', group: '系统设置', label: '实时遥测、6 维就绪度与配置快照', hint: '6 维企业生产就绪度评分、零 Grafana 性能遥测、排障快照与零密钥配置备份', icon: Info, action: () => onOpenSettings('about') },
    ]

    for (const s of sessions.slice(0, 6)) {
      list.push({
        id: `sess-${s.id}`,
        group: '最近对话',
        label: s.title || '新对话',
        hint: '继续对话',
        icon: MessageSquare,
        action: () => onOpenSession(s),
      })
    }
    return list
  }, [sessions, onNavigateDaily, onOpenSettings, onOpenSession, onOpenApprovals, currentUserRole])

  const filtered = useMemo(() => {
    const kw = q.trim()
    if (!kw) return entries
    const staticHits = rankCommandItems(entries, kw)
    const dynamicHits: CommandEntry[] = liveHits.map((h) => {
      const iconMap: Record<string, any> = {
        session: MessageSquare,
        kb_doc: Database,
        wiki_page: BookOpen,
        agent: Bot,
        skill: Sparkles,
        artifact: FileText,
        prompt_preset: Sparkles,
      }
      return {
        id: `live-${h.kind}-${h.id}`,
        group: `实时命中 · ${h.group}`,
        label: h.label,
        hint: h.hint,
        icon: iconMap[h.kind] || Search,
        action: () => {
          if (h.kind === 'session') {
            onOpenSession({
              id: String(h.meta?.session_id || h.id),
              agent_id: String(h.meta?.agent_id || ''),
              agent_name: '',
              user_id: '',
              channel: String(h.meta?.channel || 'web'),
              title: h.label,
              status: 'active',
              created_at: '',
              updated_at: '',
            })
          } else if (onJumpResource) {
            onJumpResource({ kind: h.kind, id: h.id, meta: h.meta })
          } else if (h.kind === 'kb_doc') {
            onNavigateDaily('knowledge')
          } else if (h.kind === 'wiki_page') {
            onNavigateDaily('wiki')
          } else if (h.kind === 'agent') {
            onNavigateDaily('agents')
          } else if (h.kind === 'skill') {
            onNavigateDaily('toolbox')
          } else if (h.kind === 'artifact') {
            onNavigateDaily('artifacts')
          }
        },
      }
    })
    return [...dynamicHits, ...staticHits]
  }, [entries, liveHits, q, onNavigateDaily, onOpenSession, onJumpResource])

  useEffect(() => {
    if (open) {
      setQ('')
      setActiveIdx(0)
      setTimeout(() => inputRef.current?.focus(), 30)
      const onGlobalKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') onClose()
      }
      window.addEventListener('keydown', onGlobalKey)
      return () => window.removeEventListener('keydown', onGlobalKey)
    }
  }, [open, onClose])

  useEffect(() => {
    setActiveIdx(0)
  }, [q])

  useEffect(() => {
    if (open) {
      activeItemRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIdx, open])

  if (!open) return null

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault()
      filtered[activeIdx].action()
      onClose()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-[92vw] max-w-[580px] overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b border-[#F2F3F5] px-4 py-3">
          <Search className="h-4 w-4 text-[#86909C]" />
          <input
            id="cmd-palette-search"
            name="command_search"
            aria-label="快捷命令与全局检索"
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索对话、文档、文件、应用或设置..."
            className="flex-1 bg-transparent text-sm text-[#18181B] outline-none placeholder:text-[#A1A1AA]"
          />
          {searching ? (
            <span className="text-[11px] text-[#0D9468]">搜索中...</span>
          ) : liveMs !== null && q.trim() ? (
            <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10.5px] text-[#0B7A56]">
              找到 {liveHits.length} 条
            </span>
          ) : null}
          <kbd className="rounded border border-black/[0.08] bg-[#F8F9FA] px-1.5 py-0.5 font-mono text-[10px] text-[#8E95A2]">
            ESC
          </kbd>
        </div>
        <div className="max-h-[420px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8E95A2]">没有找到相关内容</div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const isAct = idx === activeIdx
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-medium text-[#8E95A2]">
                      {item.group}
                    </div>
                  )}
                  <button
                    ref={isAct ? activeItemRef : null}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      item.action()
                      onClose()
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      isAct ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#18181B] hover:bg-[#F4F5F7]'
                    }`}
                  >
                    <span className="flex min-w-0 shrink-0 max-w-[46%] items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isAct ? 'text-[#0D9468]' : 'text-[#8E95A2]'}`} />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[#8E95A2]">{item.hint}</span>
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
