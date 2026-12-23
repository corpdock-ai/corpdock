import { useI18n } from '../i18n/I18nProvider'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Empty, Input, Modal, Spin, Tag } from 'antd'
import type { InputRef } from 'antd'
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
  aliases?: string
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
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [result, setResult] = useState<{ query: string; items: LiveGlobalHit[]; failed?: boolean }>()
  const query = q.trim()
  const current = result?.query === query ? result : undefined
  const searching = !!query && !current
  const inputRef = useRef<InputRef | null>(null)
  const activeItemRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open || !query) {
      setResult(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const res = await apiJSON<{ items: LiveGlobalHit[] }>(`/api/v1/search/global?q=${encodeURIComponent(query)}`, { signal })
        if (!signal.aborted) setResult({ query, items: res.items || [] })
      } catch {
        if (!signal.aborted) setResult({ query, items: [], failed: true })
      }
    }, 160)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [open, query])

  const entries = useMemo<CommandEntry[]>(() => {
    const isSuperAdmin = !currentUserRole || currentUserRole === 'super_admin'
    const isDeptOrSuper = isSuperAdmin || currentUserRole === 'dept_admin'
    const list: CommandEntry[] = [
      { id: 'nav-chat', group: t('palette.daily'), label: t('palette.nav-chat'), hint: t('palette.nav-chat-hint'), aliases: '新对话 分屏预览与边看边改、人工确认卡改参放行、/compact 压缩、/uncompact 撤销、/pin 固定规则、/plan 与 /ask 模式', icon: MessageSquare, action: () => onNavigateDaily('chat') },
      { id: 'nav-portal', group: t('palette.daily'), label: t('palette.nav-portal'), hint: t('palette.nav-portal-hint'), aliases: '应用广场 常用助手与团队快捷模板', icon: LayoutGrid, action: () => onNavigateDaily('portal') },
      { id: 'nav-kb', group: t('palette.daily'), label: t('palette.nav-kb'), hint: t('palette.nav-kb-hint'), aliases: '知识库与权限矩阵 公司资料、知识库×部门 RBAC 权限矩阵 CSV、历史版本回滚与网页一键同步', icon: Database, action: () => onNavigateDaily('knowledge') },
      { id: 'nav-wiki', group: t('palette.daily'), label: t('palette.nav-wiki'), hint: t('palette.nav-wiki-hint'), aliases: '团队文档 团队协作文档、双链图谱与质量巡检 CSV 导出', icon: BookOpen, action: () => onNavigateDaily('wiki') },
      { id: 'nav-agents', group: t('palette.daily'), label: t('palette.nav-agents'), hint: t('palette.nav-agents-hint'), aliases: '助手管理 运行与上下文策略（最大轮次/人工确认/循环守卫/自动压缩）、运行健康大盘与评测回归', icon: Bot, action: () => onNavigateDaily('agents') },
      ...(onOpenApprovals
        ? [{ id: 'nav-approvals', group: t('palette.daily'), label: t('palette.nav-approvals'), hint: t('palette.nav-approvals-hint'), aliases: '待审批与人工确认队列 处理写入操作/技能确认/MCP 审批，支持修改参数后放行与全局开关策略', icon: ShieldCheck, action: onOpenApprovals }]
        : []),
      { id: 'nav-artifacts', group: t('palette.daily'), label: t('palette.nav-artifacts'), hint: t('palette.nav-artifacts-hint'), aliases: '文件 表格文档分屏预览、一键入知识库与批量打包下载 ZIP', icon: FileText, action: () => onNavigateDaily('artifacts') },
      { id: 'nav-toolbox', group: t('palette.daily'), label: t('palette.nav-toolbox'), hint: t('palette.nav-toolbox-hint'), aliases: '工具箱（技能/连接器巡检） 技能全量安全复扫、MCP 连接器批量健康巡检、只读 SQL 与团队指令模板', icon: Wrench, action: () => onNavigateDaily('toolbox') },
      { id: 'nav-auto', group: t('palette.daily'), label: t('palette.nav-auto'), hint: t('palette.nav-auto-hint'), aliases: '定时任务 调度健康遥测、下次执行预览、任务克隆与飞书/钉钉/企微群推送', icon: Clock, action: () => onNavigateDaily('automations') },

      { id: 'set-general', group: t('palette.settings'), label: t('palette.set-general'), hint: t('palette.set-general-hint'), aliases: '常规、品牌定制与我的额度 企业品牌名称/主色调定制、退出所有设备、个人月度额度与三端绑定', icon: Settings, action: () => onOpenSettings('general') },
      ...(isDeptOrSuper ? [
        { id: 'set-executive', group: t('palette.settings'), label: t('palette.set-executive'), hint: t('palette.set-executive-hint'), aliases: '经营驾驶舱 积分消耗大盘、全员上手指南一页纸、部门积分对账与知识盲区雷达', icon: TrendingUp, action: () => onOpenSettings('executive') },
      ] : []),
      ...(isSuperAdmin ? [
        { id: 'set-models', group: t('palette.settings'), label: t('palette.set-models'), hint: t('palette.set-models-hint'), aliases: '模型管理、容灾与成本估算 对话主备容灾雷达、5~100 人团队成本估算器与多模型同题擂台', icon: Cpu, action: () => onOpenSettings('models') },
        { id: 'set-vectorstore', group: t('palette.settings'), label: t('palette.set-vectorstore'), hint: t('palette.set-vectorstore-hint'), aliases: '检索引擎 知识检索与关联分析设置', icon: Database, action: () => onOpenSettings('vectorstore') },
        { id: 'set-parser', group: t('palette.settings'), label: t('palette.set-parser'), hint: t('palette.set-parser-hint'), aliases: '文档解析 PDF、Word 与图片识别配置', icon: Sparkles, action: () => onOpenSettings('parser') },
        { id: 'set-storage', group: t('palette.settings'), label: t('palette.set-storage'), hint: t('palette.set-storage-hint'), aliases: '文件存储 本地存储与云端对象存储配置', icon: HardDrive, action: () => onOpenSettings('storage') },
        { id: 'set-sandbox', group: t('palette.settings'), label: t('palette.set-sandbox'), hint: t('palette.set-sandbox-hint'), aliases: '数据处理环境 文件与表格处理资源配额及沙箱隔离策略', icon: Box, action: () => onOpenSettings('sandbox') },
        { id: 'set-web-search', group: t('palette.settings'), label: t('palette.set-web-search'), hint: t('palette.set-web-search-hint'), aliases: '联网搜索 配置联网搜索引擎', icon: Globe, action: () => onOpenSettings('web_search') },
        { id: 'set-wiki', group: t('palette.settings'), label: t('palette.set-wiki'), hint: t('palette.set-wiki-hint'), aliases: '文档引擎 团队文档自动整理设置', icon: BookOpen, action: () => onOpenSettings('wiki_engine') },
      ] : []),
      ...(isDeptOrSuper ? [
        { id: 'set-channels', group: t('palette.settings'), label: t('palette.set-channels'), hint: t('palette.set-channels-hint'), aliases: '办公群接入与免公网长连接 飞书 WS / 钉钉 Stream 免公网长连接启停、企微回调巡检与网页嵌入', icon: Radio, action: () => onOpenSettings('channels') },
      ] : []),
      ...(isSuperAdmin ? [
        { id: 'set-api-gw', group: t('palette.settings'), label: t('palette.set-api-gw'), hint: t('palette.set-api-gw-hint'), aliases: 'API 接口与密钥到期预警 管理外部系统接入密钥与 14 天密钥到期预警', icon: Code2, action: () => onOpenSettings('api_gateway') },
      ] : []),
      ...(isDeptOrSuper ? [
        { id: 'set-org', group: t('palette.settings'), label: t('palette.set-org'), hint: t('palette.set-org-hint'), aliases: '成员、部门水位与批量调岗 部门额度水位卡、花名册 CSV、批量调岗、强制踢下线与入离职一键包', icon: Users, action: () => onOpenSettings('org') },
        { id: 'set-billing', group: t('palette.settings'), label: t('palette.set-billing'), hint: t('palette.set-billing-hint'), aliases: '用量、降级与月度积分预测 按部门调额、80% 自动切经济模型、A4 积分报表 PDF 与月度预测简报', icon: Coins, action: () => onOpenSettings('billing') },
        { id: 'set-security', group: t('palette.settings'), label: t('palette.set-security'), hint: t('palette.set-security-hint'), aliases: '安全合规、DLP 预设与外链管控 合规证明 PDF、举证 ZIP、审批导出、行业 DLP 预设包与外链熔断', icon: ShieldCheck, action: () => onOpenSettings('security') },
        { id: 'set-traces', group: t('palette.settings'), label: t('palette.set-traces'), hint: t('palette.set-traces-hint'), aliases: '使用记录、安全风控雷达与审计 调用追踪（人工确认 / 子专家 / 上下文压缩 / KV 缓存筛选）、7 日安全雷达、审计留存与固化 FAQ', icon: Activity, action: () => onOpenSettings('traces_audit') },
      ] : []),
      { id: 'set-memory', group: t('palette.settings'), label: t('palette.set-memory'), hint: t('palette.set-memory-hint'), aliases: '个人偏好记忆 搜索并导出个人长期记忆 Markdown', icon: Brain, action: () => onOpenSettings('memory') },
      ...(isSuperAdmin ? [
        { id: 'set-creds', group: t('palette.settings'), label: t('palette.set-creds'), hint: t('palette.set-creds-hint'), aliases: '密钥管理与 90 天轮换雷达 安全托管外部系统访问密钥与 90 天密钥轮换提醒', icon: KeyRound, action: () => onOpenSettings('credentials') },
      ] : []),
      { id: 'set-about', group: t('palette.settings'), label: t('palette.set-about'), hint: t('palette.set-about-hint'), aliases: '实时遥测、6 维就绪度与配置快照 6 维企业生产就绪度评分、零 Grafana 性能遥测、排障快照与零密钥配置备份', icon: Info, action: () => onOpenSettings('about') },
    ]

    for (const s of sessions.slice(0, 6)) {
      list.push({
        id: `sess-${s.id}`,
        group: t('palette.recent'),
        label: s.title || t('palette.nav-chat'),
        hint: t('palette.continue'),
        icon: MessageSquare,
        action: () => onOpenSession(s),
      })
    }
    return list
  }, [sessions, onNavigateDaily, onOpenSettings, onOpenSession, onOpenApprovals, currentUserRole, t])

  const filtered = useMemo(() => {
    const kw = q.trim()
    if (!kw) return entries
    const staticHits = rankCommandItems(entries, kw)
    const dynamicHits: CommandEntry[] = (current?.items || []).map((h) => {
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
        group: ({
          session: t('palette.session'), kb_doc: t('palette.kb_doc'), wiki_page: t('palette.wiki_page'),
          agent: t('palette.agent'), skill: t('palette.skill'), artifact: t('palette.artifact'),
          prompt_preset: t('palette.prompt_preset'),
        } as Record<string, string>)[h.kind] || t('palette.other'),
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
            onJumpResource({
              kind: h.kind,
              id: h.id,
              meta: { ...(h.meta || {}), query: kw, hint: h.hint },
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
    const exact = staticHits.filter(item => item.label.toLowerCase() === kw.toLowerCase())
    return [...exact, ...dynamicHits, ...staticHits.filter(item => !exact.includes(item))]
  }, [entries, current, q, onNavigateDaily, onOpenSession, onJumpResource, t])

  const activeIdx = Math.max(0, filtered.findIndex(item => item.id === selectedId))

  useEffect(() => {
    if (open) {
      setQ('')
      setSelectedId('')
      setTimeout(() => inputRef.current?.focus(), 40)
    }
  }, [open])

  useEffect(() => {
    setSelectedId('')
  }, [q])

  useEffect(() => {
    if (open) {
      activeItemRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIdx, open])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedId(filtered[Math.min(filtered.length - 1, activeIdx + 1)]?.id || '')
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedId(filtered[Math.max(0, activeIdx - 1)]?.id || '')
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault()
      filtered[activeIdx].action()
      onClose()
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      destroyOnHidden
      width={660}
      style={{ top: '12vh' }}
      styles={{ body: { padding: 0 }, container: { padding: 0, overflow: 'hidden', borderRadius: 18 } }}
    >
      <div onKeyDown={handleKeyDown} className="overflow-hidden bg-white">
        {/* Search Input Row */}
        <div className="flex items-center gap-2 border-b border-[#EAECEF] px-5 py-4">
          <Input
            id="cmd-palette-search"
            name="command_search"
            aria-label={t('palette.title')}
            ref={inputRef}
            variant="borderless"
            size="large"
            prefix={<Search className="mr-1 h-4 w-4 text-[#86909C]" />}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('palette.placeholder')}
            className="flex-1 px-0 text-sm"
            suffix={
              <div className="flex items-center gap-2">
                {searching ? (
                  <Spin size="small" />
                ) : current?.failed && filtered.length > 0 ? (
                  <Tag color="warning" variant="filled" className="m-0 text-[11px]">
                    {t('palette.error')}
                  </Tag>
                ) : null}
                <Tag className="m-0 border-[#EAECEF] bg-[#F8F9FB] font-mono text-[10px] text-[#86909C]">
                  ESC
                </Tag>
              </div>
            }
          />
        </div>

        {/* Results List */}
        <div className="max-h-[min(52vh,500px)] overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t(searching ? 'palette.loading' : current?.failed ? 'palette.error' : 'palette.empty')}
              className="my-8"
            />
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const isAct = idx === activeIdx
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2.5 pb-1 text-[11px] font-medium text-[#86909C]">
                      {item.group}
                    </div>
                  )}
                  <button
                    data-i18n-ignore={item.id.startsWith('live-') || item.id.startsWith('sess-') ? 'true' : undefined}
                    title={item.label + ' · ' + item.hint}
                    ref={isAct ? activeItemRef : null}
                    type="button"
                    onMouseMove={() => setSelectedId(item.id)}
                    onClick={() => {
                      item.action()
                      onClose()
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 px-2.5 py-2 text-left text-xs transition ${
                      isAct ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'bg-transparent text-[#1F2329] hover:bg-[#F5F6F8]'
                    }`}
                  >
                    <span className="flex max-w-[46%] min-w-0 shrink-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isAct ? 'text-[#0D9468]' : 'text-[#86909C]'}`} />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[#86909C]">
                      {item.hint}
                    </span>
                  </button>
                </div>
              )
            })
          )}
        </div>

        {/* Crisp Keyboard Legend Footer */}
        <div className="flex items-center justify-between border-t border-[#EAECEF] bg-[#F8F9FB] px-3.5 py-2 text-[11px] text-[#86909C]">
          <span>{t('palette.keys')}</span>
          <span>{t('palette.count', { count: filtered.length })}</span>
        </div>
      </div>
    </Modal>
  )
}
