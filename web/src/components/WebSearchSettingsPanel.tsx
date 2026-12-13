import { useEffect, useState } from 'react'
import { CheckCircle2, Globe, PlayCircle, Save } from 'lucide-react'
import { apiJSON } from '../lib/api'
import { BrandIcon, Switch } from './ui'

const PROVIDERS = [
  { id: 'searxng', badge: 'S', name: 'SearXNG（内网自部署 · 推荐）', desc: 'docker-compose 已内置 corpdock-searxng，免 API Key，零第三方数据出境' },
  { id: 'duckduckgo', badge: 'D', name: 'DuckDuckGo（免 Key 备选）', desc: '无需本地容器与 API Key，适合极简轻量公开检索' },
  { id: 'bocha', badge: '博', name: '博查中文搜索 (Bocha)', desc: '国内低延迟中文 AI 搜索，带正文摘要与发布日期' },
  { id: 'tavily', badge: 'T', name: 'Tavily AI Search', desc: '专为 Agent RAG 优化的全球技术与资讯搜索引擎' },
  { id: 'brave', badge: 'B', name: 'Brave Search API', desc: '独立索引、隐私友好的高精度英文与技术搜索' },
]

export default function WebSearchSettingsPanel() {
  const [enabled, setEnabled] = useState(true)
  const [provider, setProvider] = useState('duckduckgo')
  const [maxResults, setMaxResults] = useState(5)
  const [searxngUrl, setSearxngUrl] = useState('http://searxng:8080')
  const [tavilyKey, setTavilyKey] = useState('')
  const [bochaKey, setBochaKey] = useState('')
  const [braveKey, setBraveKey] = useState('')
  const [blockedDomains, setBlockedDomains] = useState('')
  const [masked, setMasked] = useState<Record<string, any>>({})
  const [testQuery, setTestQuery] = useState('CloudWeGo Eino Go AI Agent')
  const [testOut, setTestOut] = useState<any>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function load() {
    try {
      const res = await apiJSON<any>('/api/v1/web-search/settings')
      setEnabled(res.enabled !== false)
      setProvider(res.provider || 'duckduckgo')
      setMaxResults(res.max_results || 5)
      setSearxngUrl(res.searxng_url || 'http://searxng:8080')
      setBlockedDomains(res.blocked_domains || '')
      setMasked(res)
    } catch {}
  }

  useEffect(() => {
    load()
  }, [])

  async function save() {
    setSaving(true)
    try {
      const payload: any = {
        enabled,
        provider,
        max_results: maxResults,
        searxng_url: searxngUrl,
        blocked_domains: blockedDomains,
      }
      if (tavilyKey.trim()) payload.tavily_api_key = tavilyKey.trim()
      if (bochaKey.trim()) payload.bocha_api_key = bochaKey.trim()
      if (braveKey.trim()) payload.brave_api_key = braveKey.trim()
      await apiJSON('/api/v1/web-search/settings', { method: 'PUT', body: JSON.stringify(payload) })
      setTavilyKey('')
      setBochaKey('')
      setBraveKey('')
      notify(`联网搜索引擎已保存（当前：${provider}）`)
      load()
    } catch (e: any) {
      notify(`保存失败：${e?.message || '请检查参数'}`)
    } finally {
      setSaving(false)
    }
  }

  async function runTest() {
    setTesting(true)
    setTestOut(null)
    try {
      const res = await apiJSON<any>('/api/v1/web-search/test', {
        method: 'POST',
        body: JSON.stringify({ query: testQuery, provider }),
      })
      setTestOut(res)
    } catch (e: any) {
      setTestOut({ ok: false, error: e?.message || '请求失败' })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="max-w-3xl space-y-5 p-7">
      {toast && (
        <div className="fixed right-8 bottom-8 z-[70] inline-flex items-center gap-1.5 rounded-xl bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#0D9468]" />
          {toast}
        </div>
      )}

      <div className="pr-8">
        <h2 className="text-lg font-semibold text-[#1D2129]">网络搜索</h2>
        <p className="mt-1 text-xs text-[#86909C]">
          配置智能体 <code className="rounded bg-[#F2F3F5] px-1 py-0.5 font-mono text-[11px] text-[#1D2129]">web_search</code> 与{' '}
          <code className="rounded bg-[#F2F3F5] px-1 py-0.5 font-mono text-[11px] text-[#1D2129]">web_fetch</code>{' '}
          工具使用的可插拔联网搜索引擎（所有外网抓取均走受控 Go 代理并强制拦截内网 SSRF）。
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EAECEF] bg-white px-4 py-3.5">
        <div>
          <div className="text-xs font-semibold text-[#1D2129]">启用企业联网搜索工具（web_search / web_fetch）</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">
            关闭后智能体将严格仅检索企业内部知识库与团队文档，完全不访问公网
          </div>
        </div>
        <Switch
          id="web-search-enabled"
          ariaLabel="启用企业联网搜索工具"
          checked={enabled}
          onChange={(next) => setEnabled(next)}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {PROVIDERS.map((p) => {
          const active = provider === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setProvider(p.id)}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                active
                  ? 'border-[#0D9468] bg-[#F6FBF9]'
                  : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/50'
              }`}
            >
              {p.id === 'searxng' ? (
                <BrandIcon brand="searxng" size={32} />
              ) : (
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                    active ? 'bg-[#0D9468] text-white' : 'bg-[#F2F3F5] text-[#4E5969]'
                  }`}
                >
                  {p.badge}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#1D2129]">{p.name}</div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">{p.desc}</div>
              </div>
            </button>
          )
        })}
      </div>

      <div className="space-y-3.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
        {provider === 'searxng' && (
          <div>
            <label htmlFor="web-search-searxng-url" className="mb-1 block font-medium text-[#4E5969]">
              SearXNG 服务地址
            </label>
            <input
              id="web-search-searxng-url"
              name="searxng_url"
              value={searxngUrl}
              onChange={(e) => setSearxngUrl(e.target.value)}
              placeholder="http://searxng:8080"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
            />
          </div>
        )}
        {provider === 'tavily' && (
          <div>
            <label htmlFor="web-search-tavily-key" className="mb-1 block font-medium text-[#4E5969]">
              Tavily API Key {masked.has_tavily_api_key ? `（已配置 ${masked.masked_tavily_key}）` : ''}
            </label>
            <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
              <input type="text" name="hidden_username" autoComplete="username" value="tavily" readOnly hidden aria-hidden="true" tabIndex={-1} />
              <input
                id="web-search-tavily-key"
                name="tavily_api_key"
                type="password"
                autoComplete="new-password"
                value={tavilyKey}
                onChange={(e) => setTavilyKey(e.target.value)}
                placeholder="tvly-..."
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
              />
            </form>
          </div>
        )}
        {provider === 'bocha' && (
          <div>
            <label htmlFor="web-search-bocha-key" className="mb-1 block font-medium text-[#4E5969]">
              博查 Bocha API Key {masked.has_bocha_api_key ? `（已配置 ${masked.masked_bocha_key}）` : ''}
            </label>
            <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
              <input type="text" name="hidden_username" autoComplete="username" value="bocha" readOnly hidden aria-hidden="true" tabIndex={-1} />
              <input
                id="web-search-bocha-key"
                name="bocha_api_key"
                type="password"
                autoComplete="new-password"
                value={bochaKey}
                onChange={(e) => setBochaKey(e.target.value)}
                placeholder="sk-..."
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
              />
            </form>
          </div>
        )}
        {provider === 'brave' && (
          <div>
            <label htmlFor="web-search-brave-key" className="mb-1 block font-medium text-[#4E5969]">
              Brave Search API Key {masked.has_brave_api_key ? `（已配置 ${masked.masked_brave_key}）` : ''}
            </label>
            <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
              <input type="text" name="hidden_username" autoComplete="username" value="brave" readOnly hidden aria-hidden="true" tabIndex={-1} />
              <input
                id="web-search-brave-key"
                name="brave_api_key"
                type="password"
                autoComplete="new-password"
                value={braveKey}
                onChange={(e) => setBraveKey(e.target.value)}
                placeholder="BSA..."
                className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
              />
            </form>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="web-search-max-results" className="mb-1 block font-medium text-[#4E5969]">
              单次默认返回条数
            </label>
            <input
              id="web-search-max-results"
              name="max_results"
              type="number"
              min={1}
              max={10}
              value={maxResults}
              onChange={(e) => setMaxResults(Number(e.target.value) || 5)}
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
            />
          </div>
          <div>
            <label htmlFor="web-search-blocked-domains" className="mb-1 block font-medium text-[#4E5969]">
              屏蔽域名黑名单（逗号分隔，可选）
            </label>
            <input
              id="web-search-blocked-domains"
              name="blocked_domains"
              value={blockedDomains}
              onChange={(e) => setBlockedDomains(e.target.value)}
              placeholder="example.com, spam.cn"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono text-xs"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : '保存联网配置'}
        </button>
      </div>

      {/* Live Search Smoke Test */}
      <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-white p-4 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
          <Globe className="h-3.5 w-3.5 text-[#0D9468]" />
          实时搜索连通性测试
        </div>
        <div className="flex gap-2">
          <input
            id="web-search-test-query"
            name="test_query"
            aria-label="实时搜索测试关键词"
            value={testQuery}
            onChange={(e) => setTestQuery(e.target.value)}
            className="h-8 flex-1 rounded-lg border border-[#E5E7EB] px-3 text-xs"
          />
          <button
            type="button"
            disabled={testing}
            onClick={runTest}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <PlayCircle className="h-3.5 w-3.5 text-[#0D9468]" />
            {testing ? '搜索中...' : '试搜'}
          </button>
        </div>
        {testOut && (
          <div
            className={`rounded-lg p-3 text-[11px] ${
              testOut.ok ? 'bg-[#F6FBF9] text-[#0B7A56]' : 'bg-rose-50 text-rose-700'
            }`}
          >
            {testOut.ok ? (
              <div className="space-y-1.5">
                <div className="font-semibold">
                  引擎 {testOut.provider} 返回 {testOut.count} 条结果：
                </div>
                {(testOut.items || []).map((it: any, idx: number) => (
                  <div key={idx} className="rounded bg-white/80 p-2 text-[#1D2129]">
                    <div className="font-medium">{it.title}</div>
                    <div className="truncate font-mono text-[10px] text-[#86909C]">{it.url}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div>失败：{testOut.error}</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
