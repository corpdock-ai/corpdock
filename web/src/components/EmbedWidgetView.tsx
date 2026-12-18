import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Tag, Tooltip } from 'antd'
import { Bot, KeyRound, Loader2, RotateCcw, Send, Sparkles } from 'lucide-react'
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

function embedStorageKey(channelId: string): string {
  return `corpdock_embed_history_${channelId}`
}

export default function EmbedWidgetView({ channelId, initialToken = '' }: Props) {
  const [cfg, setCfg] = useState<EmbedConfig | null>(null)
  const [error, setError] = useState('')
  const [token, setToken] = useState(initialToken)
  const [sessionId, setSessionId] = useState('')
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetch(`/api/v1/embed/${channelId}/config`)
      .then(async (r) => {
        if (!r.ok) throw new Error(await r.text())
        return r.json()
      })
      .then((data: EmbedConfig) => {
        setCfg(data)
        try {
          const raw = localStorage.getItem(embedStorageKey(channelId))
          if (raw) {
            const parsed = JSON.parse(raw) as { sessionId?: string; messages?: ChatMsg[] }
            if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
              setMessages(parsed.messages.slice(-60))
              if (parsed.sessionId) setSessionId(parsed.sessionId)
              return
            }
          }
        } catch {
          // ignore corrupted storage
        }
        setMessages([{ role: 'assistant', content: data.welcome_message || '你好！有什么可以帮你？' }])
      })
      .catch(() => setError('该网页嵌入渠道不存在或已被管理员关闭'))
  }, [channelId])

  useEffect(() => {
    if (!cfg || messages.length === 0) return
    try {
      localStorage.setItem(
        embedStorageKey(channelId),
        JSON.stringify({ sessionId, messages: messages.slice(-60) }),
      )
    } catch {
      // ignore quota errors
    }
  }, [channelId, cfg, sessionId, messages])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  function handleResetConversation() {
    if (sending) return
    try {
      localStorage.removeItem(embedStorageKey(channelId))
    } catch {}
    setSessionId('')
    setError('')
    setMessages([{ role: 'assistant', content: cfg?.welcome_message || '你好！有什么可以帮你？' }])
  }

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
      const data = await res.json().catch(() => ({} as Record<string, any>))
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', content: `请求失败：${data.error || `HTTP ${res.status}，请稍后重试`}` },
        ])
        return
      }
      if (data.session_id) setSessionId(data.session_id)
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.answer || '(无回复)', tools: data.tools || [] },
      ])
    } catch (e: any) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `网络异常：${e.message}` }])
    } finally {
      setSending(false)
    }
  }

  const brand = cfg?.primary_color || '#0D9468'

  return (
    <div className="flex h-screen w-screen flex-col bg-[#F7F8FA] text-[#1F2329]">
      {/* Brand Header */}
      <header
        className="flex shrink-0 items-center justify-between border-b border-black/[0.07] bg-white px-6 py-4 text-[#18181B]"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: brand }}>
            <Bot className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-semibold leading-snug">{cfg?.page_title || 'CorpDock 网页嵌入助手'}</div>
            <div className="text-[11px] text-[#646A73]">
              {cfg?.name || channelId} · 服务端锁定专属智能体与限流保护
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {messages.length > 1 && (
            <Tooltip title="清空当前记录并开始新对话">
              <Button
                size="small"
                disabled={sending}
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={handleResetConversation}
              >
                新对话
              </Button>
            </Tooltip>
          )}
          <span className="rounded-lg bg-[#F4F5F7] px-2 py-1 text-[11px] text-[#646A73]">
            Powered by CorpDock
          </span>
        </div>
      </header>

      {/* Token Input Banner if missing */}
      {!initialToken && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">
          <KeyRound className="h-3.5 w-3.5 shrink-0" />
          <label htmlFor="embed-publish-token" className="shrink-0 font-medium">
            嵌入凭证 (em_...)：
          </label>
          <Input
            id="embed-publish-token"
            name="publish_token"
            size="small"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="粘贴渠道 publish_token (em_...)"
            className="flex-1 font-mono text-xs"
          />
        </div>
      )}

      {error && (
        <Alert
          type="error"
          showIcon
          banner
          title={<span className="text-xs">{error}</span>}
        />
      )}

      {/* Messages */}
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col space-y-3.5 overflow-y-auto p-5">
        {messages.map((m, idx) => (
          <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-5 py-3.5 text-[14px] leading-relaxed ${
                m.role === 'user'
                  ? 'text-white'
                  : 'border border-[#EAECEF] bg-white text-[#1F2329]'
              }`}
              style={m.role === 'user' ? { backgroundColor: brand } : undefined}
            >
              {m.tools && m.tools.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {m.tools.map((t, i) => (
                    <Tag
                      key={i}
                      variant="filled"
                      color="success"
                      className="m-0 inline-flex items-center gap-1 font-mono text-[10.5px]"
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      {t}
                    </Tag>
                  ))}
                </div>
              )}
              <div data-i18n-ignore="true" className="prose prose-xs max-w-none break-words">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
              </div>
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-[#EAECEF] bg-white px-4 py-2.5 text-xs text-[#646A73]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: brand }} />
              <span>助手正在检索知识库并整理回答...</span>
            </div>
          </div>
        )}

        {messages.length <= 1 && cfg?.starter_prompts && cfg.starter_prompts.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {cfg.starter_prompts.map((sp, i) => (
              <Button
                key={i}
                size="small"
                onClick={() => sendMessage(sp)}
                className="h-auto whitespace-normal py-1.5 text-left text-xs text-[#4E5969]"
              >
                {sp}
              </Button>
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="px-5 pb-5 pt-2">
        <div className="dock-composer mx-auto flex max-w-3xl items-center gap-2 p-3">
          <Input
            variant="borderless"
            id="embed-chat-input"
            name="embed_chat_input"
            aria-label="输入问题"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPressEnter={(e) => {
              if (!e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                sendMessage()
              }
            }}
            placeholder="输入你的问题，按 Enter 发送..."
            disabled={sending}
            className="flex-1"
          />
          <Button
            type="primary"
            loading={sending}
            disabled={!input.trim()}
            icon={<Send className="h-3.5 w-3.5" />}
            onClick={() => sendMessage()}
            style={{ backgroundColor: brand, borderColor: brand }}
          >
            {sending ? '思考中...' : '发送'}
          </Button>
        </div>
      </div>
    </div>
  )
}
