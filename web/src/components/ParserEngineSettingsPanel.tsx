import { useEffect, useState } from 'react'
import { Alert, App, Badge, Button, Card, Descriptions, Drawer, Empty, Input, Spin, Switch, Tag } from 'antd'
import { RefreshCw, Save } from 'lucide-react'
import { ParserCatalogItem, apiJSON } from '../lib/api'
import { PageHeader } from './ui'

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
  const { message } = App.useApp()
  const [engines, setEngines] = useState<ParserCatalogItem[]>([])
  const [info, setInfo] = useState<any>(null)
  const [overrides, setOverrides] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(true)
  const [activeEngine, setActiveEngine] = useState<ParserCatalogItem | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  // Form states for slide-over drawer
  const [builtinAddr, setBuiltinAddr] = useState('docreader:50051')
  const [odlEnabled, setOdlEnabled] = useState(true)
  const [mineruUrl, setMineruUrl] = useState('')
  const [mineruKey, setMineruKey] = useState('')
  const [mineruCloudKey, setMineruCloudKey] = useState('')
  const [paddleUrl, setPaddleUrl] = useState('')
  const [paddleModel, setPaddleModel] = useState('')
  const [paddleCloudKey, setPaddleCloudKey] = useState('')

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
      message.error(`加载解析引擎状态失败：${e?.message || '未知错误'}`)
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
      message.success(`已保存「${activeEngine?.display_name}」引擎配置`)
      setActiveEngine(null)
    } catch (e: any) {
      message.error(`保存失败：${e?.message || '请检查地址格式'}`)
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
        message.success(`内置文档解析服务连通正常（v${res.version || '0.9'} · ${res.latency_ms}ms）`)
      } else {
        message.error(`连通探测失败：${res?.error || '不可达'}`)
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="dock-page">
      <PageHeader
        title="解析引擎"
        subtitle="文档解析引擎状态及配置。此处设置优先于服务端环境变量，留空则使用环境变量默认值。"
        extra={
          <>
            {info?.ok && (
              <Tag variant="filled" className="m-0 font-mono text-[11px]">
                DocReader v{info.version || '0.9'} · {info.latency_ms}ms
              </Tag>
            )}
            <Button
              size="small"
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
              onClick={loadCatalog}
            >
              刷新状态
            </Button>
          </>
        }
      />

      {loading && engines.length === 0 ? (
        <div className="flex items-center justify-center py-16">
          <Spin />
        </div>
      ) : engines.length === 0 ? (
        <Card variant="outlined" className="border-[#EAECEF] shadow-none">
          <Empty description="暂无可用解析引擎信息" />
        </Card>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {engines.map((eng) => {
            const badgeStyle = BADGE_CLASSES[eng.badge_color] || BADGE_CLASSES.slate
            const isSelected = activeEngine?.id === eng.id
            return (
              <Card
                key={eng.id}
                size="small"
                variant="outlined"
                hoverable
                onClick={() => openDrawer(eng)}
                className={`cursor-pointer shadow-none transition ${
                  isSelected ? 'border-[#0D9468]' : 'border-[#EAECEF]'
                }`}
                styles={{ body: { padding: 16 } }}
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-sm font-semibold ${badgeStyle}`}
                  >
                    {eng.badge}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold text-[#1F2329]">{eng.display_name}</span>
                      <Tag
                        variant="filled"
                        color={eng.available ? 'success' : 'error'}
                        className="m-0 shrink-0"
                        title={!eng.available ? eng.unavailable_reason || '未配置' : '服务就绪'}
                      >
                        <Badge
                          status={eng.available ? 'success' : 'error'}
                          text={
                            <span className="text-[11px] font-medium">
                              {eng.available ? '可用' : '不可用'}
                            </span>
                          }
                        />
                      </Tag>
                    </div>
                    <p className="mt-1.5 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                      {eng.description}
                    </p>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Drawer
        open={Boolean(activeEngine)}
        onClose={() => setActiveEngine(null)}
        destroyOnHidden
        size={460}
        title={
          activeEngine ? (
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-md text-xs font-semibold ${
                  BADGE_CLASSES[activeEngine.badge_color] || BADGE_CLASSES.slate
                }`}
              >
                {activeEngine.badge}
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[#1F2329]">{activeEngine.display_name}</div>
                <div className="font-mono text-[11px] font-normal text-[#8F959E]">{activeEngine.id}</div>
              </div>
            </div>
          ) : null
        }
        footer={
          activeEngine?.configurable ? (
            <div className="flex items-center justify-end gap-2">
              <Button onClick={() => setActiveEngine(null)}>取消</Button>
              <Button
                type="primary"
                loading={saving}
                icon={<Save className="h-3.5 w-3.5" />}
                onClick={saveDrawerConfig}
              >
                {saving ? '保存中...' : '保存配置'}
              </Button>
            </div>
          ) : null
        }
      >
        {activeEngine && (
          <div className="space-y-5 text-xs">
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                {
                  key: 'status',
                  label: '当前状态',
                  children: (
                    <Tag variant="filled" color={activeEngine.available ? 'success' : 'error'} className="m-0">
                      {activeEngine.available ? '可用' : '不可用'}
                    </Tag>
                  ),
                },
                {
                  key: 'desc',
                  label: '引擎说明',
                  children: <span className="text-[#4E5969]">{activeEngine.description}</span>,
                },
              ]}
            />

            {!activeEngine.available && activeEngine.unavailable_reason && (
              <Alert
                type="error"
                showIcon
                title="引擎当前不可用"
                description={<span className="font-mono text-[11px]">{activeEngine.unavailable_reason}</span>}
              />
            )}

            <div>
              <div className="mb-2 text-xs font-medium text-[#1F2329]">支持的文件格式</div>
              <div className="flex flex-wrap gap-1.5">
                {(activeEngine.file_types || []).map((ext) => (
                  <Tag key={ext} variant="filled" className="m-0 font-mono text-[11px]">
                    .{ext}
                  </Tag>
                ))}
              </div>
            </div>

            {activeEngine.id === 'builtin' && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="parser-builtin-addr" className="mb-1.5 block font-medium text-[#1F2329]">
                    内置文档解析服务地址
                  </label>
                  <Input
                    id="parser-builtin-addr"
                    name="builtin_addr"
                    value={builtinAddr}
                    onChange={(e) => setBuiltinAddr(e.target.value)}
                    placeholder="docreader:50051"
                    className="font-mono text-xs"
                  />
                </div>
                <Button
                  size="small"
                  loading={testing}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={probeDocReader}
                >
                  测试 gRPC 连通性
                </Button>
              </div>
            )}

            {activeEngine.id === 'opendataloader' && (
              <div className="flex items-center justify-between gap-4 rounded-md bg-[#F8F9FB] px-3.5 py-3">
                <div>
                  <div className="font-medium text-[#1F2329]">启用 OpenDataLoader PDF 版面引擎</div>
                  <div className="mt-0.5 text-[11px] text-[#646A73]">
                    运行在独立 DocReader 容器内，专为多栏/财报 PDF 优化
                  </div>
                </div>
                <Switch
                  id="parser-odl-enabled"
                  checked={odlEnabled}
                  onChange={(checked) => setOdlEnabled(checked)}
                />
              </div>
            )}

            {activeEngine.id === 'mineru' && (
              <div className="space-y-3.5">
                <div>
                  <label htmlFor="parser-mineru-url" className="mb-1.5 block font-medium text-[#1F2329]">
                    MinerU 自部署服务 URL
                  </label>
                  <Input
                    id="parser-mineru-url"
                    name="mineru_url"
                    value={mineruUrl}
                    onChange={(e) => setMineruUrl(e.target.value)}
                    placeholder="http://mineru:8000"
                    className="font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="parser-mineru-key" className="mb-1.5 block font-medium text-[#1F2329]">
                    API Token（可选 {overrides.has_mineru_api_key ? `· 已配置 ${overrides.masked_mineru_api_key}` : ''}）
                  </label>
                  <Input.Password
                    id="parser-mineru-key"
                    name="mineru_key"
                    autoComplete="new-password"
                    value={mineruKey}
                    onChange={(e) => setMineruKey(e.target.value)}
                    placeholder="留空保持原配置"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {activeEngine.id === 'mineru_cloud' && (
              <div>
                <label htmlFor="parser-mineru-cloud-key" className="mb-1.5 block font-medium text-[#1F2329]">
                  MinerU Cloud API Key {overrides.has_mineru_cloud_api_key ? `（已配置 ${overrides.masked_mineru_cloud_key}）` : ''}
                </label>
                <Input.Password
                  id="parser-mineru-cloud-key"
                  name="mineru_cloud_key"
                  autoComplete="new-password"
                  value={mineruCloudKey}
                  onChange={(e) => setMineruCloudKey(e.target.value)}
                  placeholder="输入 MinerU Cloud Token"
                  className="font-mono text-xs"
                />
              </div>
            )}

            {activeEngine.id === 'paddleocr_vl' && (
              <div className="space-y-3.5">
                <div>
                  <label htmlFor="parser-paddle-url" className="mb-1.5 block font-medium text-[#1F2329]">
                    PaddleOCR-VL 服务地址
                  </label>
                  <Input
                    id="parser-paddle-url"
                    name="paddle_url"
                    value={paddleUrl}
                    onChange={(e) => setPaddleUrl(e.target.value)}
                    placeholder="http://paddleocr-vl:8118"
                    className="font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="parser-paddle-model" className="mb-1.5 block font-medium text-[#1F2329]">
                    模型名称（可选）
                  </label>
                  <Input
                    id="parser-paddle-model"
                    name="paddle_model"
                    value={paddleModel}
                    onChange={(e) => setPaddleModel(e.target.value)}
                    placeholder="PaddleOCR-VL-0.9B"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {activeEngine.id === 'paddleocr_vl_cloud' && (
              <div className="space-y-2.5">
                <div>
                  <label htmlFor="parser-paddle-cloud-key" className="mb-1.5 block font-medium text-[#1F2329]">
                    PaddleOCR-VL Cloud API Key {overrides.has_paddleocr_cloud_key ? `（已配置 ${overrides.masked_paddleocr_cloud_key}）` : ''}
                  </label>
                  <Input.Password
                    id="parser-paddle-cloud-key"
                    name="paddle_cloud_key"
                    autoComplete="new-password"
                    value={paddleCloudKey}
                    onChange={(e) => setPaddleCloudKey(e.target.value)}
                    placeholder="输入百度飞桨 AI Studio Access Token"
                    className="font-mono text-xs"
                  />
                </div>
                <Alert
                  type="info"
                  showIcon
                  title="默认直连飞桨官方异步接口"
                  description={
                    <span className="text-[11px]">
                      默认直连 <code className="font-mono">paddleocr.aistudio-app.com/api/v2/ocr/jobs</code>（支持 PDF / 图片），失败时将自动回退内置解析并记录具体原因。
                    </span>
                  }
                />
              </div>
            )}

            {!activeEngine.configurable && (
              <Alert
                type="success"
                showIcon
                title="内置免配置引擎"
                description="该引擎开箱即用，可在新建或编辑知识库的「解析引擎」页签中按文件格式直接选用。"
              />
            )}
          </div>
        )}
      </Drawer>
    </div>
  )
}
