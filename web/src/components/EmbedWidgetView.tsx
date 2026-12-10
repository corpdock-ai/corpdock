import { useEffect, useState } from 'react'
import { Bot, KeyRound, Send, Sparkles } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface Props {
  channelId: string
  initialToken?: string
}

interface EmbedConfig {
  id: string
  name: string
  primary_color: string
  page_title: string
  welcome_message: string
  starter_prompts?: string[]
}

interface ChatMsg {
  role: 'user' | 'assistant'
  content: string
  tools?: string[]
}

export default function EmbedWidgetView({ channelId, initialToken = '' }: Props) {
  const [cfg, setCfg] = useState<EmbedConfig | null>(null)
  const [error, setError] = useState('')
  const [token, setToken] = useState(initialToken)
  const [sessionId, setSessionId] = useState('')
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)

  useEffect(() => {
    fetch(`/api/v1/embed/${channelId}/config`)
      .then(async (r) => {
        if (!r.ok) throw new Error(await r.text())
        return r.json()
      })
      .then((data: EmbedConfig) => {
        setCfg(data)
        setMessages([{ role: 'assistant', content: data.welcome_message || '你好！有什么可以帮你？' }])
      })
      .catch(() => setError('该网页嵌入渠道不存在或已被管理员关闭'))
  }, [channelId])

  async function sendMessage(text?: string) {
    const prompt = (text ?? input).trim()
    if (!prompt || sending) return
    if (!token.trim()) {
      setError('缺少嵌入凭证（em_...），请在下方填入或通过带 ?token= 参数的链接访问。')
      return
    }
    setError('')
    setInput('')
    setMessages((prev) => [...prev, { role: 'user', content: prompt }])
    setSending(true)
    try {
      const res = await fetch(`/api/v1/embed/${channelId}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Embed ${token.trim()}`,
        },
        body: JSON.stringify({ session_id: sessionId, prompt }),
      })
      const data = await res.json()
      if (!res.ok) {
        setMessages((prev) => [...prev, { role: 'assistant', content: `⚠️ ${data.error || '请求失败'}` }])
        return
      }
      if (data.session_id) setSessionId(data.session_id)
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.answer || '(无回复)', tools: data.tools || [] },
      ])
    } catch (e: any) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `⚠️ 网络异常：${e.message}` }])
    } finally {
      setSending(false)
    }
  }

  const brand = cfg?.primary_color || '#0D9468'

  return (
    <div className="flex h-screen w-screen flex-col bg-[#F5F7FA] text-[#1D2129]">
      {/* Brand Header */}
      <header
        className="flex shrink-0 items-center justify-between px-5 py-3.5 text-white shadow-xs"
        style={{ backgroundColor: brand }}
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/20">
            <Bot className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-semibold">{cfg?.page_title || 'CorpDock 网页嵌入助手'}</div>
            <div className="text-[11px] text-white/80">
              {cfg?.name || channelId} · 服务端锁定专属智能体与限流保护
            </div>
          </div>
        </div>
        <span className="rounded-full bg-white/15 px-2.5 py-1 font-mono text-[10px] text-white">
          Powered by CorpDock
        </span>
      </header>

      {/* Token Input Banner if missing */}
      {!initialToken && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">
          <KeyRound className="h-3.5 w-3.5 shrink-0" />
          <label htmlFor="embed-publish-token">嵌入凭证 (em_...)：</label>
          <input
            id="embed-publish-token"
            name="publish_token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="粘贴渠道 publish_token (em_...)"
            className="h-7 flex-1 rounded border border-amber-300 bg-white px-2.5 font-mono text-xs text-[#1D2129]"
          />
        </div>
      )}

      {error && (
        <div className="border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs text-rose-700">{error}</div>
      )}

      {/* Messages */}
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col space-y-4 overflow-y-auto p-5">
        {messages.map((m, idx) => (
          <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed shadow-xs ${
                m.role === 'user'
                  ? 'text-white'
                  : 'border border-[#E5E7EB] bg-white text-[#1D2129]'
              }`}
              style={m.role === 'user' ? { backgroundColor: brand } : undefined}
            >
              {m.tools && m.tools.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1">
                  {m.tools.map((t, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1 rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] text-[#0B7A56]"
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      {t}
                    </span>
                  ))}
                </div>
              )}
              <div className="prose prose-xs max-w-none break-words">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
              </div>
            </div>
          </div>
        ))}

        {messages.length <= 1 && cfg?.starter_prompts && cfg.starter_prompts.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {cfg.starter_prompts.map((sp, i) => (
              <button
                key={i}
                onClick={() => sendMessage(sp)}
                className="rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-left text-xs text-[#4E5969] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                {sp}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-[#E5E7EB] bg-white px-5 py-3">
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <input
            id="embed-chat-input"
            name="embed_chat_input"
            aria-label="输入问题"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && sendMessage()}
            placeholder="输入你的问题，按 Enter 发送..."
            disabled={sending}
            className="h-10 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] px-4 text-xs focus:border-[#0D9468] focus:bg-white focus:outline-none"
          />
          <button
            onClick={() => sendMessage()}
            disabled={sending || !input.trim()}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-medium text-white transition disabled:opacity-50"
            style={{ backgroundColor: brand }}
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? '思考中...' : '发送'}
          </button>
        </div>
      </div>
    </div>
  )
}
