import { useEffect, useState } from 'react'
import { Ban, BookOpen, CheckCircle2, ChevronDown, ChevronUp, Copy, Download, EyeOff, FileArchive, FileText, FlaskConical, Globe, Link2, Lock, Plus, Printer, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { apiJSON, downloadWithAuth } from '../lib/api'
import { Pagination, Switch } from './ui'
import { paginateItems } from '../lib/pagination'
import { ENTERPRISE_DLP_PRESET_PACKS, mergeDLPTerms } from '../lib/dlpPresets'
import { generateEnterpriseAIPolicyMarkdown } from '../lib/aiPolicyGenerator'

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
  const [compliance, setCompliance] = useState<{
    generated_at: string
    generated_by: string
    score: number
    grade: string
    checks: Array<{ id: string; name: string; passed: boolean; score: number; max: number; detail: string }>
    metrics: Record<string, number>
    report_markdown: string
  } | null>(null)
  const [showComplianceMatrix, setShowComplianceMatrix] = useState(false)
  const [sharesData, setSharesData] = useState<{
    active_count: number
    revoked_count: number
    expired_count: number
    total_views: number
    items: Array<{
      id: string
      token: string
      share_path: string
      title: string
      creator_name: string
      dept_name: string
      view_count: number
      expires_at?: string | null
      status: string
      created_at: string
    }>
  } | null>(null)
  const [loadingShares, setLoadingShares] = useState(false)
  const [sharesPage, setSharesPage] = useState(1)
  const [sharesPageSize, setSharesPageSize] = useState(10)
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false)
  const [revokingToken, setRevokingToken] = useState('')
  const [showPolicyPanel, setShowPolicyPanel] = useState(false)
  const [policyCompanyName, setPolicyCompanyName] = useState('本公司')
  const [policyKBs, setPolicyKBs] = useState<Array<{ id: string; name: string }>>([])
  const [policyTargetKB, setPolicyTargetKB] = useState('')
  const [savingPolicyToKB, setSavingPolicyToKB] = useState(false)

  async function togglePolicyPanel() {
    const next = !showPolicyPanel
    setShowPolicyPanel(next)
    if (next && policyKBs.length === 0) {
      try {
        const [kbRes, brandRes] = await Promise.all([
          apiJSON<{ items: Array<{ id: string; name: string }> }>('/api/v1/knowledge-bases').catch(() => ({ items: [] })),
          apiJSON<{ company_name?: string }>('/api/v1/workspace/branding').catch(() => ({} as { company_name?: string })),
        ])
        const list = kbRes.items || []
        setPolicyKBs(list)
        if (list.length > 0 && !policyTargetKB) setPolicyTargetKB(list[0].id)
        if (brandRes.company_name && brandRes.company_name.trim()) {
          setPolicyCompanyName(brandRes.company_name.trim())
        }
      } catch {
        // ignore
      }
    }
  }

  function currentPolicyMarkdown() {
    return generateEnterpriseAIPolicyMarkdown({
      companyName: policyCompanyName,
      dlpEnabled: !!cfg.sensitive_data_redaction,
      customDlpTermCount: Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms.length : 0,
      blockHighRiskSkill: !!cfg.block_high_risk_skill_install,
      defaultPermissionMode: String(cfg.default_permission_mode || 'default_safe'),
      memoryEnabled: cfg.memory_enabled !== false,
      memoryWriteMode: String(cfg.memory_write_mode || 'explicit_only'),
      complianceScore: compliance?.score,
      complianceGrade: compliance?.grade,
    })
  }

  async function savePolicyToKB() {
    if (!policyTargetKB) {
      notify('请先选择一个目标企业知识库')
      return
    }
    setSavingPolicyToKB(true)
    try {
      const md = currentPolicyMarkdown()
      const filename = `${policyCompanyName.trim() || '企业'}-AI办公安全与合规管理制度-${new Date().toISOString().slice(0, 10)}.md`
      await apiJSON(`/api/v1/knowledge-bases/${encodeURIComponent(policyTargetKB)}/documents`, {
        method: 'POST',
        body: JSON.stringify({ filename, content: md }),
      })
      notify(`《${filename}》已一键存入企业知识库，员工现在可直接向 AI 提问查询`)
    } catch (e: any) {
      notify('存入知识库失败：' + (e?.message || '请检查部门权限'))
    } finally {
      setSavingPolicyToKB(false)
    }
  }

  async function loadShares() {
    setLoadingShares(true)
    try {
      const res = await apiJSON<any>('/api/v1/shares')
      if (res && Array.isArray(res.items)) setSharesData(res)
    } catch {
      // ignore
    } finally {
      setLoadingShares(false)
    }
  }

  async function revokeSingleShare(token: string) {
    setRevokingToken(token)
    try {
      await apiJSON(`/api/v1/shares/${encodeURIComponent(token)}`, { method: 'DELETE' })
      notify('该对外分享链接已即时作废')
      await loadShares()
    } catch (e: any) {
      notify('作废失败：' + (e?.message || '请稍后重试'))
    } finally {
      setRevokingToken('')
    }
  }

  async function revokeAllShares() {
    try {
      const res = await apiJSON<{ revoked_count: number }>('/api/v1/shares/revoke-all', { method: 'POST' })
      setConfirmRevokeAll(false)
      notify(`已一键作废全公司 ${res.revoked_count || 0} 条生效外链并记录审计日志`)
      await loadShares()
    } catch (e: any) {
      notify('一键作废失败：' + (e?.message || '仅超管可执行'))
    }
  }

  async function loadCompliance() {
    try {
      const res = await apiJSON<any>('/api/v1/security/compliance-report')
      if (res && typeof res.score === 'number') setCompliance(res)
    } catch {}
  }

  function exportComplianceMarkdown() {
    if (!compliance?.report_markdown) return
    const blob = new Blob([compliance.report_markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-ai-compliance-report-${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
    notify('企业 AI 安全合规自检报告（Markdown）已导出')
  }

  function printComplianceCertificate() {
    if (!compliance) return
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    const rows = (compliance.checks || [])
      .map(
        (c) => `<tr>
          <td>${esc(c.name)}</td>
          <td style="color:${c.passed ? '#0B7A56' : '#B45309'};font-weight:600">${c.passed ? '✓ 已达标' : '△ 建议加固'}</td>
          <td style="text-align:center">${c.score} / ${c.max}</td>
          <td>${esc(c.detail)}</td>
        </tr>`,
      )
      .join('')
    const m = compliance.metrics || {}
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>企业 AI 安全合规自检证明 - 企坞 CorpDock</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#18181B;margin:32px auto;max-width:860px;line-height:1.6}
  .hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0D9468;padding-bottom:16px;margin-bottom:20px}
  .badge{background:#EEF7F3;color:#0B7A56;border:1px solid #C5E6D8;border-radius:12px;padding:10px 18px;text-align:center}
  .badge strong{display:block;font-size:26px;line-height:1.1}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
  .kpi{border:1px solid #E5E7EB;border-radius:8px;padding:10px 12px;background:#FAFAFA}
  .kpi small{color:#71717A;font-size:11px;display:block}
  .kpi b{font-size:18px;color:#18181B}
  table{width:100%;border-collapse:collapse;margin-top:12px;font-size:12.5px}
  th,td{border:1px solid #E5E7EB;padding:8px 10px;text-align:left;vertical-align:top}
  th{background:#F8FAFC;color:#3F3F46}
  .foot{margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#71717A;border-top:1px dashed #D4D4D8;padding-top:14px}
  @media print{body{margin:12mm}}
</style></head><body>
  <div class="hdr">
    <div>
      <div style="font-size:12px;color:#0B7A56;font-weight:600">企坞 CorpDock · 企业级 AI 安全合规自检证明</div>
      <h1 style="margin:4px 0 6px;font-size:22px">企业内部 AI 系统安全与防泄密合规报告</h1>
      <div style="font-size:12px;color:#52525B">生成时间：${esc(compliance.generated_at)} ｜ 核验人：${esc(compliance.generated_by)}</div>
    </div>
    <div class="badge"><small>综合合规评级</small><strong>${esc(compliance.grade)} · ${compliance.score}分</strong></div>
  </div>
  <div class="grid">
    <div class="kpi"><small>近 30 天审计留痕</small><b>${m.audit_logs_30d ?? 0} 条</b></div>
    <div class="kpi"><small>越权访问拦截</small><b>${m.rbac_blocks_30d ?? 0} 次</b></div>
    <div class="kpi"><small>在册 / 离职秒停</small><b>${m.total_users ?? 0} / ${m.disabled_users ?? 0}</b></div>
    <div class="kpi"><small>密文托管凭据</small><b>${m.credentials_count ?? 0} 项</b></div>
  </div>
  <h2 style="font-size:15px;margin:18px 0 8px">7 维安全与合规防线核验明细</h2>
  <table><thead><tr><th style="width:22%">核验维度</th><th style="width:13%">状态</th><th style="width:10%;text-align:center">得分</th><th>实时核验说明</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="foot"><span>本报告由企坞（CorpDock）根据实时策略与近 30 天审计库自动签发，可用于客户审厂与内部合规归档。</span><span>企业确认签章：_______________</span></div>
  <script>window.onload=function(){window.print();}</script>
</body></html>`
    const win = window.open('', '_blank', 'width=960,height=780')
    if (win) {
      win.document.open()
      win.document.write(html)
      win.document.close()
    } else {
      notify('请允许浏览器弹出打印窗口，或改用「导出合规报告 (.md)」')
    }
  }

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
    loadCompliance()
    loadShares()
  }, [])

  async function save(patch: Record<string, any>, msg = '安全中心全局策略已即时生效并写入审计日志') {
    const updated = await apiJSON<any>('/api/v1/security/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
    setCfg(updated)
    notify(msg)
    loadCompliance()
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 p-6">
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

      {/* Section 0: Enterprise AI Compliance Self-Assessment & Printable Certificate */}
      {compliance && (
        <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-14 flex-col items-center justify-center rounded-xl bg-[#0D9468] text-white">
                <span className="text-base font-bold leading-none">{compliance.grade}</span>
                <span className="mt-0.5 text-[10px] opacity-90">{compliance.score}/100</span>
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                  <span>企业 AI 安全合规自检评级</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#0B7A56] shadow-2xs">
                    {compliance.checks.filter((c) => c.passed).length} / {compliance.checks.length} 项达标
                  </span>
                </div>
                <p className="mt-0.5 text-[11.5px] text-[#4E5969]">
                  实时汇总 DLP 脱敏、SSRF 防护、AES-256-GCM 密文托管与近 30 天审计实绩，一键导出客户审厂/招投标合规证明。
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowComplianceMatrix((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                {showComplianceMatrix ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                {showComplianceMatrix ? '收起明细' : '查看 7 维核验'}
              </button>
              <button
                type="button"
                onClick={exportComplianceMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#1D2129] hover:bg-[#F4F5F7]"
              >
                <Download className="h-3.5 w-3.5" />
                导出报告 (.md)
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadWithAuth(
                    '/api/v1/security/compliance-pack',
                    `corpdock-compliance-pack-${new Date().toISOString().slice(0, 10)}.zip`,
                  )
                    .then(() => notify('企业合规举证打包 ZIP（含 5 份报告台账与 SHA-256 校验清单）已导出'))
                    .catch((e) => notify('导出举证包失败：' + (e?.message || '仅超管可执行')))
                }
                title="一键打包 7 维合规报告、30 天审计日志、计费对账、外链台账、零密钥配置备份与 SHA256SUMS.txt"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-white px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                <FileArchive className="h-3.5 w-3.5" />
                打包举证 ZIP
              </button>
              <button
                type="button"
                onClick={togglePolicyPanel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-white px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                <FileText className="h-3.5 w-3.5" />
                {showPolicyPanel ? '收起制度生成器' : '生成 AI 使用制度'}
              </button>
              <button
                type="button"
                onClick={printComplianceCertificate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                <Printer className="h-3.5 w-3.5" />
                打印 / 存 PDF 证明
              </button>
            </div>
          </div>

          {showPolicyPanel && (
            <div className="mt-3 space-y-3 rounded-xl border border-[#C5E6D8] bg-white p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                    <BookOpen className="h-4 w-4 text-[#0D9468]" />
                    <span>《企业 AI 办公安全与合规管理制度》一键生成器</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#86909C]">
                    自动融合当前 DLP 脱敏、审批模式、技能拦截与安全评分，可直接发全员或一键存入知识库供员工问答溯源。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(currentPolicyMarkdown()).catch(() => {})
                      notify('企业 AI 使用管理制度（Markdown）已复制')
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#EAECEF] bg-[#FAFAFA] px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Copy className="h-3 w-3" />
                    复制 Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const md = currentPolicyMarkdown()
                      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `corpdock-ai-usage-policy-${new Date().toISOString().slice(0, 10)}.md`
                      a.click()
                      URL.revokeObjectURL(url)
                      notify('企业 AI 使用管理制度文档 (.md) 已下载')
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#EAECEF] bg-[#FAFAFA] px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Download className="h-3 w-3" />
                    下载 .md
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-2.5">
                <label htmlFor="policy-company-name" className="text-[11px] font-medium text-[#4E5969]">
                  企业名称
                </label>
                <input
                  id="policy-company-name"
                  name="policy_company_name"
                  value={policyCompanyName}
                  onChange={(e) => setPolicyCompanyName(e.target.value)}
                  className="h-7 w-40 rounded-md border border-[#E5E7EB] bg-white px-2 text-xs text-[#1D2129]"
                  placeholder="例如：星辰科技有限公司"
                />
                {policyKBs.length > 0 && (
                  <>
                    <label htmlFor="policy-target-kb" className="ml-1 text-[11px] font-medium text-[#4E5969]">
                      存入知识库
                    </label>
                    <select
                      id="policy-target-kb"
                      name="policy_target_kb"
                      value={policyTargetKB}
                      onChange={(e) => setPolicyTargetKB(e.target.value)}
                      className="h-7 rounded-md border border-[#E5E7EB] bg-white px-2 text-xs text-[#1D2129]"
                    >
                      {policyKBs.map((kb) => (
                        <option key={kb.id} value={kb.id}>
                          {kb.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={savingPolicyToKB}
                      onClick={savePolicyToKB}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-[#0D9468] px-2.5 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                    >
                      <BookOpen className="h-3 w-3" />
                      {savingPolicyToKB ? '入库中...' : '一键存入企业知识库'}
                    </button>
                  </>
                )}
              </div>

              <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#EAECEF] bg-[#FAFAFB] p-3 font-mono text-[11px] leading-relaxed text-[#4E5969]">
                {currentPolicyMarkdown()}
              </pre>
            </div>
          )}

          {showComplianceMatrix && (
            <div className="mt-3 grid gap-2 border-t border-[#C5E6D8] pt-3 sm:grid-cols-2">
              {compliance.checks.map((c) => (
                <div
                  key={c.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-black/[0.06] bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-[#1D2129]">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.passed ? 'bg-[#0D9468]' : 'bg-amber-500'}`} />
                      <span>{c.name}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#4E5969]">{c.detail}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                      c.passed ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {c.score}/{c.max}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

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
          <div className="inline-flex shrink-0 items-center gap-2.5 text-xs font-medium">
            <span className={cfg.block_high_risk_skill_install ? 'text-emerald-700' : 'text-amber-600'}>
              {cfg.block_high_risk_skill_install ? '已开启拦截' : '已关闭'}
            </span>
            <Switch
              id="security-block-high-risk"
              ariaLabel="客户端禁止安装高风险技能"
              checked={!!cfg.block_high_risk_skill_install}
              onChange={(next) => {
                if (!next) {
                  setConfirmCloseHighRisk(true)
                } else {
                  save({ block_high_risk_skill_install: true }, '已开启高风险技能强制拦截')
                }
              }}
            />
          </div>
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
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-3">
              <div>
                <div className="font-medium text-[#1D2129]">修改文件前自动创建备份</div>
                <div className="text-[11px] text-[#86909C]">防止 Agent 脚本误覆盖工作空间中的已有文件</div>
              </div>
              <Switch
                id="security-sandbox-backup"
                ariaLabel="修改文件前自动创建备份"
                checked={!!cfg.sandbox_file_backup}
                onChange={(next) => save({ sandbox_file_backup: next })}
              />
            </div>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <EyeOff className="h-4 w-4 text-emerald-600" />
            防泄密脱敏与跨会话长期记忆
          </div>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-3">
              <div>
                <div className="font-medium text-[#1D2129]">回答输出敏感信息自动脱敏（DLP）</div>
                <div className="text-[11px] text-[#86909C]">自动掩码中国手机号、身份证号、API Key 与 PEM 私钥</div>
              </div>
              <Switch
                id="security-sensitive-redaction"
                ariaLabel="回答输出敏感信息自动脱敏"
                checked={!!cfg.sensitive_data_redaction}
                onChange={(next) => save({ sensitive_data_redaction: next })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-3">
              <div>
                <div className="font-medium text-[#1D2129]">允许员工启用跨会话长期记忆</div>
                <div className="text-[11px] text-[#86909C]">记忆按员工账号严格隔离，支持手动增删、确认待定与一键清空</div>
              </div>
              <Switch
                id="security-memory-enabled"
                ariaLabel="允许员工启用跨会话长期记忆"
                checked={cfg.memory_enabled !== false}
                onChange={(next) => save({ memory_enabled: next })}
              />
            </div>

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
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[10.5px] font-medium text-[#71717A]">行业词库一键导入：</span>
                {ENTERPRISE_DLP_PRESET_PACKS.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    title={pack.description}
                    onClick={() => {
                      const cur: string[] = Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []
                      const { next, addedCount } = mergeDLPTerms(cur, pack.terms)
                      if (addedCount === 0) {
                        notify(`「${pack.label}」词条已全部在保密词库中`)
                        return
                      }
                      save({ custom_dlp_terms: next }, `已一键导入「${pack.label}」新增 ${addedCount} 个保密词条`)
                    }}
                    className="rounded-md border border-[#C5E6D8] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3]"
                  >
                    + {pack.label} ({pack.terms.length})
                  </button>
                ))}
                {(Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => save({ custom_dlp_terms: [] }, '已清空企业自定义保密词库')}
                    className="ml-auto rounded-md border border-rose-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    清空词库
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []).length === 0 ? (
                  <span className="text-[11px] text-[#86909C]">当前尚未配置自定义词条，可手动录入或点击上方行业词库一键导入。</span>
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

      {/* Section 3.5: Enterprise External Share Links Governance Console */}
      <div className="rounded-xl border border-[#EAECEF] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-[#0D9468]" />
            <div>
              <div className="text-sm font-semibold text-[#1D2129]">企业外链分享管控台</div>
              <div className="text-[11px] text-[#86909C]">
                统一查看全公司对外分享的只读脱敏报告链接、访问次数与有效期，支持单条作废或紧急熔断。
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[#C5E6D8] bg-[#EEF7F3] px-2.5 py-0.5 text-[11px] font-medium text-[#0B7A56]">
              生效中 {sharesData?.active_count ?? 0} 条 · 累计浏览 {sharesData?.total_views ?? 0} 次
            </span>
            <button
              type="button"
              onClick={loadShares}
              disabled={loadingShares}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingShares ? 'animate-spin' : ''}`} />
              刷新
            </button>
            {(sharesData?.active_count ?? 0) > 0 && !confirmRevokeAll && (
              <button
                type="button"
                onClick={() => setConfirmRevokeAll(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <Ban className="h-3.5 w-3.5" />
                一键作废全部外链
              </button>
            )}
            {confirmRevokeAll && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs text-rose-800">
                <span>确认作废全部 {sharesData?.active_count ?? 0} 条外链？</span>
                <button
                  type="button"
                  onClick={revokeAllShares}
                  className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700"
                >
                  确认作废
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRevokeAll(false)}
                  className="rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] text-[#4E5969]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 overflow-x-auto rounded-lg border border-[#EAECEF]">
          {!sharesData || sharesData.items.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#86909C]">
              当前暂无对外分享链接。员工在对话页点击「分享」生成的脱敏只读外链会自动汇聚于此受控审计。
            </div>
          ) : (() => {
            const pagedShares = paginateItems(sharesData.items, sharesPage, sharesPageSize)
            return (
              <>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#EAECEF] bg-[#F7F8FA] text-[11px] text-[#86909C]">
                    <tr>
                      <th className="px-3 py-2 font-medium">分享报告标题</th>
                      <th className="px-3 py-2 font-medium whitespace-nowrap">创建人 / 部门</th>
                      <th className="px-3 py-2 font-medium whitespace-nowrap">浏览 / 有效期</th>
                      <th className="px-3 py-2 text-right font-medium whitespace-nowrap">状态 / 操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F3F5]">
                    {pagedShares.items.map((sh) => (
                      <tr key={sh.id} className="hover:bg-[#FAFAFB]">
                        <td className="max-w-xs truncate px-3 py-2 font-medium text-[#1D2129]" title={sh.title}>
                          {sh.title}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-[#4E5969]">
                          {sh.creator_name}
                          <span className="ml-1.5 text-[10px] text-[#86909C]">{sh.dept_name}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[#4E5969]">
                          {sh.view_count} 次 · {sh.expires_at ? new Date(sh.expires_at).toLocaleDateString() : '长期有效'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-2">
                            {sh.status === 'active' ? (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">生效中</span>
                            ) : sh.status === 'expired' ? (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">已过期</span>
                            ) : (
                              <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] font-medium text-[#86909C]">已作废</span>
                            )}
                            {sh.status === 'active' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(`${window.location.origin}${sh.share_path}`)
                                    notify('已复制脱敏只读外链地址')
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[11px] text-[#4E5969] hover:text-[#0B7A56]"
                                >
                                  <Copy className="h-3 w-3" />
                                  复制
                                </button>
                                <button
                                  type="button"
                                  disabled={revokingToken === sh.token}
                                  onClick={() => revokeSingleShare(sh.token)}
                                  className="text-[11px] font-medium text-rose-600 hover:underline disabled:opacity-50"
                                >
                                  {revokingToken === sh.token ? '作废中...' : '作废'}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t border-[#F2F3F5] bg-[#FAFAFB] px-3 py-2">
                  <Pagination
                    total={pagedShares.total}
                    page={pagedShares.page}
                    pageSize={pagedShares.pageSize}
                    onPageChange={setSharesPage}
                    onPageSizeChange={(size) => {
                      setSharesPageSize(size)
                      setSharesPage(1)
                    }}
                    pageSizeOptions={[10, 20, 50]}
                    compact
                    unit="条外链"
                  />
                </div>
              </>
            )
          })()}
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
