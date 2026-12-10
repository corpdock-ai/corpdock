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
}

export default function CommandPaletteModal({
  open,
  onClose,
  sessions,
  onNavigateDaily,
  onOpenSettings,
  onOpenSession,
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
      { id: 'nav-chat', group: '日常工作区', label: '新建对话', hint: '直接开始 AI 自主任务', icon: MessageSquare, action: () => onNavigateDaily('chat') },
      { id: 'nav-portal', group: '日常工作区', label: '员工应用广场', hint: '一键启动已发布智能体与精选技能', icon: LayoutGrid, action: () => onNavigateDaily('portal') },
      { id: 'nav-kb', group: '日常工作区', label: '知识库与图谱', hint: '文档 RAG、FAQ、2-Hop GraphRAG', icon: Database, action: () => onNavigateDaily('knowledge') },
      { id: 'nav-wiki', group: '日常工作区', label: '企业 Living Wiki', hint: '知识库活文档 + 私有代码仓 DeepWiki', icon: BookOpen, action: () => onNavigateDaily('wiki') },
      { id: 'nav-agents', group: '日常工作区', label: '智能体管理', hint: '创建、版本灰度与发布范围', icon: Bot, action: () => onNavigateDaily('agents') },
      { id: 'nav-artifacts', group: '日常工作区', label: '产物文件中心', hint: '沙箱交付 Excel / HTML / PDF', icon: FileText, action: () => onNavigateDaily('artifacts') },
      { id: 'nav-toolbox', group: '日常工作区', label: '工具箱（技能 / MCP / 指令）', hint: 'Skills 2.0、MCP 连接器、/ 指令', icon: Wrench, action: () => onNavigateDaily('toolbox') },
      { id: 'nav-auto', group: '日常工作区', label: '自动化任务', hint: '定时巡检与签名 Webhook', icon: Clock, action: () => onNavigateDaily('automations') },

      { id: 'set-general', group: '系统设置（⌘,）', label: '常规设置与模块显示开关', hint: '自定义侧边栏显示哪些模块', icon: Settings, action: () => onOpenSettings('general') },
      { id: 'set-models', group: '系统设置（⌘,）', label: '模型管理', hint: '对话 / Embedding / ReRank / 视觉 / 语音', icon: Cpu, action: () => onOpenSettings('models') },
      { id: 'set-vectorstore', group: '系统设置（⌘,）', label: '检索与图谱引擎', hint: 'PostgreSQL 17 · pgvector + 2-Hop GraphRAG', icon: Database, action: () => onOpenSettings('vectorstore') },
      { id: 'set-parser', group: '系统设置（⌘,）', label: '解析引擎', hint: '8 引擎矩阵：DocReader / OpenDataLoader / MinerU / PaddleOCR-VL', icon: Sparkles, action: () => onOpenSettings('parser') },
      { id: 'set-storage', group: '系统设置（⌘,）', label: '存储引擎', hint: 'RustFS 本地 S3 · 对象桶与云迁移', icon: HardDrive, action: () => onOpenSettings('storage') },
      { id: 'set-sandbox', group: '系统设置（⌘,）', label: '沙箱配置', hint: 'Docker 断网沙箱 + 离线 Semble', icon: Box, action: () => onOpenSettings('sandbox') },
      { id: 'set-web-search', group: '系统设置（⌘,）', label: '网络搜索', hint: 'DuckDuckGo / 博查 / Tavily / Brave / SearXNG', icon: Globe, action: () => onOpenSettings('web_search') },
      { id: 'set-wiki', group: '系统设置（⌘,）', label: 'Wiki 引擎', hint: 'CorpDock 双源 Living Wiki 与 Mermaid', icon: BookOpen, action: () => onOpenSettings('wiki_engine') },
      { id: 'set-channels', group: '系统设置（⌘,）', label: 'IM 接入与网页嵌入', hint: '飞书 / 钉钉 / 企业微信 / Embed', icon: Radio, action: () => onOpenSettings('channels') },
      { id: 'set-api-gw', group: '系统设置（⌘,）', label: 'API 集成（OpenAI 兼容网关）', hint: '签发/吊销 cd_sk_ 密钥对接 Dify / Cursor / n8n', icon: Code2, action: () => onOpenSettings('api_gateway') },
      { id: 'set-org', group: '系统设置（⌘,）', label: '组织与三端账号', hint: '部门 RBAC、PBKDF2 密码与离职秒停', icon: Users, action: () => onOpenSettings('org') },
      { id: 'set-billing', group: '系统设置（⌘,）', label: '计费与企业积分', hint: '主积分池、部门核算与月度额度熔断', icon: Coins, action: () => onOpenSettings('billing') },
      { id: 'set-security', group: '系统设置（⌘,）', label: '安全中心与权限策略', hint: 'DLP 脱敏 / 高危拦截 / 权限查询', icon: ShieldCheck, action: () => onOpenSettings('security') },
      { id: 'set-traces', group: '系统设置（⌘,）', label: '对话追踪与审计瀑布流', hint: '排查工具耗时、渠道调用链与导出诊断包', icon: Activity, action: () => onOpenSettings('traces_audit') },
      { id: 'set-memory', group: '系统设置（⌘,）', label: '我的长期记忆', hint: '管理个性化记忆导入导出', icon: Brain, action: () => onOpenSettings('memory') },
      { id: 'set-creds', group: '系统设置（⌘,）', label: '凭据保险库', hint: 'AES-256-GCM 托管第三方密钥与 Token', icon: KeyRound, action: () => onOpenSettings('credentials') },
      { id: 'set-about', group: '系统设置（⌘,）', label: '版本、安全体检与 Prometheus /metrics', hint: '生产就绪度评分、PG17 索引与一键灾备', icon: Info, action: () => onOpenSettings('about') },
    ]

    for (const s of sessions.slice(0, 6)) {
      list.push({
        id: `sess-${s.id}`,
        group: '最近对话',
        label: s.title || s.id,
        hint: `${s.channel || 'web'} · 点击恢复上下文`,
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
  }, [entries, liveHits, q, onNavigateDaily, onOpenSession])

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
            placeholder="实时检索文档、Wiki、历史会话、技能、产物、设置或页面..."
            className="flex-1 bg-transparent text-sm text-[#1D2129] outline-none placeholder:text-[#86909C]"
          />
          {searching ? (
            <span className="text-[10px] text-[#047857]">检索中...</span>
          ) : liveMs !== null && q.trim() ? (
            <span className="rounded bg-[#E6F4EE] px-1.5 py-0.5 font-mono text-[10px] text-[#065F46]">
              {liveHits.length} 命中 · {liveMs}ms
            </span>
          ) : null}
          <kbd className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-1.5 py-0.5 font-mono text-[10px] text-[#86909C]">
            ESC
          </kbd>
        </div>
        <div className="max-h-[420px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#86909C]">未匹配到相关命令或页面</div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const isAct = idx === activeIdx
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-[#86909C]">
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
                      isAct ? 'bg-[#E6F4EE] text-[#065F46]' : 'text-[#1D2129] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isAct ? 'text-[#047857]' : 'text-[#86909C]'}`} />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="shrink-0 truncate text-[11px] text-[#86909C]">{item.hint}</span>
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
