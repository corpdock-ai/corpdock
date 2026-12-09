import { useEffect, useState } from 'react'
import {
  Bot,
  Box,
  Database,
  MessageSquare,
  Plug,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
} from 'lucide-react'

type AgentEvent = {
  type: string
  content?: string
  metadata?: Record<string, unknown>
}

type DriversResp = {
  architecture: string
  drivers: {
    agent_engine: string
    sandbox_runtime: string
    knowledge_engine: string
    doc_parser: string
    channels: string[]
  }
}

const navItems = [
  { id: 'chat', label: '独立对话工作台', icon: MessageSquare },
  { id: 'skills', label: 'Skill & Playbook', icon: Sparkles },
  { id: 'rag', label: '部门知识库 (RAG)', icon: Database },
  { id: 'mcp', label: 'MCP 连接器网关', icon: Plug },
  { id: 'channels', label: '三端 IM 融合', icon: Bot },
  { id: 'gov', label: '组织 / 额度 / 审批', icon: Users },
]

export default function App() {
  const [activeNav, setActiveNav] = useState('chat')
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [drivers, setDrivers] = useState<DriversResp | null>(null)

  useEffect(() => {
    fetch('/api/v1/system/drivers')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setDrivers(d))
      .catch(() => {})
  }, [])

  async function handleSend() {
    if (!prompt.trim() || running) return
    setRunning(true)
    setEvents([{ type: 'user', content: prompt.trim() }])
    const text = prompt.trim()
    setPrompt('')

    try {
      const res = await fetch('/api/v1/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, channel: 'web' }),
      })
      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      if (!reader) return

      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((line) => line.startsWith('data: '))
          if (dataLine) {
            const parsed = JSON.parse(dataLine.slice(6)) as AgentEvent
            setEvents((prev) => [...prev, parsed])
          }
        }
      }
    } catch {
      setEvents((prev) => [
        ...prev,
        { type: 'error', content: '无法连接 Go 后端（请确认 :8080 已启动）' },
      ])
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100">
      <aside className="flex w-64 flex-col border-r border-zinc-800/80 bg-zinc-950 p-4">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Box className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">CorpDock 企坞</div>
            <div className="text-[11px] text-zinc-400">Enterprise Agent Hub</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeNav === item.id
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${
                  active
                    ? 'bg-zinc-800/90 text-white font-medium'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            )
          })}
        </nav>

        <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-xs">
          <div className="mb-1.5 flex items-center gap-1.5 font-medium text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Brain Outside Sandbox
          </div>
          <div className="space-y-1 text-zinc-400">
            <div>Agent: {drivers?.drivers.agent_engine ?? 'eino (待连接)'}</div>
            <div>Sandbox: {drivers?.drivers.sandbox_runtime ?? 'docker'}</div>
            <div>RAG: {drivers?.drivers.knowledge_engine ?? 'pgvector'}</div>
          </div>
        </div>
      </aside>

      <main className="flex flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-zinc-800/80 px-6">
          <div className="text-sm font-medium text-zinc-200">
            {navItems.find((i) => i.id === activeNav)?.label}
          </div>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1">
              飞书 / 钉钉 / 企微 三端就绪
            </span>
            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-indigo-300">
              Apache-2.0 · v0.1
            </span>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-4">
            {events.length === 0 ? (
              <div className="mt-16 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-8 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600/15 text-indigo-400">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h1 className="text-lg font-semibold text-white">
                  欢迎来到 CorpDock 企业智能体工作台
                </h1>
                <p className="mt-2 text-sm text-zinc-400">
                  在下方输入一个办公任务，测试 Go 后端 SSE 流式通道与可插拔 Agent 骨架。
                </p>
              </div>
            ) : (
              events.map((ev, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-4 text-sm ${
                    ev.type === 'user'
                      ? 'ml-auto max-w-xl border-indigo-500/30 bg-indigo-600/15 text-indigo-100'
                      : ev.type === 'tool_call'
                        ? 'border-amber-500/30 bg-amber-500/5 text-amber-200'
                        : ev.type === 'thinking'
                          ? 'border-zinc-800 bg-zinc-900/50 text-zinc-400'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-100'
                  }`}
                >
                  {ev.type === 'tool_call' && (
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-400">
                      <Terminal className="h-3.5 w-3.5" />
                      工具调用：{ev.content}
                    </div>
                  )}
                  {ev.type === 'thinking' && (
                    <div className="mb-1 text-xs font-medium text-zinc-500">
                      自主规划中
                    </div>
                  )}
                  <div className="whitespace-pre-wrap">
                    {ev.type === 'tool_call'
                      ? JSON.stringify(ev.metadata ?? {}, null, 2)
                      : ev.content}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <footer className="border-t border-zinc-800/80 p-4">
          <div className="mx-auto flex max-w-3xl gap-2">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="输入任务，例如：分析本月销售 Excel 并生成带图表的 PPT..."
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
            />
            <button
              onClick={handleSend}
              disabled={running}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {running ? '执行中' : '发送'}
            </button>
          </div>
        </footer>
      </main>
    </div>
  )
}
