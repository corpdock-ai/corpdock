import { useEffect, useState } from 'react'
import { CheckCircle2, RefreshCw, Save, X } from 'lucide-react'
import { ParserCatalogItem, apiJSON } from '../lib/api'

const BADGE_CLASSES: Record<string, string> = {
  emerald: 'bg-[#EEF7F3] text-[#0B7A56]',
  slate: 'bg-[#F1F3F5] text-[#4E5969]',
  sky: 'bg-[#F0F9FF] text-[#0369A1]',
  indigo: 'bg-[#EEF2FF] text-[#4F46E5]',
  violet: 'bg-[#F3EEFF] text-[#7C3AED]',
  purple: 'bg-[#F5EEFF] text-[#9333EA]',
  fuchsia: 'bg-[#FAE8FF] text-[#C026D3]',
  pink: 'bg-[#FCE7F3] text-[#DB2777]',
}

export default function ParserEngineSettingsPanel() {
  const [engines, setEngines] = useState<ParserCatalogItem[]>([])
  const [info, setInfo] = useState<any>(null)
  const [overrides, setOverrides] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(true)
  const [activeEngine, setActiveEngine] = useState<ParserCatalogItem | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [toast, setToast] = useState('')

  // Form states for slide-over drawer
  const [builtinAddr, setBuiltinAddr] = useState('docreader:50051')
  const [odlEnabled, setOdlEnabled] = useState(true)
  const [mineruUrl, setMineruUrl] = useState('')
  const [mineruKey, setMineruKey] = useState('')
  const [mineruCloudKey, setMineruCloudKey] = useState('')
  const [paddleUrl, setPaddleUrl] = useState('')
  const [paddleModel, setPaddleModel] = useState('')
  const [paddleCloudKey, setPaddleCloudKey] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }

  async function loadCatalog() {
    setLoading(true)
    try {
      const res = await apiJSON<{
        connected: boolean
        info: any
        engines: ParserCatalogItem[]
        overrides: Record<string, any>
      }>('/api/v1/parser/engines')
      setEngines(res.engines || [])
      setInfo(res.info || null)
      const ov = res.overrides || {}
      setOverrides(ov)
      setBuiltinAddr(ov.builtin_addr || 'docreader:50051')
      setOdlEnabled(ov.opendataloader_enabled !== false)
      setMineruUrl(ov.mineru_endpoint || '')
      setPaddleUrl(ov.paddleocr_vl_endpoint || '')
      setPaddleModel(ov.paddleocr_vl_model || '')
    } catch (e: any) {
      notify(`加载解析引擎状态失败：${e?.message || '未知错误'}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadCatalog()
  }, [])

  function openDrawer(eng: ParserCatalogItem) {
    setActiveEngine(eng)
    setMineruKey('')
    setMineruCloudKey('')
    setPaddleCloudKey('')
  }

  async function saveDrawerConfig() {
    setSaving(true)
    try {
      const payload: Record<string, any> = {}
      if (activeEngine?.id === 'builtin') {
        payload.builtin_addr = builtinAddr.trim() || 'docreader:50051'
      } else if (activeEngine?.id === 'opendataloader') {
        payload.opendataloader_enabled = odlEnabled
      } else if (activeEngine?.id === 'mineru') {
        payload.mineru_endpoint = mineruUrl.trim()
        if (mineruKey.trim()) payload.mineru_api_key = mineruKey.trim()
      } else if (activeEngine?.id === 'mineru_cloud') {
        if (mineruCloudKey.trim()) payload.mineru_cloud_api_key = mineruCloudKey.trim()
      } else if (activeEngine?.id === 'paddleocr_vl') {
        payload.paddleocr_vl_endpoint = paddleUrl.trim()
        payload.paddleocr_vl_model = paddleModel.trim()
      } else if (activeEngine?.id === 'paddleocr_vl_cloud') {
        if (paddleCloudKey.trim()) payload.paddleocr_vl_cloud_api_key = paddleCloudKey.trim()
      }
      const res = await apiJSON<any>('/api/v1/parser/engines', {
        method: 'PUT',
        body: JSON.stringify(payload),
      })
      setEngines(res.engines || [])
      setInfo(res.info || null)
      setOverrides(res.overrides || {})
      notify(`已保存「${activeEngine?.display_name}」引擎配置`)
      setActiveEngine(null)
    } catch (e: any) {
      notify(`保存失败：${e?.message || '请检查地址格式'}`)
    } finally {
      setSaving(false)
    }
  }

  async function probeDocReader() {
    setTesting(true)
    try {
      const res = await apiJSON<any>('/api/v1/parser/test', {
        method: 'POST',
        body: JSON.stringify({ endpoint: builtinAddr }),
      })
      if (res?.ok) {
        notify(`内置文档解析服务连通正常（v${res.version || '0.9'} · ${res.latency_ms}ms）`)
      } else {
        notify(`连通探测失败：${res?.error || '不可达'}`)
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="relative p-7">
      {toast && (
        <div className="fixed right-8 bottom-8 z-[70] inline-flex items-center gap-1.5 rounded-xl bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#0D9468]" />
          {toast}
        </div>
      )}

      {/* Clean Header Matching Screenshot 2 */}
      <div className="flex flex-wrap items-start justify-between gap-3 pr-8">
        <div>
          <h2 className="text-lg font-semibold text-[#1D2129]">解析引擎</h2>
          <p className="mt-1 text-xs text-[#86909C]">
            文档解析引擎状态及配置。此处设置优先于服务端环境变量，留空则使用环境变量默认值。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {info?.ok && (
            <span className="rounded-lg border border-[#EAECEF] bg-[#FAFAFA] px-2.5 py-1 font-mono text-[11px] text-[#4E5969]">
              DocReader v{info.version || '0.9'} · {info.latency_ms}ms
            </span>
          )}
          <button
            type="button"
            onClick={loadCatalog}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新状态
          </button>
        </div>
      </div>

      {/* Exact 2-Column Monogram Engine Status Grid (Screenshot 2 Parity!) */}
      <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
        {engines.map((eng) => {
          const badgeStyle = BADGE_CLASSES[eng.badge_color] || BADGE_CLASSES.slate
          const isSelected = activeEngine?.id === eng.id
          return (
            <button
              key={eng.id}
              type="button"
              onClick={() => openDrawer(eng)}
              className={`flex items-start gap-3.5 rounded-xl border bg-white p-4 text-left transition ${
                isSelected
                  ? 'border-[#0D9468] ring-2 ring-[#0D9468]/15'
                  : 'border-[#EAECEF] hover:border-[#0D9468]/50 hover:shadow-2xs'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${badgeStyle}`}
              >
                {eng.badge}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-[#1D2129]">{eng.display_name}</span>
                  <span
                    title={!eng.available ? eng.unavailable_reason || '未配置' : '服务就绪'}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      eng.available
                        ? 'bg-[#EEF7F3] text-[#0B7A56]'
                        : 'bg-[#FEF2F2] text-[#DC2626]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${eng.available ? 'bg-[#0D9468]' : 'bg-[#EF4444]'}`}
                    />
                    {eng.available ? '可用' : '不可用'}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#64748B]">{eng.description}</p>
              </div>
            </button>
          )
        })}
      </div>

      {/* Slide-Over Configuration Drawer when clicking any Engine Card */}
      {activeEngine && (
        <div
          className="fixed inset-0 z-[65] flex justify-end bg-black/20 backdrop-blur-[1px]"
          onClick={() => setActiveEngine(null)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold ${
                    BADGE_CLASSES[activeEngine.badge_color] || BADGE_CLASSES.slate
                  }`}
                >
                  {activeEngine.badge}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">{activeEngine.display_name}</h3>
                  <div className="text-[11px] text-[#86909C]">{activeEngine.id}</div>
                </div>
              </div>
              <button
                onClick={() => setActiveEngine(null)}
                className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#4E5969]">当前状态</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      activeEngine.available ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'bg-[#FEF2F2] text-[#DC2626]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${activeEngine.available ? 'bg-[#0D9468]' : 'bg-[#EF4444]'}`}
                    />
                    {activeEngine.available ? '可用' : '不可用'}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-[#64748B]">{activeEngine.description}</p>
                {!activeEngine.available && activeEngine.unavailable_reason && (
                  <p className="mt-1.5 font-mono text-[11px] text-rose-600">{activeEngine.unavailable_reason}</p>
                )}
              </div>

              <div>
                <div className="mb-1.5 font-medium text-[#4E5969]">支持的文件格式</div>
                <div className="flex flex-wrap gap-1.5">
                  {(activeEngine.file_types || []).map((ext) => (
                    <span
                      key={ext}
                      className="rounded-md border border-[#EAECEF] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[11px] text-[#4E5969]"
                    >
                      .{ext}
                    </span>
                  ))}
                </div>
              </div>

              {activeEngine.id === 'builtin' && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="parser-builtin-addr" className="mb-1 block font-medium text-[#4E5969]">
                      内置文档解析服务地址
                    </label>
                    <input
                      id="parser-builtin-addr"
                      name="builtin_addr"
                      value={builtinAddr}
                      onChange={(e) => setBuiltinAddr(e.target.value)}
                      placeholder="docreader:50051"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={probeDocReader}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                    测试 gRPC 连通性
                  </button>
                </div>
              )}

              {activeEngine.id === 'opendataloader' && (
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] p-3.5">
                  <div>
                    <div className="font-medium text-[#1D2129]">启用 OpenDataLoader PDF 版面引擎</div>
                    <div className="mt-0.5 text-[11px] text-[#86909C]">
                      运行在独立 DocReader 容器内，专为多栏/财报 PDF 优化
                    </div>
                  </div>
                  <input
                    id="parser-odl-enabled"
                    name="odl_enabled"
                    type="checkbox"
                    className="h-4 w-4 accent-[#0D9468]"
                    checked={odlEnabled}
                    onChange={(e) => setOdlEnabled(e.target.checked)}
                  />
                </label>
              )}

              {activeEngine.id === 'mineru' && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="parser-mineru-url" className="mb-1 block font-medium text-[#4E5969]">MinerU 自部署服务 URL</label>
                    <input
                      id="parser-mineru-url"
                      name="mineru_url"
                      value={mineruUrl}
                      onChange={(e) => setMineruUrl(e.target.value)}
                      placeholder="http://mineru:8000"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="parser-mineru-key" className="mb-1 block font-medium text-[#4E5969]">
                      API Token（可选 {overrides.has_mineru_api_key ? `· 已配置 ${overrides.masked_mineru_api_key}` : ''}）
                    </label>
                    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                      <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                      <input
                        id="parser-mineru-key"
                        name="mineru_key"
                        type="password"
                        autoComplete="new-password"
                        value={mineruKey}
                        onChange={(e) => setMineruKey(e.target.value)}
                        placeholder="留空保持原配置"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                      />
                    </form>
                  </div>
                </div>
              )}

              {activeEngine.id === 'mineru_cloud' && (
                <div>
                  <label htmlFor="parser-mineru-cloud-key" className="mb-1 block font-medium text-[#4E5969]">
                    MinerU Cloud API Key {overrides.has_mineru_cloud_api_key ? `（已配置 ${overrides.masked_mineru_cloud_key}）` : ''}
                  </label>
                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                    <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                    <input
                      id="parser-mineru-cloud-key"
                      name="mineru_cloud_key"
                      type="password"
                      autoComplete="new-password"
                      value={mineruCloudKey}
                      onChange={(e) => setMineruCloudKey(e.target.value)}
                      placeholder="输入 MinerU Cloud Token"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </form>
                </div>
              )}

              {activeEngine.id === 'paddleocr_vl' && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="parser-paddle-url" className="mb-1 block font-medium text-[#4E5969]">PaddleOCR-VL 服务地址</label>
                    <input
                      id="parser-paddle-url"
                      name="paddle_url"
                      value={paddleUrl}
                      onChange={(e) => setPaddleUrl(e.target.value)}
                      placeholder="http://paddleocr-vl:8118"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="parser-paddle-model" className="mb-1 block font-medium text-[#4E5969]">模型名称（可选）</label>
                    <input
                      id="parser-paddle-model"
                      name="paddle_model"
                      value={paddleModel}
                      onChange={(e) => setPaddleModel(e.target.value)}
                      placeholder="PaddleOCR-VL-0.9B"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              {activeEngine.id === 'paddleocr_vl_cloud' && (
                <div className="space-y-2">
                  <label htmlFor="parser-paddle-cloud-key" className="mb-1 block font-medium text-[#4E5969]">
                    PaddleOCR-VL Cloud API Key {overrides.has_paddleocr_cloud_key ? `（已配置 ${overrides.masked_paddleocr_cloud_key}）` : ''}
                  </label>
                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                    <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                    <input
                      id="parser-paddle-cloud-key"
                      name="paddle_cloud_key"
                      type="password"
                      autoComplete="new-password"
                      value={paddleCloudKey}
                      onChange={(e) => setPaddleCloudKey(e.target.value)}
                      placeholder="输入百度飞桨 AI Studio Access Token"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </form>
                  <p className="text-[11px] leading-relaxed text-[#86909C]">
                    默认直连飞桨官方异步接口 <span className="font-mono">paddleocr.aistudio-app.com/api/v2/ocr/jobs</span>（支持 PDF / 图片），失败时将自动回退内置解析并记录具体原因。
                  </p>
                </div>
              )}

              {!activeEngine.configurable && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-[11px] text-emerald-900">
                  该引擎为内置免配置引擎，开箱即用，可在新建/编辑知识库的「解析引擎」页签中按文件格式直接选用。
                </div>
              )}
            </div>

            {activeEngine.configurable && (
              <div className="flex items-center justify-end gap-2 border-t border-[#EAECEF] bg-[#FAFAFA] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setActiveEngine(null)}
                  className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs text-[#4E5969]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={saveDrawerConfig}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? '保存中...' : '保存配置'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
