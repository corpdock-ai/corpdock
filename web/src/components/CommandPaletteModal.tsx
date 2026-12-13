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
  onJumpResource?: (hit: { kind: string; id: string; meta?: Record<string, any> }) => void
}

export default function CommandPaletteModal({
  open,
  onClose,
  sessions,
  onNavigateDaily,
  onOpenSettings,
  onOpenSession,
  onJumpResource,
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
    const list: CommandEntry[] = [
      { id: 'nav-chat', group: '常用功能', label: '新对话', hint: '直接开始提问或处理文件', icon: MessageSquare, action: () => onNavigateDaily('chat') },
      { id: 'nav-portal', group: '常用功能', label: '应用广场', hint: '常用助手与团队快捷模板', icon: LayoutGrid, action: () => onNavigateDaily('portal') },
      { id: 'nav-kb', group: '常用功能', label: '知识库', hint: '公司资料、规章制度与问答', icon: Database, action: () => onNavigateDaily('knowledge') },
      { id: 'nav-wiki', group: '常用功能', label: '团队文档', hint: '团队协作与项目文档空间', icon: BookOpen, action: () => onNavigateDaily('wiki') },
      { id: 'nav-agents', group: '常用功能', label: '助手管理', hint: '创建配置助手、零密钥蓝图导入导出与版本回滚', icon: Bot, action: () => onNavigateDaily('agents') },
      { id: 'nav-artifacts', group: '常用功能', label: '文件', hint: '表格文档预览、一键入知识库与批量打包下载 ZIP', icon: FileText, action: () => onNavigateDaily('artifacts') },
      { id: 'nav-toolbox', group: '常用功能', label: '工具箱', hint: '业务技能、外部连接、只读 SQL 与常用指令模板库', icon: Wrench, action: () => onNavigateDaily('toolbox') },
      { id: 'nav-auto', group: '常用功能', label: '定时任务', hint: '定时巡检、自动汇报与飞书/钉钉/企微群推送', icon: Clock, action: () => onNavigateDaily('automations') },

      { id: 'set-general', group: '系统设置', label: '常规与我的额度简报', hint: '查看个人月度 AI 额度、三端绑定与侧边栏入口显示', icon: Settings, action: () => onOpenSettings('general') },
      { id: 'set-executive', group: '系统设置', label: '经营驾驶舱', hint: '省钱账单、全员上手指南一页纸、部门对账单与知识盲区雷达', icon: TrendingUp, action: () => onOpenSettings('executive') },
      { id: 'set-models', group: '系统设置', label: '模型管理与多模型擂台', hint: '配置对话/识图/向量模型与多模型同题横向对比', icon: Cpu, action: () => onOpenSettings('models') },
      { id: 'set-vectorstore', group: '系统设置', label: '检索引擎', hint: '知识检索与关联分析设置', icon: Database, action: () => onOpenSettings('vectorstore') },
      { id: 'set-parser', group: '系统设置', label: '文档解析', hint: 'PDF、Word 与图片识别配置', icon: Sparkles, action: () => onOpenSettings('parser') },
      { id: 'set-storage', group: '系统设置', label: '文件存储', hint: '本地存储与云端对象存储配置', icon: HardDrive, action: () => onOpenSettings('storage') },
      { id: 'set-sandbox', group: '系统设置', label: '数据处理环境', hint: '文件与表格处理资源配额', icon: Box, action: () => onOpenSettings('sandbox') },
      { id: 'set-web-search', group: '系统设置', label: '联网搜索', hint: '配置联网搜索引擎', icon: Globe, action: () => onOpenSettings('web_search') },
      { id: 'set-wiki', group: '系统设置', label: '文档引擎', hint: '团队文档自动整理设置', icon: BookOpen, action: () => onOpenSettings('wiki_engine') },
      { id: 'set-channels', group: '系统设置', label: '办公群接入与三端巡检', hint: '飞书、钉钉、企业微信一键连通巡检与网页嵌入', icon: Radio, action: () => onOpenSettings('channels') },
      { id: 'set-api-gw', group: '系统设置', label: 'API 接口', hint: '管理外部系统接入密钥', icon: Code2, action: () => onOpenSettings('api_gateway') },
      { id: 'set-org', group: '系统设置', label: '成员与部门', hint: '新员工入职包、CSV 批量导入、离职一键交接与三端绑定', icon: Users, action: () => onOpenSettings('org') },
      { id: 'set-billing', group: '系统设置', label: '用量、降级与月度报表', hint: '按部门批量调额、80% 自动切经济模型与 A4 月度费用报表 PDF', icon: Coins, action: () => onOpenSettings('billing') },
      { id: 'set-security', group: '系统设置', label: '安全合规、举证包与外链管控', hint: '合规证明 PDF、防篡改举证 ZIP、企业外链管控熔断与机密词库脱敏', icon: ShieldCheck, action: () => onOpenSettings('security') },
      { id: 'set-traces', group: '系统设置', label: '使用记录、固化 FAQ 与审计', hint: '调用追踪、一键固化标准 FAQ 知识与操作审计日志', icon: Activity, action: () => onOpenSettings('traces_audit') },
      { id: 'set-memory', group: '系统设置', label: '个人偏好记忆', hint: '管理助手记住的工作习惯', icon: Brain, action: () => onOpenSettings('memory') },
      { id: 'set-creds', group: '系统设置', label: '密钥管理', hint: '安全托管外部系统访问密钥', icon: KeyRound, action: () => onOpenSettings('credentials') },
      { id: 'set-about', group: '系统设置', label: '系统状态、诊断快照与容灾备份', hint: '健康体检、复制排障快照、零密钥配置备份导出与安全合并导入', icon: Info, action: () => onOpenSettings('about') },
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
  }, [sessions, onNavigateDaily, onOpenSettings, onOpenSession])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return entries
    const staticHits = entries.filter(
      (e) =>
        e.label.toLowerCase().includes(kw) ||
        e.hint.toLowerCase().includes(kw) ||
        e.group.toLowerCase().includes(kw),
    )
    const dynamicHits: CommandEntry[] = liveHits.map((h) => {
      const iconMap: Record<string, any> = {
        session: MessageSquare,
        kb_doc: Database,
        wiki_page: BookOpen,
        agent: Bot,
        skill: Sparkles,
        artifact: FileText,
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
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isAct ? 'text-[#0D9468]' : 'text-[#8E95A2]'}`} />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="shrink-0 truncate text-[11px] text-[#8E95A2]">{item.hint}</span>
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
