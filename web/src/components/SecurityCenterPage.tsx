import { useEffect, useState } from 'react'
import { CheckCircle2, EyeOff, FlaskConical, Globe, Lock, Plus, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { apiJSON } from '../lib/api'

export default function SecurityCenterPage() {
  const [cfg, setCfg] = useState<any>({
    block_high_risk_skill_install: true,
    default_permission_mode: 'default_safe',
    sandbox_file_backup: true,
    sensitive_data_redaction: false,
    new_builtin_skill_default_enabled: true,
    new_builtin_model_default_enabled: true,
    memory_enabled: true,
    memory_write_mode: 'explicit_only',
    custom_dlp_terms: [] as string[],
  })
  const [newDlpTerm, setNewDlpTerm] = useState('')
  const [toast, setToast] = useState('')
  const [confirmCloseHighRisk, setConfirmCloseHighRisk] = useState(false)

  // Live DLP & SSRF Self-Test Workbench
  const [dlpInput, setDlpInput] = useState(
    '联系人张经理 13812345678，身份证 110101199001011234，企业网关密钥 cd_sk_1234567890abcdef123456，阿里云 LTAI5tDemoKey1234567890',
  )
  const [dlpResult, setDlpResult] = useState<{ redacted: string; hits: number; breakdown: Record<string, number> } | null>(null)
  const [ssrfUrl, setSsrfUrl] = useState('http://169.254.169.254/latest/meta-data/')
  const [ssrfResult, setSsrfResult] = useState<{
    url: string
    external_crawl_allowed: boolean
    external_crawl_message: string
    service_endpoint_allowed: boolean
    service_endpoint_message: string
  } | null>(null)
  const [testingSec, setTestingSec] = useState(false)

  async function runSecurityTest(kind: 'dlp' | 'ssrf', overrideUrl?: string) {
    setTestingSec(true)
    try {
      const payload = kind === 'dlp' ? { text: dlpInput } : { url: overrideUrl ?? ssrfUrl }
      const res = await apiJSON<any>('/api/v1/security/self-test', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      if (res.dlp) setDlpResult(res.dlp)
      if (res.ssrf) setSsrfResult(res.ssrf)
    } catch (e: any) {
      notify('演练测试失败：' + (e?.message || '未知错误'))
    } finally {
      setTestingSec(false)
    }
  }

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  useEffect(() => {
    apiJSON<any>('/api/v1/security/settings')
      .then((res) => setCfg((prev: any) => ({ ...prev, ...res })))
      .catch(() => {})
  }, [])

  async function save(patch: Record<string, any>, msg = '安全中心全局策略已即时生效并写入审计日志') {
    const updated = await apiJSON<any>('/api/v1/security/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
    setCfg(updated)
    notify(msg)
  }

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">安全中心 · 综合管理</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">
            统一管控全公司风险技能拦截、默认执行权限、敏感信息脱敏与偏好记忆规则。
          </p>
        </div>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toast}
          </span>
        )}
      </div>

      {/* Section 1: AI 资产安装安全 */}
      <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
          <ShieldAlert className="h-4 w-4 text-rose-500" />
          AI 资产安全管控（全企业端侧即时生效）
        </div>

        <div className="flex items-start justify-between gap-4 rounded-xl border border-[#F2F3F5] bg-[#FAFAFB] p-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#1D2129]">客户端禁止安装高风险技能</div>
            <p className="text-[11px] leading-relaxed text-[#4E5969]">
              开启后，上传或导入技能经静态安全扫描判定为「高风险」时，自动阻断启用且隐藏跳过检测入口，拦截记录自动写入安全审计日志。
            </p>
          </div>
          <label
            htmlFor="security-block-high-risk"
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium"
          >
            <input
              id="security-block-high-risk"
              name="block_high_risk_skill_install"
              type="checkbox"
              checked={!!cfg.block_high_risk_skill_install}
              onChange={(e) => {
                if (!e.target.checked) {
                  setConfirmCloseHighRisk(true)
                } else {
                  save({ block_high_risk_skill_install: true }, '已开启高风险技能强制拦截')
                }
              }}
              className="h-4 w-4 accent-[#0D9468]"
            />
            <span className={cfg.block_high_risk_skill_install ? 'text-emerald-700' : 'text-amber-600'}>
              {cfg.block_high_risk_skill_install ? '已开启拦截' : '已关闭'}
            </span>
          </label>
        </div>

        {confirmCloseHighRisk && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
            <div>
              <strong>确认关闭高风险技能安装管控？</strong> 关闭后成员导入高风险技能将不再被强制拦截，请确认企业安全要求。
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmCloseHighRisk(false)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1 font-medium text-amber-800"
              >
                保持开启
              </button>
              <button
                onClick={() => {
                  setConfirmCloseHighRisk(false)
                  save({ block_high_risk_skill_install: false }, '已关闭管控：端侧恢复为可继续安装')
                }}
                className="rounded-lg bg-rose-600 px-3 py-1 font-medium text-white"
              >
                确认关闭
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Section 2: 沙箱默认权限与防泄密 */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <Lock className="h-4 w-4 text-[#0B7A56]" />
            默认权限与沙箱护栏
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <div className="mb-1.5 block font-medium text-[#1D2129]">会话默认执行权限档位</div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'default_safe', label: '默认权限（高危动作需确认）' },
                  { id: 'full_access', label: '完全访问（隔离容器免打断）' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => save({ default_permission_mode: m.id })}
                    className={`rounded-lg border px-3 py-2 text-left font-medium ${
                      cfg.default_permission_mode === m.id
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <label
              htmlFor="security-sandbox-backup"
              className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5"
            >
              <div>
                <div className="font-medium text-[#1D2129]">修改文件前自动创建备份</div>
                <div className="text-[11px] text-[#86909C]">防止 Agent 脚本误覆盖工作空间中的已有文件</div>
              </div>
              <input
                id="security-sandbox-backup"
                name="sandbox_file_backup"
                type="checkbox"
                checked={!!cfg.sandbox_file_backup}
                onChange={(e) => save({ sandbox_file_backup: e.target.checked })}
                className="h-4 w-4 accent-[#0D9468]"
              />
            </label>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <EyeOff className="h-4 w-4 text-emerald-600" />
            防泄密脱敏与跨会话长期记忆
          </div>
          <div className="space-y-3 text-xs">
            <label
              htmlFor="security-sensitive-redaction"
              className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5"
            >
              <div>
                <div className="font-medium text-[#1D2129]">回答输出敏感信息自动脱敏（DLP）</div>
                <div className="text-[11px] text-[#86909C]">自动掩码中国手机号、身份证号、API Key 与 PEM 私钥</div>
              </div>
              <input
                id="security-sensitive-redaction"
                name="sensitive_data_redaction"
                type="checkbox"
                checked={!!cfg.sensitive_data_redaction}
                onChange={(e) => save({ sensitive_data_redaction: e.target.checked })}
                className="h-4 w-4 accent-[#0D9468]"
              />
            </label>

            <label
              htmlFor="security-memory-enabled"
              className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5"
            >
              <div>
                <div className="font-medium text-[#1D2129]">允许员工启用跨会话长期记忆</div>
                <div className="text-[11px] text-[#86909C]">记忆按员工账号严格隔离，支持手动增删、确认待定与一键清空</div>
              </div>
              <input
                id="security-memory-enabled"
                name="memory_enabled"
                type="checkbox"
                checked={cfg.memory_enabled !== false}
                onChange={(e) => save({ memory_enabled: e.target.checked })}
                className="h-4 w-4 accent-[#0D9468]"
              />
            </label>

            {/* Enterprise Custom Confidential Dictionary */}
            <div className="space-y-2 rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#1D2129]">企业自定义保密词库（即时生效）</div>
                  <div className="text-[11px] text-[#86909C]">命中后自动替换为 [企业保密词已脱敏]，覆盖对话输出与外部分享快照</div>
                </div>
                <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#52525B]">
                  {(cfg.custom_dlp_terms || []).length} 个词条
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  id="security-custom-dlp-term"
                  name="custom_dlp_term"
                  aria-label="新增企业自定义保密词"
                  value={newDlpTerm}
                  onChange={(e) => setNewDlpTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const val = newDlpTerm.trim()
                      if (val.length < 2) return
                      const cur: string[] = Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []
                      if (cur.includes(val)) return
                      setNewDlpTerm('')
                      save({ custom_dlp_terms: [...cur, val] }, `已将「${val}」加入企业保密词库`)
                    }
                  }}
                  placeholder="输入机密项目代号、核心客户名或底价词，回车添加..."
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const val = newDlpTerm.trim()
                    if (val.length < 2) {
                      notify('保密词条至少需要 2 个字符')
                      return
                    }
                    const cur: string[] = Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []
                    if (cur.includes(val)) return
                    setNewDlpTerm('')
                    save({ custom_dlp_terms: [...cur, val] }, `已将「${val}」加入企业保密词库`)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                >
                  <Plus className="h-3 w-3" />
                  添加
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []).length === 0 ? (
                  ['核心客户底价', '高管薪资明细', '未公开财报'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => save({ custom_dlp_terms: [preset] }, `已添加示例保密词「${preset}」`)}
                      className="rounded-md border border-dashed border-black/[0.15] bg-white px-2 py-0.5 text-[10.5px] text-[#71717A] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      + 试加：{preset}
                    </button>
                  ))
                ) : (
                  (cfg.custom_dlp_terms as string[]).map((term) => (
                    <span
                      key={term}
                      className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#EEF7F3] px-2 py-0.5 text-[11px] font-medium text-[#0B7A56]"
                    >
                      {term}
                      <button
                        type="button"
                        aria-label={`移除保密词 ${term}`}
                        onClick={() => {
                          const next = (cfg.custom_dlp_terms as string[]).filter((x) => x !== term)
                          save({ custom_dlp_terms: next }, `已移除保密词「${term}」`)
                        }}
                        className="rounded p-0.5 hover:bg-white/70"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Live DLP & SSRF Defense Self-Test Workbench */}
      <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <FlaskConical className="h-4 w-4 text-[#0D9468]" />
            安全防线实弹演练台（DLP 脱敏 + 双层 SSRF 预检）
          </div>
          <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
            实时调用 Go 策略引擎 · 仅限超管
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* DLP Tester */}
          <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1D2129]">1. DLP 敏感信息脱敏实测</span>
              <button
                type="button"
                disabled={testingSec || !dlpInput.trim()}
                onClick={() => runSecurityTest('dlp')}
                className="rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                实弹脱敏
              </button>
            </div>
            <textarea
              id="security-dlp-input"
              name="dlp_test_text"
              aria-label="DLP 敏感信息脱敏测试文本"
              rows={3}
              value={dlpInput}
              onChange={(e) => setDlpInput(e.target.value)}
              placeholder="粘贴包含手机号、身份证号、OpenAI/企坞/阿里云/腾讯云密钥或 PEM 私钥的文本..."
              className="w-full rounded-lg border border-[#E5E7EB] bg-white p-2.5 font-mono text-[11px] text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
            />
            {dlpResult && (
              <div className="space-y-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-3">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#0B7A56]">
                  <span>命中 {dlpResult.hits} 处敏感信息</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                    手机 {dlpResult.breakdown?.phones || 0}
                  </span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                    身份证 {dlpResult.breakdown?.id_cards || 0}
                  </span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                    密钥 {dlpResult.breakdown?.secret_tokens || 0}
                  </span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                    私钥 {dlpResult.breakdown?.private_keys || 0}
                  </span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#0B7A56]">
                    保密词 {dlpResult.breakdown?.custom_terms || 0}
                  </span>
                </div>
                <div className="break-all rounded bg-white p-2 font-mono text-[11px] text-[#1D2129]">
                  {dlpResult.redacted}
                </div>
              </div>
            )}
          </div>

          {/* SSRF Tester */}
          <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                <Globe className="h-3.5 w-3.5 text-[#0D9468]" />
                2. 双层 SSRF URL 拦截预检
              </span>
              <button
                type="button"
                disabled={testingSec || !ssrfUrl.trim()}
                onClick={() => runSecurityTest('ssrf')}
                className="rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                检测 URL
              </button>
            </div>
            <input
              id="security-ssrf-url"
              name="ssrf_test_url"
              aria-label="SSRF 预检目标 URL"
              value={ssrfUrl}
              onChange={(e) => setSsrfUrl(e.target.value)}
              placeholder="输入任意 URL 测试外网抓取与内网插件两套 SSRF 防线..."
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-[11px] text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              {[
                { label: 'AWS 元数据', url: 'http://169.254.169.254/latest/meta-data/' },
                { label: '内部容器 RustFS', url: 'http://corpdock-rustfs:9000' },
                { label: '企业局域网 ERP', url: 'http://192.168.1.50:8080/mcp' },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    setSsrfUrl(s.url)
                    runSecurityTest('ssrf', s.url)
                  }}
                  className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  试测：{s.label}
                </button>
              ))}
            </div>
            {ssrfResult && (
              <div className="space-y-1.5 rounded-lg border border-[#EAECEF] bg-white p-3 text-[11px]">
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 font-medium text-[#4E5969]">外网抓取/网页导入防线：</span>
                  <span className={ssrfResult.external_crawl_allowed ? 'text-emerald-700' : 'text-rose-600'}>
                    {ssrfResult.external_crawl_allowed ? '✓ 放行' : '⛔ 已拦截'} · {ssrfResult.external_crawl_message}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2 border-t border-[#F2F3F5] pt-1.5">
                  <span className="shrink-0 font-medium text-[#4E5969]">MCP / 插件端点防线：</span>
                  <span className={ssrfResult.service_endpoint_allowed ? 'text-emerald-700' : 'text-rose-600'}>
                    {ssrfResult.service_endpoint_allowed ? '✓ 放行' : '⛔ 已拦截'} · {ssrfResult.service_endpoint_message}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section 4: Built-in SSRF & Network Guard Info */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs text-emerald-900">
        <div className="flex items-center gap-2 font-semibold">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          已内置开启的企业级底层纵深防线（强制生效，不可绕过）
        </div>
        <div className="mt-2 grid gap-2 text-[11px] md:grid-cols-3">
          <div>• <strong>大脑在外 / 沙盒在内</strong>：API Key 与 MCP 凭据 AES-256-GCM 仅留在 Go 控制面，零入箱。</div>
          <div>• <strong>SSRF 双向防线</strong>：外网抓取拦截私网/回环 IP；插件配置瞬时阻断 169.254 / 100.100 云元数据。</div>
          <div>• <strong>SQL 部门硬隔离</strong>：知识库检索与阅读在 PostgreSQL 查询层前置过滤，防跨部门越权。</div>
        </div>
      </div>
    </div>
  )
}
