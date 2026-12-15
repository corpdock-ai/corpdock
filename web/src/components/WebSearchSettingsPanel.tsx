import { useEffect, useState } from 'react'
import { Alert, App, Button, Card, Divider, Input, InputNumber, Tag } from 'antd'
import { Globe, PlayCircle, Save } from 'lucide-react'
import { apiJSON } from '../lib/api'
import { BrandIcon, PageHeader, Switch } from './ui'

const PROVIDERS = [
  { id: 'searxng', badge: 'S', name: 'SearXNG（内网自部署 · 推荐）', desc: 'docker-compose 已内置 corpdock-searxng，免 API Key，零第三方数据出境' },
  { id: 'duckduckgo', badge: 'D', name: 'DuckDuckGo（免 Key 备选）', desc: '无需本地容器与 API Key，适合极简轻量公开检索' },
  { id: 'bocha', badge: '博', name: '博查中文搜索 (Bocha)', desc: '国内低延迟中文 AI 搜索，带正文摘要与发布日期' },
  { id: 'tavily', badge: 'T', name: 'Tavily AI Search', desc: '专为 Agent RAG 优化的全球技术与资讯搜索引擎' },
  { id: 'brave', badge: 'B', name: 'Brave Search API', desc: '独立索引、隐私友好的高精度英文与技术搜索' },
]

export default function WebSearchSettingsPanel() {
  const { message } = App.useApp()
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
      message.success(`联网搜索引擎已保存（当前：${provider}）`)
      load()
    } catch (e: any) {
      message.error(`保存失败：${e?.message || '请检查参数'}`)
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
    <div className="w-full space-y-4 p-6">
      <PageHeader
        title="网络搜索"
        subtitle={
          <span>
            配置智能体 <code className="rounded bg-[#F2F3F5] px-1 py-0.5 font-mono text-[11px] text-[#1F2329]">web_search</code> 与{' '}
            <code className="rounded bg-[#F2F3F5] px-1 py-0.5 font-mono text-[11px] text-[#1F2329]">web_fetch</code>{' '}
            工具使用的可插拔联网搜索引擎（所有外网抓取均走受控 Go 代理并强制拦截内网 SSRF）。
          </span>
        }
        extra={
          <Button
            type="primary"
            loading={saving}
            icon={<Save className="h-3.5 w-3.5" />}
            onClick={save}
          >
            {saving ? '保存中...' : '保存联网配置'}
          </Button>
        }
      />

      <Card
        size="small"
        variant="outlined"
        className="border-[#EAECEF] shadow-none"
        title="搜索引擎与访问策略"
        extra={
          <div className="flex items-center gap-2 text-xs text-[#4E5969]">
            <span>启用联网搜索</span>
            <Switch
              id="web-search-enabled"
              ariaLabel="启用企业联网搜索工具"
              size="sm"
              checked={enabled}
              onChange={(next) => setEnabled(next)}
            />
          </div>
        }
      >
        {!enabled && (
          <Alert
            type="info"
            showIcon
            className="mb-4"
            title="企业联网搜索当前已关闭"
            description="关闭后智能体将严格仅检索企业内部知识库与团队文档，完全不访问公网。"
          />
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {PROVIDERS.map((p) => {
            const active = provider === p.id
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setProvider(p.id)}
                className={`flex items-start gap-3 rounded-md border p-3 text-left transition ${
                  active
                    ? 'border-[#0D9468] bg-[#F6FBF9]'
                    : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/50'
                }`}
              >
                {p.id === 'searxng' ? (
                  <BrandIcon brand="searxng" size={30} />
                ) : (
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold ${
                      active ? 'bg-[#0D9468] text-white' : 'bg-[#F2F3F5] text-[#4E5969]'
                    }`}
                  >
                    {p.badge}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#1F2329]">{p.name}</span>
                    {active && (
                      <Tag variant="filled" color="success" className="m-0 shrink-0 text-[10px]">
                        当前选择
                      </Tag>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-[#646A73]">{p.desc}</div>
                </div>
              </button>
            )
          })}
        </div>

        <Divider className="my-4" />

        <div className="space-y-3.5 text-xs">
          {provider === 'searxng' && (
            <div>
              <label htmlFor="web-search-searxng-url" className="mb-1.5 block font-medium text-[#1F2329]">
                SearXNG 服务地址
              </label>
              <Input
                id="web-search-searxng-url"
                name="searxng_url"
                value={searxngUrl}
                onChange={(e) => setSearxngUrl(e.target.value)}
                placeholder="http://searxng:8080"
                className="font-mono text-xs"
              />
            </div>
          )}

          {provider === 'tavily' && (
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="web-search-tavily-key" className="font-medium text-[#1F2329]">
                  Tavily API Key
                </label>
                {masked.has_tavily_api_key && (
                  <Tag variant="filled" color="success" className="m-0 font-mono text-[10px]">
                    已配置 {masked.masked_tavily_key}
                  </Tag>
                )}
              </div>
              <Input.Password
                id="web-search-tavily-key"
                name="tavily_api_key"
                autoComplete="new-password"
                value={tavilyKey}
                onChange={(e) => setTavilyKey(e.target.value)}
                placeholder="tvly-...（留空保持原配置）"
                className="font-mono text-xs"
              />
            </div>
          )}

          {provider === 'bocha' && (
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="web-search-bocha-key" className="font-medium text-[#1F2329]">
                  博查 Bocha API Key
                </label>
                {masked.has_bocha_api_key && (
                  <Tag variant="filled" color="success" className="m-0 font-mono text-[10px]">
                    已配置 {masked.masked_bocha_key}
                  </Tag>
                )}
              </div>
              <Input.Password
                id="web-search-bocha-key"
                name="bocha_api_key"
                autoComplete="new-password"
                value={bochaKey}
                onChange={(e) => setBochaKey(e.target.value)}
                placeholder="sk-...（留空保持原配置）"
                className="font-mono text-xs"
              />
            </div>
          )}

          {provider === 'brave' && (
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="web-search-brave-key" className="font-medium text-[#1F2329]">
                  Brave Search API Key
                </label>
                {masked.has_brave_api_key && (
                  <Tag variant="filled" color="success" className="m-0 font-mono text-[10px]">
                    已配置 {masked.masked_brave_key}
                  </Tag>
                )}
              </div>
              <Input.Password
                id="web-search-brave-key"
                name="brave_api_key"
                autoComplete="new-password"
                value={braveKey}
                onChange={(e) => setBraveKey(e.target.value)}
                placeholder="BSA...（留空保持原配置）"
                className="font-mono text-xs"
              />
            </div>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="web-search-max-results" className="mb-1.5 block font-medium text-[#1F2329]">
                单次默认返回条数
              </label>
              <InputNumber
                id="web-search-max-results"
                name="max_results"
                min={1}
                max={10}
                value={maxResults}
                onChange={(val) => setMaxResults(Number(val) || 5)}
                className="w-full font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="web-search-blocked-domains" className="mb-1.5 block font-medium text-[#1F2329]">
                屏蔽域名黑名单（逗号分隔，可选）
              </label>
              <Input
                id="web-search-blocked-domains"
                name="blocked_domains"
                value={blockedDomains}
                onChange={(e) => setBlockedDomains(e.target.value)}
                placeholder="example.com, spam.cn"
                className="font-mono text-xs"
              />
            </div>
          </div>
        </div>
      </Card>

      <Card
        size="small"
        variant="outlined"
        className="border-[#EAECEF] shadow-none"
        title={
          <span className="inline-flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-[#0D9468]" />
            <span>实时搜索连通性测试</span>
          </span>
        }
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input
              id="web-search-test-query"
              name="test_query"
              aria-label="实时搜索测试关键词"
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
              onPressEnter={runTest}
              placeholder="输入测试关键词..."
            />
            <Button
              loading={testing}
              icon={<PlayCircle className="h-3.5 w-3.5 text-[#0D9468]" />}
              onClick={runTest}
            >
              {testing ? '搜索中...' : '试搜'}
            </Button>
          </div>

          {testOut && (
            testOut.ok ? (
              <div className="space-y-2 rounded-md bg-[#F8F9FB] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#1F2329]">
                    引擎 <span className="font-mono">{testOut.provider}</span> 返回 {testOut.count} 条结果
                  </span>
                  <Tag variant="filled" color="success" className="m-0">
                    连通正常
                  </Tag>
                </div>
                <div className="divide-y divide-[#EFEFF2]">
                  {(testOut.items || []).map((it: any, idx: number) => (
                    <div key={idx} className="py-2 first:pt-1 last:pb-0">
                      <div className="font-medium text-[#1F2329]">{it.title}</div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[#646A73]">{it.url}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <Alert type="error" showIcon title="搜索测试失败" description={testOut.error || '未知错误'} />
            )
          )}
        </div>
      </Card>
    </div>
  )
}
