import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  Button,
  Col,
  Descriptions,
  Divider,
  Dropdown,
  Empty,
  Input,
  Popconfirm,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  BookOutlined,
  CheckCircleOutlined,
  CopyOutlined,
  DownOutlined,
  DownloadOutlined,
  ExperimentOutlined,
  EyeInvisibleOutlined,
  FileTextOutlined,
  FileZipOutlined,
  GlobalOutlined,
  LinkOutlined,
  LockOutlined,
  PlusOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
  UpOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import { apiJSON, downloadWithAuth } from '../lib/api'
import { PageHeader, SurfaceCard, Switch } from './ui'
import { ENTERPRISE_DLP_PRESET_PACKS, mergeDLPTerms } from '../lib/dlpPresets'
import { generateEnterpriseAIPolicyMarkdown } from '../lib/aiPolicyGenerator'

interface ShareItem {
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
}

export default function SecurityCenterPage() {
  const [messageApi, contextHolder] = message.useMessage()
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
    items: ShareItem[]
  } | null>(null)
  const [loadingShares, setLoadingShares] = useState(false)
  const [revokingToken, setRevokingToken] = useState('')
  const [showPolicyPanel, setShowPolicyPanel] = useState(false)
  const [policyCompanyName, setPolicyCompanyName] = useState('本公司')
  const [policyKBs, setPolicyKBs] = useState<Array<{ id: string; name: string }>>([])
  const [policyTargetKB, setPolicyTargetKB] = useState('')
  const [savingPolicyToKB, setSavingPolicyToKB] = useState(false)

  function notify(msg: string, type: 'success' | 'warning' | 'error' = 'success') {
    messageApi[type](msg)
  }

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
      notify('请先选择一个目标企业知识库', 'warning')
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
      notify('存入知识库失败：' + (e?.message || '请检查部门权限'), 'error')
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
      notify('作废失败：' + (e?.message || '请稍后重试'), 'error')
    } finally {
      setRevokingToken('')
    }
  }

  async function revokeAllShares() {
    try {
      const res = await apiJSON<{ revoked_count: number }>('/api/v1/shares/revoke-all', { method: 'POST' })
      notify(`已一键作废全公司 ${res.revoked_count || 0} 条生效外链并记录审计日志`)
      await loadShares()
    } catch (e: any) {
      notify('一键作废失败：' + (e?.message || '仅超管可执行'), 'error')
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
          <td style="color:${c.passed ? '#0B7A56' : '#B45309'};font-weight:600">${c.passed ? '已达标' : '建议加固'}</td>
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
  .badge{background:#EEF7F3;color:#0B7A56;border:1px solid #C5E6D8;border-radius:8px;padding:10px 18px;text-align:center}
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
      notify('请允许浏览器弹出打印窗口，或改用「导出合规报告 (.md)」', 'warning')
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
      notify('演练测试失败：' + (e?.message || '未知错误'), 'error')
    } finally {
      setTestingSec(false)
    }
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

  function addCustomDlpTerm() {
    const val = newDlpTerm.trim()
    if (val.length < 2) {
      notify('保密词条至少需要 2 个字符', 'warning')
      return
    }
    const cur: string[] = Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []
    if (cur.includes(val)) return
    setNewDlpTerm('')
    save({ custom_dlp_terms: [...cur, val] }, `已将「${val}」加入企业保密词库`)
  }

  const shareColumns: ColumnsType<ShareItem> = [
    {
      title: '分享报告标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (title: string) => <span className="font-medium text-[#1F2329]">{title}</span>,
    },
    {
      title: '创建人 / 部门',
      key: 'creator',
      width: 180,
      render: (_: any, sh) => (
        <span className="text-xs text-[#4E5969]">
          {sh.creator_name}
          {sh.dept_name && <span className="ml-1.5 text-[11px] text-[#8F959E]">{sh.dept_name}</span>}
        </span>
      ),
    },
    {
      title: '浏览 / 有效期',
      key: 'views',
      width: 180,
      render: (_: any, sh) => (
        <span className="font-mono text-xs text-[#4E5969]">
          {sh.view_count} 次 · {sh.expires_at ? new Date(sh.expires_at).toLocaleDateString() : '长期有效'}
        </span>
      ),
    },
    {
      title: '状态 / 操作',
      key: 'status',
      align: 'right',
      width: 200,
      render: (_: any, sh) => (
        <Space size={6}>
          {sh.status === 'active' ? (
            <Tag color="success" variant="filled" className="m-0">
              生效中
            </Tag>
          ) : sh.status === 'expired' ? (
            <Tag color="warning" variant="filled" className="m-0">
              已过期
            </Tag>
          ) : (
            <Tag variant="filled" className="m-0">
              已作废
            </Tag>
          )}
          {sh.status === 'active' && (
            <>
              <Button
                type="link"
                size="small"
                icon={<CopyOutlined />}
                className="px-1"
                onClick={async () => {
                  const ok = await copyTextReliable(`${window.location.origin}${sh.share_path}`)
                  notify(ok ? '已复制脱敏只读外链地址' : '复制失败，请手动选中复制')
                }}
              >
                复制
              </Button>
              <Button
                type="link"
                size="small"
                danger
                className="px-1"
                loading={revokingToken === sh.token}
                onClick={() => revokeSingleShare(sh.token)}
              >
                作废
              </Button>
            </>
          )}
        </Space>
      ),
    },
  ]

  const dlpTerms: string[] = Array.isArray(cfg.custom_dlp_terms) ? cfg.custom_dlp_terms : []

  return (
    <div className="dock-page">
      {contextHolder}

      <PageHeader
        title="安全中心 · 综合管理"
        subtitle="统一管控全公司风险技能拦截、默认执行权限、敏感信息脱敏与偏好记忆规则。"
      />

      {/* Section 0: Enterprise AI Compliance Self-Assessment & Printable Certificate */}
      {compliance && (
        <SurfaceCard>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-16 flex-col items-center justify-center rounded-md bg-[#0D9468] text-white">
                <span className="text-base font-bold leading-none">{compliance.grade}</span>
                <span className="mt-1 font-mono text-[10px] opacity-90">{compliance.score}/100</span>
              </div>
              <div>
                <Space size={8} wrap>
                  <span className="text-sm font-semibold text-[#1F2329]">企业 AI 安全合规自检评级</span>
                  <Tag color="success" variant="filled" className="m-0">
                    {compliance.checks.filter((c) => c.passed).length} / {compliance.checks.length} 项达标
                  </Tag>
                </Space>
                <p className="mt-1 mb-0 text-xs text-[#646A73]">
                  实时汇总 DLP 脱敏、SSRF 防护、AES-256-GCM 密文托管与近 30 天审计实绩，一键导出客户审厂/招投标合规证明。
                </p>
              </div>
            </div>

            <Space size={8} wrap>
              <Button
                icon={showComplianceMatrix ? <UpOutlined /> : <DownOutlined />}
                onClick={() => setShowComplianceMatrix((v) => !v)}
              >
                {showComplianceMatrix ? '收起明细' : '查看 7 维核验'}
              </Button>
              <Dropdown
                menu={{
                  items: [
                    {
                      key: 'export-md',
                      icon: <DownloadOutlined />,
                      label: '导出合规报告 (.md)',
                      onClick: exportComplianceMarkdown,
                    },
                    {
                      key: 'export-zip',
                      icon: <FileZipOutlined />,
                      label: '打包合规举证 ZIP（含 SHA-256 清单）',
                      onClick: () =>
                        downloadWithAuth(
                          '/api/v1/security/compliance-pack',
                          `corpdock-compliance-pack-${new Date().toISOString().slice(0, 10)}.zip`,
                        )
                          .then(() => notify('企业合规举证打包 ZIP（含 5 份报告台账与 SHA-256 校验清单）已导出'))
                          .catch((e) => notify('导出举证包失败：' + (e?.message || '仅超管可执行'), 'error')),
                    },
                    { type: 'divider' },
                    {
                      key: 'policy-gen',
                      icon: <FileTextOutlined />,
                      label: showPolicyPanel ? '收起 AI 使用制度生成器' : '生成《企业 AI 使用制度》',
                      onClick: togglePolicyPanel,
                    },
                  ],
                }}
              >
                <Button icon={<DownloadOutlined />}>
                  举证与制度 <DownOutlined className="text-[10px]" />
                </Button>
              </Dropdown>
              <Button type="primary" icon={<PrinterOutlined />} onClick={printComplianceCertificate}>
                打印 / 存 PDF 证明
              </Button>
            </Space>
          </div>

          {showPolicyPanel && (
            <>
              <Divider className="my-4" />
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Space size={6} className="font-semibold text-[#1F2329]">
                      <BookOutlined className="text-[#0D9468]" />
                      <span>《企业 AI 办公安全与合规管理制度》一键生成器</span>
                    </Space>
                    <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                      自动融合当前 DLP 脱敏、审批模式、技能拦截与安全评分，可直接发全员或一键存入知识库供员工问答溯源。
                    </p>
                  </div>
                  <Space size={8}>
                    <Button
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={async () => {
                        const ok = await copyTextReliable(currentPolicyMarkdown())
                        notify(
                          ok
                            ? '企业 AI 使用管理制度（Markdown）已复制'
                            : '复制失败：请检查浏览器剪贴板权限或直接下载文件',
                        )
                      }}
                    >
                      复制 Markdown
                    </Button>
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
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
                    >
                      下载 .md
                    </Button>
                  </Space>
                </div>

                <div className="flex flex-wrap items-center gap-3 rounded-md bg-[#F8F9FB] px-3.5 py-2.5">
                  <Space size={6}>
                    <label htmlFor="policy-company-name" className="font-medium text-[#4E5969]">
                      企业名称
                    </label>
                    <Input
                      id="policy-company-name"
                      name="policy_company_name"
                      size="small"
                      className="w-44"
                      value={policyCompanyName}
                      onChange={(e) => setPolicyCompanyName(e.target.value)}
                      placeholder="例如：星辰科技有限公司"
                    />
                  </Space>
                  {policyKBs.length > 0 && (
                    <Space size={6} wrap>
                      <label htmlFor="policy-target-kb" className="font-medium text-[#4E5969]">
                        存入知识库
                      </label>
                      <Select
                        id="policy-target-kb"
                        size="small"
                        className="w-44"
                        value={policyTargetKB}
                        onChange={(v) => setPolicyTargetKB(v)}
                        options={policyKBs.map((kb) => ({ value: kb.id, label: kb.name }))}
                      />
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<BookOutlined />}
                        loading={savingPolicyToKB}
                        onClick={savePolicyToKB}
                      >
                        一键存入企业知识库
                      </Button>
                    </Space>
                  )}
                </div>

                <pre className="m-0 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-[#F8F9FB] p-3 font-mono text-[11px] leading-relaxed text-[#4E5969]">
                  {currentPolicyMarkdown()}
                </pre>
              </div>
            </>
          )}

          {showComplianceMatrix && (
            <>
              <Divider className="my-4" />
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={compliance.checks}
                columns={[
                  {
                    title: '核验维度',
                    dataIndex: 'name',
                    width: 200,
                    render: (name: string, c) => (
                      <Space size={6}>
                        {c.passed ? (
                          <CheckCircleOutlined className="text-[#0D9468]" />
                        ) : (
                          <WarningOutlined className="text-[#D97706]" />
                        )}
                        <span className="font-medium text-[#1F2329]">{name}</span>
                      </Space>
                    ),
                  },
                  {
                    title: '实时核验说明',
                    dataIndex: 'detail',
                    render: (d: string) => <span className="text-xs text-[#4E5969]">{d}</span>,
                  },
                  {
                    title: '得分',
                    key: 'score',
                    width: 90,
                    align: 'right',
                    render: (_: any, c) => (
                      <Tag color={c.passed ? 'success' : 'warning'} variant="filled" className="m-0 font-mono">
                        {c.score}/{c.max}
                      </Tag>
                    ),
                  },
                ]}
              />
            </>
          )}
        </SurfaceCard>
      )}

      {/* Section 1: AI 资产安装安全 */}
      <SurfaceCard
        title={
          <Space size={6}>
            <WarningOutlined className="text-[#CF1322]" />
            <span className="text-sm font-semibold text-[#1F2329]">AI 资产安全管控（全企业端侧即时生效）</span>
          </Space>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-3xl space-y-1">
              <div className="text-xs font-semibold text-[#1F2329]">客户端禁止安装高风险技能</div>
              <p className="m-0 text-xs leading-relaxed text-[#646A73]">
                开启后，上传或导入技能经静态安全扫描判定为「高风险」时，自动阻断启用且隐藏跳过检测入口，拦截记录自动写入安全审计日志。
              </p>
            </div>
            <Space size={10}>
              <Tag color={cfg.block_high_risk_skill_install ? 'success' : 'warning'} variant="filled" className="m-0">
                {cfg.block_high_risk_skill_install ? '已开启拦截' : '已关闭'}
              </Tag>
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
            </Space>
          </div>

          {confirmCloseHighRisk && (
            <Alert
              type="warning"
              showIcon
              title="确认关闭高风险技能安装管控？"
              description="关闭后成员导入高风险技能将不再被强制拦截，请确认企业安全要求。"
              action={
                <Space size={8}>
                  <Button size="small" onClick={() => setConfirmCloseHighRisk(false)}>
                    保持开启
                  </Button>
                  <Button
                    size="small"
                    danger
                    type="primary"
                    onClick={() => {
                      setConfirmCloseHighRisk(false)
                      save({ block_high_risk_skill_install: false }, '已关闭管控：端侧恢复为可继续安装')
                    }}
                  >
                    确认关闭
                  </Button>
                </Space>
              }
            />
          )}
        </div>
      </SurfaceCard>

      {/* Section 2: 沙箱默认权限与防泄密 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <SurfaceCard
            title={
              <Space size={6}>
                <LockOutlined className="text-[#0D9468]" />
                <span className="text-sm font-semibold text-[#1F2329]">默认权限与沙箱护栏</span>
              </Space>
            }
            className="h-full"
          >
            <div className="space-y-4 text-xs">
              <div>
                <div className="mb-2 font-medium text-[#1F2329]">会话默认执行权限档位</div>
                <Radio.Group
                  block
                  optionType="button"
                  buttonStyle="solid"
                  value={cfg.default_permission_mode}
                  onChange={(e) => save({ default_permission_mode: e.target.value })}
                  options={[
                    { value: 'default_safe', label: '默认权限（高危动作需确认）' },
                    { value: 'full_access', label: '完全访问（隔离容器免打断）' },
                  ]}
                />
              </div>

              <Divider className="my-3" />

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-[#1F2329]">修改文件前自动创建备份</div>
                  <div className="mt-0.5 text-xs text-[#646A73]">防止 Agent 脚本误覆盖工作空间中的已有文件</div>
                </div>
                <Switch
                  id="security-sandbox-backup"
                  ariaLabel="修改文件前自动创建备份"
                  checked={!!cfg.sandbox_file_backup}
                  onChange={(next) => save({ sandbox_file_backup: next })}
                />
              </div>
            </div>
          </SurfaceCard>
        </Col>

        <Col xs={24} md={12}>
          <SurfaceCard
            title={
              <Space size={6}>
                <EyeInvisibleOutlined className="text-[#0D9468]" />
                <span className="text-sm font-semibold text-[#1F2329]">防泄密脱敏与跨会话长期记忆</span>
              </Space>
            }
            className="h-full"
          >
            <div className="space-y-3.5 text-xs">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-[#1F2329]">回答输出敏感信息自动脱敏（DLP）</div>
                  <div className="mt-0.5 text-xs text-[#646A73]">自动掩码中国手机号、身份证号、API Key 与 PEM 私钥</div>
                </div>
                <Switch
                  id="security-sensitive-redaction"
                  ariaLabel="回答输出敏感信息自动脱敏"
                  checked={!!cfg.sensitive_data_redaction}
                  onChange={(next) => save({ sensitive_data_redaction: next })}
                />
              </div>

              <Divider className="my-2.5" />

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-[#1F2329]">允许员工启用跨会话长期记忆</div>
                  <div className="mt-0.5 text-xs text-[#646A73]">记忆按员工账号严格隔离，支持手动增删、确认待定与一键清空</div>
                </div>
                <Switch
                  id="security-memory-enabled"
                  ariaLabel="允许员工启用跨会话长期记忆"
                  checked={cfg.memory_enabled !== false}
                  onChange={(next) => save({ memory_enabled: next })}
                />
              </div>

              <Divider className="my-2.5" />

              {/* Enterprise Custom Confidential Dictionary */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#1F2329]">企业自定义保密词库（即时生效）</div>
                    <div className="mt-0.5 text-xs text-[#646A73]">
                      命中后自动替换为 [企业保密词已脱敏]，覆盖对话输出与外部分享快照
                    </div>
                  </div>
                  <Tag variant="filled" className="m-0 shrink-0">
                    {dlpTerms.length} 个词条
                  </Tag>
                </div>

                <Space.Compact className="w-full">
                  <Input
                    id="security-custom-dlp-term"
                    name="custom_dlp_term"
                    aria-label="新增企业自定义保密词"
                    value={newDlpTerm}
                    onChange={(e) => setNewDlpTerm(e.target.value)}
                    onPressEnter={addCustomDlpTerm}
                    placeholder="输入机密项目代号、核心客户名或底价词，回车添加..."
                  />
                  <Button icon={<PlusOutlined />} onClick={addCustomDlpTerm}>
                    添加
                  </Button>
                </Space.Compact>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#646A73]">行业词库导入：</span>
                  {ENTERPRISE_DLP_PRESET_PACKS.map((pack) => (
                    <Tooltip key={pack.id} title={pack.description}>
                      <Button
                        size="small"
                        onClick={() => {
                          const { next, addedCount } = mergeDLPTerms(dlpTerms, pack.terms)
                          if (addedCount === 0) {
                            notify(`「${pack.label}」词条已全部在保密词库中`, 'warning')
                            return
                          }
                          save({ custom_dlp_terms: next }, `已一键导入「${pack.label}」新增 ${addedCount} 个保密词条`)
                        }}
                      >
                        + {pack.label} ({pack.terms.length})
                      </Button>
                    </Tooltip>
                  ))}
                  {dlpTerms.length > 0 && (
                    <Button
                      size="small"
                      danger
                      type="link"
                      className="ml-auto px-1"
                      onClick={() => save({ custom_dlp_terms: [] }, '已清空企业自定义保密词库')}
                    >
                      清空词库
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 rounded-md bg-[#F8F9FB] p-2.5">
                  {dlpTerms.length === 0 ? (
                    <span className="text-xs text-[#8F959E]">
                      当前尚未配置自定义词条，可手动录入或点击上方行业词库一键导入。
                    </span>
                  ) : (
                    dlpTerms.map((term) => (
                      <Tag
                        key={term}
                        closable
                        color="success"
                        variant="filled"
                        className="m-0"
                        onClose={(e) => {
                          e.preventDefault()
                          const next = dlpTerms.filter((x) => x !== term)
                          save({ custom_dlp_terms: next }, `已移除保密词「${term}」`)
                        }}
                      >
                        {term}
                      </Tag>
                    ))
                  )}
                </div>
              </div>
            </div>
          </SurfaceCard>
        </Col>
      </Row>

      {/* Section 3: Live DLP & SSRF Defense Self-Test Workbench */}
      <SurfaceCard
        title={
          <Space size={6}>
            <ExperimentOutlined className="text-[#0D9468]" />
            <span className="text-sm font-semibold text-[#1F2329]">安全防线实弹演练台（DLP 脱敏 + 双层 SSRF 预检）</span>
          </Space>
        }
        extra={
          <Tag color="success" variant="filled" className="m-0">
            实时调用 Go 策略引擎 · 仅限超管
          </Tag>
        }
      >
        <Row gutter={[20, 16]}>
          {/* DLP Tester */}
          <Col xs={24} md={12}>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1F2329]">1. DLP 敏感信息脱敏实测</span>
                <Button
                  size="small"
                  loading={testingSec}
                  disabled={!dlpInput.trim()}
                  onClick={() => runSecurityTest('dlp')}
                >
                  实弹脱敏
                </Button>
              </div>
              <Input.TextArea
                id="security-dlp-input"
                name="dlp_test_text"
                aria-label="DLP 敏感信息脱敏测试文本"
                rows={3}
                className="font-mono text-xs"
                value={dlpInput}
                onChange={(e) => setDlpInput(e.target.value)}
                placeholder="粘贴包含手机号、身份证号、OpenAI/企坞/阿里云/腾讯云密钥或 PEM 私钥的文本..."
              />
              {dlpResult && (
                <div className="space-y-2 rounded-md bg-[#F3FAF7] p-3">
                  <Space size={6} wrap>
                    <span className="font-semibold text-[#0B7A56]">命中 {dlpResult.hits} 处敏感信息</span>
                    <Tag variant="filled" className="m-0 font-mono">
                      手机 {dlpResult.breakdown?.phones || 0}
                    </Tag>
                    <Tag variant="filled" className="m-0 font-mono">
                      身份证 {dlpResult.breakdown?.id_cards || 0}
                    </Tag>
                    <Tag variant="filled" className="m-0 font-mono">
                      密钥 {dlpResult.breakdown?.secret_tokens || 0}
                    </Tag>
                    <Tag variant="filled" className="m-0 font-mono">
                      私钥 {dlpResult.breakdown?.private_keys || 0}
                    </Tag>
                    <Tag color="success" variant="filled" className="m-0 font-mono">
                      保密词 {dlpResult.breakdown?.custom_terms || 0}
                    </Tag>
                  </Space>
                  <div className="break-all rounded bg-white p-2.5 font-mono text-[11px] text-[#1F2329]">
                    {dlpResult.redacted}
                  </div>
                </div>
              )}
            </div>
          </Col>

          {/* SSRF Tester */}
          <Col xs={24} md={12}>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <Space size={6} className="font-semibold text-[#1F2329]">
                  <GlobalOutlined className="text-[#0D9468]" />
                  <span>2. 双层 SSRF URL 拦截预检</span>
                </Space>
                <Button
                  size="small"
                  loading={testingSec}
                  disabled={!ssrfUrl.trim()}
                  onClick={() => runSecurityTest('ssrf')}
                >
                  检测 URL
                </Button>
              </div>
              <Input
                id="security-ssrf-url"
                name="ssrf_test_url"
                aria-label="SSRF 预检目标 URL"
                className="font-mono text-xs"
                value={ssrfUrl}
                onChange={(e) => setSsrfUrl(e.target.value)}
                placeholder="输入任意 URL 测试外网抓取与内网插件两套 SSRF 防线..."
              />
              <Space size={6} wrap>
                {[
                  { label: 'AWS 元数据', url: 'http://169.254.169.254/latest/meta-data/' },
                  { label: '内部容器 RustFS', url: 'http://corpdock-rustfs:9000' },
                  { label: '企业局域网 ERP', url: 'http://192.168.1.50:8080/mcp' },
                ].map((s) => (
                  <Button
                    key={s.label}
                    size="small"
                    onClick={() => {
                      setSsrfUrl(s.url)
                      runSecurityTest('ssrf', s.url)
                    }}
                  >
                    试测：{s.label}
                  </Button>
                ))}
              </Space>
              {ssrfResult && (
                <Descriptions size="small" column={1} bordered className="bg-white">
                  <Descriptions.Item label="外网抓取/网页导入防线">
                    <Space size={6} wrap>
                      <Tag
                        color={ssrfResult.external_crawl_allowed ? 'success' : 'error'}
                        variant="filled"
                        icon={ssrfResult.external_crawl_allowed ? <CheckCircleOutlined /> : <StopOutlined />}
                        className="m-0"
                      >
                        {ssrfResult.external_crawl_allowed ? '放行' : '已拦截'}
                      </Tag>
                      <span className="text-xs text-[#4E5969]">{ssrfResult.external_crawl_message}</span>
                    </Space>
                  </Descriptions.Item>
                  <Descriptions.Item label="MCP / 插件端点防线">
                    <Space size={6} wrap>
                      <Tag
                        color={ssrfResult.service_endpoint_allowed ? 'success' : 'error'}
                        variant="filled"
                        icon={ssrfResult.service_endpoint_allowed ? <CheckCircleOutlined /> : <StopOutlined />}
                        className="m-0"
                      >
                        {ssrfResult.service_endpoint_allowed ? '放行' : '已拦截'}
                      </Tag>
                      <span className="text-xs text-[#4E5969]">{ssrfResult.service_endpoint_message}</span>
                    </Space>
                  </Descriptions.Item>
                </Descriptions>
              )}
            </div>
          </Col>
        </Row>
      </SurfaceCard>

      {/* Section 3.5: Enterprise External Share Links Governance Console */}
      <SurfaceCard
        title={
          <Space size={8}>
            <LinkOutlined className="text-[#0D9468]" />
            <div>
              <div className="text-sm font-semibold text-[#1F2329]">企业外链分享管控台</div>
              <div className="text-xs font-normal text-[#8F959E]">
                统一查看全公司对外分享的只读脱敏报告链接、访问次数与有效期，支持单条作废或紧急熔断。
              </div>
            </div>
          </Space>
        }
        extra={
          <Space size={8} wrap>
            <Statistic
              value={`${sharesData?.active_count ?? 0} 条生效 · ${sharesData?.total_views ?? 0} 次浏览`}
              styles={{ content: { fontSize: 12, color: '#0B7A56', fontWeight: 500 } }}
            />
            <Button size="small" icon={<ReloadOutlined spin={loadingShares} />} onClick={loadShares}>
              刷新
            </Button>
            {(sharesData?.active_count ?? 0) > 0 && (
              <Popconfirm
                title={`确认作废全公司全部 ${sharesData?.active_count ?? 0} 条生效外链？`}
                description="作废后所有外部分享链接将立即失效，并写入不可篡改审计日志。"
                okText="确认作废"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                onConfirm={revokeAllShares}
              >
                <Button size="small" danger icon={<StopOutlined />}>
                  一键作废全部外链
                </Button>
              </Popconfirm>
            )}
          </Space>
        }
        bodyPadding={0}
      >
        <Table<ShareItem>
          rowKey="id"
          size="small"
          columns={shareColumns}
          dataSource={sharesData?.items || []}
          scroll={{ x: 680 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="当前暂无对外分享链接。员工在对话页点击「分享」生成的脱敏只读外链会自动汇聚于此受控审计。"
              />
            ),
          }}
          pagination={
            sharesData && sharesData.items.length > 0
              ? {
                  pageSize: 10,
                  size: 'small',
                  showSizeChanger: true,
                  pageSizeOptions: ['10', '20', '50'],
                  showTotal: (t) => `共 ${t} 条外链`,
                }
              : false
          }
        />
      </SurfaceCard>

      {/* Section 4: Built-in SSRF & Network Guard Info (Calm Enterprise Architecture Card) */}
      <SurfaceCard
        title={
          <Space size={6}>
            <SafetyCertificateOutlined className="text-[#0D9468]" />
            <span className="text-[13.5px] font-semibold text-[#1F2329]">已内置开启的企业级底层纵深防线</span>
            <Tag variant="filled" color="success" className="m-0 text-[11px]">
              强制生效 · 不可绕过
            </Tag>
          </Space>
        }
      >
        <Row gutter={[16, 12]}>
          <Col xs={24} md={8}>
            <div className="h-full rounded-md border border-[#F0F2F5] bg-[#FAFBFC] p-3">
              <div className="text-xs font-semibold text-[#1F2329]">大脑在外 / 沙盒在内</div>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-[#646A73]">
                API Key 与 MCP 凭据 AES-256-GCM 仅留在 Go 控制面，零入箱。
              </p>
            </div>
          </Col>
          <Col xs={24} md={8}>
            <div className="h-full rounded-md border border-[#F0F2F5] bg-[#FAFBFC] p-3">
              <div className="text-xs font-semibold text-[#1F2329]">SSRF 双向防线</div>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-[#646A73]">
                外网抓取拦截私网/回环 IP；插件配置瞬时阻断 169.254 / 100.100 云元数据。
              </p>
            </div>
          </Col>
          <Col xs={24} md={8}>
            <div className="h-full rounded-md border border-[#F0F2F5] bg-[#FAFBFC] p-3">
              <div className="text-xs font-semibold text-[#1F2329]">SQL 部门硬隔离</div>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-[#646A73]">
                知识库检索与阅读在 PostgreSQL 查询层前置过滤，防跨部门越权。
              </p>
            </div>
          </Col>
        </Row>
      </SurfaceCard>
    </div>
  )
}
