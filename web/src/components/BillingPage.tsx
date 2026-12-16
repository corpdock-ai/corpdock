import { useEffect, useState } from 'react'
import {
  Button,
  Card,
  Col,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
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
  CheckCircleOutlined,
  DownOutlined,
  DownloadOutlined,
  PlusOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import { BillingSummaryResp, ModelItem, apiJSON, downloadWithAuth } from '../lib/api'
import { buildBillingStatementHTML } from '../lib/billingStatement'
import { buildBillingForecastMarkdown, forecastMonthEndBilling } from '../lib/billingForecast'
import { formatTokenCount } from '../lib/agentRuntime'
import { DEFAULT_CREDITS_PER_USD, creditsToUsd, formatCredits, usdToCredits } from '../lib/credits'
import { BrandIcon, PageHeader, SearchableSelect, SurfaceCard, Switch, detectModelBrand } from './ui'

export default function BillingPage() {
  const [messageApi, contextHolder] = message.useMessage()
  const [data, setData] = useState<BillingSummaryResp | null>(null)
  const [loading, setLoading] = useState(false)

  const [showRecharge, setShowRecharge] = useState(false)
  const [rechargeAmount, setRechargeAmount] = useState('5000')
  const [rechargeNote, setRechargeNote] = useState('企业月度算力积分补充')

  const [showSettings, setShowSettings] = useState(false)
  const [rateInput, setRateInput] = useState('1000')
  const [alertInput, setAlertInput] = useState('500')
  const [editingBudgetUid, setEditingBudgetUid] = useState<string>('')
  const [editingBudgetVal, setEditingBudgetVal] = useState<string>('')
  const [editingDeptId, setEditingDeptId] = useState<string>('')
  const [editingDeptBudget, setEditingDeptBudget] = useState<string>('')
  const [chatModels, setChatModels] = useState<ModelItem[]>([])
  const [policyEnabled, setPolicyEnabled] = useState(false)
  const [policyThreshold, setPolicyThreshold] = useState(80)
  const [policyFallbackId, setPolicyFallbackId] = useState('')
  const [savingPolicy, setSavingPolicy] = useState(false)

  const [ledgerKeyword, setLedgerKeyword] = useState('')
  const [userKeyword, setUserKeyword] = useState('')

  function notify(msg: string, type: 'success' | 'warning' | 'error' = 'success') {
    messageApi[type](msg)
  }

  async function load() {
    setLoading(true)
    try {
      const res = await apiJSON<BillingSummaryResp>('/api/v1/billing/summary')
      setData(res)
      setRateInput(String(res.wallet.credits_per_usd))
      setAlertInput(String(res.wallet.low_balance_alert))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load().catch(() => {})
    apiJSON<{ items: ModelItem[] }>('/api/v1/models')
      .then((res) => setChatModels((res.items || []).filter((m) => (m.model_type || 'chat') === 'chat' && m.enabled)))
      .catch(() => {})
    apiJSON<{ enabled: boolean; threshold_pct: number; fallback_model_id: string }>('/api/v1/billing/policy')
      .then((pol) => {
        if (pol) {
          setPolicyEnabled(!!pol.enabled)
          setPolicyThreshold(pol.threshold_pct || 80)
          setPolicyFallbackId(pol.fallback_model_id || '')
        }
      })
      .catch(() => {})
  }, [])

  async function handleSaveBudgetPolicy() {
    setSavingPolicy(true)
    try {
      await apiJSON('/api/v1/billing/policy', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: policyEnabled,
          threshold_pct: policyThreshold,
          fallback_model_id: policyFallbackId,
        }),
      })
      notify(policyEnabled ? `已开启额度达 ${policyThreshold}% 自动平滑切换经济模型` : '已关闭自动降级策略')
    } catch (e: any) {
      notify('保存降级策略失败：' + (e?.message || '仅超管可修改'), 'error')
    } finally {
      setSavingPolicy(false)
    }
  }

  async function handleRecharge() {
    const amt = parseFloat(rechargeAmount)
    if (!amt || amt <= 0) return
    try {
      await apiJSON('/api/v1/billing/recharge', {
        method: 'POST',
        body: JSON.stringify({ amount_credits: amt, note: rechargeNote }),
      })
      setShowRecharge(false)
      notify(`成功充值 ${amt.toLocaleString()} 积分`)
      load()
    } catch (err: any) {
      notify(err?.message || '充值失败')
    }
  }

  async function handleSaveSettings() {
    const rate = parseFloat(rateInput)
    const alertVal = parseFloat(alertInput)
    if (!rate || rate <= 0) return
    try {
      await apiJSON('/api/v1/billing/settings', {
        method: 'PUT',
        body: JSON.stringify({ credits_per_usd: rate, low_balance_alert: alertVal || 0 }),
      })
      setShowSettings(false)
      notify('企业积分换算规则与预警阈值已更新')
      load()
    } catch (err: any) {
      notify(err?.message || '更新计费规则失败')
    }
  }

  async function handleSaveDeptBudget(deptId: string, deptName: string) {
    const valCredits = parseFloat(editingDeptBudget)
    const rate = data?.wallet?.credits_per_usd && data.wallet.credits_per_usd > 0 ? data.wallet.credits_per_usd : DEFAULT_CREDITS_PER_USD
    if (isNaN(valCredits) || valCredits < 0 || valCredits > 10_000_000) {
      notify('单人月度额度须在 0 ～ 10,000,000 积分之间', 'warning')
      return
    }
    try {
      const res = await apiJSON<any>(`/api/v1/billing/departments/${deptId}/budget`, {
        method: 'POST',
        body: JSON.stringify({ per_member_budget_usd: creditsToUsd(valCredits, rate) }),
      })
      setEditingDeptId('')
      notify(`已将「${deptName}」${res.updated_members ?? 0} 位在职成员月度额度统一调为 ${formatCredits(valCredits, { withUnit: true })}`)
      load()
    } catch (e: any) {
      notify('批量调额失败：' + (e?.message || '仅限企业超级管理员'), 'error')
    }
  }

  async function handleSaveUserBudget(uid: string) {
    const valCredits = parseFloat(editingBudgetVal)
    const rate = data?.wallet?.credits_per_usd && data.wallet.credits_per_usd > 0 ? data.wallet.credits_per_usd : DEFAULT_CREDITS_PER_USD
    if (isNaN(valCredits) || valCredits < 0) return
    await apiJSON(`/api/v1/users/${uid}`, {
      method: 'PATCH',
      body: JSON.stringify({ monthly_budget_usd: creditsToUsd(valCredits, rate) }),
    })
    setEditingBudgetUid('')
    notify(`员工月度积分上限已调整为 ${formatCredits(valCredits, { withUnit: true })}`)
    load()
  }

  async function handleResetMonthlyBudgets(uid?: string) {
    try {
      await apiJSON('/api/v1/billing/reset-monthly-budgets', {
        method: 'POST',
        body: JSON.stringify(uid ? { user_id: uid } : {}),
      })
      notify(uid ? '该员工月度已用积分已清零' : '全员新账期月度已用积分已清零')
      load()
    } catch (err: any) {
      notify(err?.message || '清零月度已用积分失败')
    }
  }

  function openMonthlyPDFStatement() {
    if (!data) return
    const html = buildBillingStatementHTML(data)
    const win = window.open('', '_blank', 'width=920,height=780')
    if (win) {
      win.document.write(html)
      win.document.close()
      setTimeout(() => win.print(), 200)
      notify('月度积分对账报表已打开，可直接打印或存为 PDF')
    } else {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `corpdock-billing-statement-${new Date().toISOString().slice(0, 10)}.html`
      a.click()
      URL.revokeObjectURL(url)
      notify('月度积分对账报表 (.html) 已下载')
    }
  }

  const wallet = data?.wallet
  const totals = data?.totals
  const creditsRate = wallet?.credits_per_usd && wallet.credits_per_usd > 0 ? wallet.credits_per_usd : DEFAULT_CREDITS_PER_USD

  const filteredBillingUsers = (data?.by_user || []).filter((u) => {
    const q = userKeyword.trim().toLowerCase()
    if (!q) return true
    return u.display_name.toLowerCase().includes(q) || (u.department_name || '').toLowerCase().includes(q)
  })

  const filteredLedger = (data?.ledger || []).filter((l) => {
    const q = ledgerKeyword.trim().toLowerCase()
    if (!q) return true
    return (
      (l.user_name || l.user_id || '').toLowerCase().includes(q) ||
      (l.model_id || '').toLowerCase().includes(q) ||
      (l.note || '').toLowerCase().includes(q) ||
      (l.trace_id || '').toLowerCase().includes(q)
    )
  })

  const userColumns: ColumnsType<BillingSummaryResp['by_user'][number]> = [
    {
      title: '员工 / 部门',
      key: 'user',
      render: (_: any, u) => (
        <div>
          <div className="font-medium text-[#1F2329]">{u.display_name}</div>
          <div className="text-[11px] text-[#8F959E]">{u.department_name}</div>
        </div>
      ),
    },
    {
      title: '真实 Tokens',
      dataIndex: 'total_tokens',
      width: 110,
      render: (t: number) => <span className="font-mono text-xs text-[#4E5969]">{Number(t || 0).toLocaleString()}</span>,
    },
    {
      title: '消耗积分',
      dataIndex: 'credits_used',
      width: 100,
      render: (c: number) => <span className="font-mono text-xs font-medium text-[#0B7A56]">{Number(c || 0).toFixed(3)}</span>,
    },
    {
      title: '月度额度进度',
      key: 'budget',
      align: 'right',
      width: 210,
      render: (_: any, u) => {
        const pct = Math.min(100, Math.round((u.used_budget_usd / Math.max(u.monthly_budget_usd, 0.01)) * 100))
        if (editingBudgetUid === u.user_id) {
          return (
            <Space size={4}>
              <InputNumber
                id={`billing-edit-budget-${u.user_id}`}
                size="small"
                min={0}
                step={1000}
                className="w-24"
                value={Number(editingBudgetVal) || 0}
                onChange={(v) => setEditingBudgetVal(String(v ?? 0))}
              />
              <Button type="primary" size="small" onClick={() => handleSaveUserBudget(u.user_id)}>
                存
              </Button>
              <Button size="small" onClick={() => setEditingBudgetUid('')}>
                取消
              </Button>
            </Space>
          )
        }
        return (
          <div className="inline-flex flex-col items-end">
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#1F2329]">
              <span>
                {formatCredits(usdToCredits(u.used_budget_usd, creditsRate))} /{' '}
                {formatCredits(usdToCredits(u.monthly_budget_usd, creditsRate))}
              </span>
              <Button
                type="link"
                size="small"
                className="h-auto p-0 text-[11px]"
                onClick={() => {
                  setEditingBudgetUid(u.user_id)
                  setEditingBudgetVal(String(Math.round(usdToCredits(u.monthly_budget_usd, creditsRate))))
                }}
              >
                调额
              </Button>
            </div>
            <div className="mt-1 w-28">
              <Progress
                percent={pct}
                size="small"
                showInfo={false}
                strokeColor={pct >= 90 ? '#DC2626' : pct >= 80 ? '#D97706' : '#0D9468'}
              />
            </div>
          </div>
        )
      },
    },
  ]

  const modelColumns: ColumnsType<BillingSummaryResp['by_model'][number]> = [
    {
      title: '模型名称',
      dataIndex: 'model_id',
      render: (mid: string) => (
        <Space size={8}>
          <BrandIcon brand={detectModelBrand(mid, mid)} size={15} />
          <span className="font-mono text-xs font-medium text-[#1F2329]">{mid}</span>
        </Space>
      ),
    },
    {
      title: '调用次数',
      dataIndex: 'calls',
      width: 90,
      render: (c: number) => <span className="font-mono text-xs text-[#4E5969]">{c} 次</span>,
    },
    {
      title: '输入 / 输出 Tokens',
      key: 'tokens',
      render: (_: any, m) => (
        <span className="font-mono text-xs text-[#4E5969]">
          {Number(m.prompt_tokens || 0).toLocaleString()} / {Number(m.completion_tokens || 0).toLocaleString()}
        </span>
      ),
    },
    {
      title: '消耗积分',
      dataIndex: 'credits_used',
      align: 'right',
      width: 120,
      render: (c: number) => (
        <span className="font-mono text-xs font-semibold text-[#0B7A56]">
          {formatCredits(c, { decimals: 3, withUnit: true })}
        </span>
      ),
    },
  ]

  const ledgerColumns: ColumnsType<BillingSummaryResp['ledger'][number]> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 170,
      render: (t: string) => <span className="font-mono text-[11px] text-[#646A73]">{new Date(t).toLocaleString()}</span>,
    },
    {
      title: '类型',
      dataIndex: 'tx_type',
      width: 100,
      render: (t: string) => (
        <Tag color={t === 'recharge' ? 'success' : 'processing'} variant="filled">
          {t === 'recharge' ? '积分充值' : '调用扣费'}
        </Tag>
      ),
    },
    {
      title: '操作人 / 模型',
      key: 'actor',
      width: 200,
      render: (_: any, l) => (
        <div>
          <div className="text-xs font-medium text-[#1F2329]">{l.user_name || l.user_id}</div>
          {l.model_id && <div className="font-mono text-[11px] text-[#8F959E]">{l.model_id}</div>}
        </div>
      ),
    },
    {
      title: '明细说明',
      key: 'note',
      render: (_: any, l) => (
        <div>
          <div className="text-xs text-[#4E5969]">{l.note}</div>
          {l.trace_id && <div className="font-mono text-[11px] text-[#8F959E]">Trace: {l.trace_id}</div>}
        </div>
      ),
    },
    {
      title: '积分变动',
      dataIndex: 'credits_delta',
      align: 'right',
      width: 120,
      render: (d: number) => (
        <span className={`font-mono text-xs font-semibold ${d >= 0 ? 'text-[#0B7A56]' : 'text-[#CF1322]'}`}>
          {d >= 0 ? '+' : ''}
          {d.toFixed(4)}
        </span>
      ),
    },
    {
      title: '变动后余额',
      dataIndex: 'balance_after',
      align: 'right',
      width: 120,
      render: (b: number) => <span className="font-mono text-xs text-[#1F2329]">{b.toFixed(2)}</span>,
    },
  ]

  return (
    <div className="dock-page">
      {contextHolder}

      <PageHeader
        title="计费与企业积分中心"
        subtitle="基于每次真实对话与工具调用的字数消耗自动核算企业积分，实时扣减主积分池并触发员工月度超额保护。"
        extra={
          <Space size={8} wrap>
            <Dropdown
              menu={{
                items: [
                  {
                    key: 'csv',
                    icon: <DownloadOutlined />,
                    label: '导出对账流水 CSV',
                    onClick: () =>
                      downloadWithAuth(
                        '/api/v1/billing/export?format=csv',
                        `corpdock-billing-${new Date().toISOString().slice(0, 10)}.csv`,
                      )
                        .then(() => notify('财务对账流水 CSV 已下载（UTF-8 BOM，Excel 直开无乱码）'))
                        .catch((e) => notify('导出失败：' + e.message, 'error')),
                  },
                  {
                    key: 'pdf',
                    icon: <PrinterOutlined />,
                    label: '月度对账报表 (PDF / 打印)',
                    disabled: !data,
                    onClick: openMonthlyPDFStatement,
                  },
                ],
              }}
            >
              <Button icon={<DownloadOutlined />}>
                导出报表 <DownOutlined className="text-[10px]" />
              </Button>
            </Dropdown>
            <Button icon={<ReloadOutlined spin={loading} />} onClick={() => load()}>
              刷新
            </Button>
            <Button icon={<SettingOutlined />} onClick={() => setShowSettings(true)}>
              积分规则
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setShowRecharge(true)}>
              充值积分
            </Button>
          </Space>
        }
      />

      {/* 4 KPI Cards */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">企业主积分池余额</span>}
              value={formatCredits(wallet?.balance_credits ?? 0)}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#0B7A56', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 text-xs text-[#8F959E]">
              低水位预警线 {formatCredits(wallet?.low_balance_alert ?? 500, { withUnit: true })}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">累计真实 Token 消耗</span>}
              value={(totals?.total_tokens ?? 0).toLocaleString()}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#8F959E]">
              <span>
                输入 {(totals?.prompt_tokens ?? 0).toLocaleString()} / 输出 {(totals?.completion_tokens ?? 0).toLocaleString()}
              </span>
              {Number(totals?.cached_tokens || 0) > 0 && (
                <Tooltip
                  title={`累计 KV 缓存命中 ${Number(totals?.cached_tokens || 0).toLocaleString()} Tokens，占全部输入 ${totals?.cache_hit_pct || 0}%`}
                >
                  <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 text-[10.5px]">
                    缓存 {formatTokenCount(totals?.cached_tokens || 0)} · {totals?.cache_hit_pct || 0}%
                  </Tag>
                </Tooltip>
              )}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">累计消耗企业积分</span>}
              value={formatCredits(totals?.credits_consumed ?? 0, { decimals: 2 })}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 text-xs text-[#8F959E]">按「模型管理」内部单价自动折算扣减</div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">积分折算系数</span>}
              value={formatCredits(creditsRate)}
              suffix={<span className="text-xs font-normal text-[#8F959E]">积分 / 基准单位</span>}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 text-xs text-[#8F959E]">模型内部单价仅在「模型管理」统一维护</div>
          </Card>
        </Col>
      </Row>

      {/* Month-End Burn Rate & Overspend Forecast Strip */}
      {data?.by_department &&
        data.by_department.length > 0 &&
        (() => {
          const now = new Date()
          const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
          const fc = forecastMonthEndBilling(
            data.by_department.map((d: any) => ({
              id: d.department_id || d.id || d.name,
              name: d.department_name || d.name || '未分组',
              budget_usd: Number(d.budget_usd ?? d.monthly_budget_usd ?? 0),
              used_usd: Number(d.used_usd ?? d.used_budget_usd ?? 0),
            })),
            now.getDate(),
            daysInMonth,
          )
          return (
            <SurfaceCard bodyPadding="12px 16px">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-semibold text-[#1F2329]">
                    本月积分预测（第 {fc.dayOfMonth}/{fc.daysInMonth} 天）
                  </span>
                  <span className="text-[#4E5969]">
                    日均消耗{' '}
                    <strong className="font-mono text-[#1F2329]">
                      {formatCredits(usdToCredits(fc.dailyBurnUsd, creditsRate), { withUnit: true })}/天
                    </strong>
                  </span>
                  <span className="text-[#4E5969]">
                    预计月末总计{' '}
                    <strong
                      className={`font-mono ${
                        fc.projectedPct >= 100
                          ? 'text-[#CF1322]'
                          : fc.projectedPct >= 80
                            ? 'text-[#D97706]'
                            : 'text-[#0B7A56]'
                      }`}
                    >
                      {formatCredits(usdToCredits(fc.projectedTotalUsd, creditsRate), { withUnit: true })}
                    </strong>
                    {fc.totalBudgetUsd > 0 && (
                      <span className="ml-1 text-[#8F959E]">
                        / 额度 {formatCredits(usdToCredits(fc.totalBudgetUsd, creditsRate), { withUnit: true })}（
                        {fc.projectedPct}%）
                      </span>
                    )}
                  </span>
                </div>
                <Space size={6} wrap>
                  {fc.atRiskDepts.length === 0 ? (
                    <Tag color="success" variant="filled" icon={<CheckCircleOutlined />} className="m-0">
                      各部门月末积分均在安全水位内
                    </Tag>
                  ) : (
                    fc.atRiskDepts.slice(0, 3).map((d) => (
                      <Tag key={d.id} color="warning" variant="filled" icon={<WarningOutlined />} className="m-0">
                        {d.name} 预计达 {d.projectedPct}%（{formatCredits(usdToCredits(d.projectedUsd, creditsRate), { withUnit: true })}）
                      </Tag>
                    ))
                  )}
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    onClick={() => {
                      const md = buildBillingForecastMarkdown(fc, undefined, creditsRate)
                      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `corpdock-billing-forecast-${new Date().toISOString().slice(0, 10)}.md`
                      a.click()
                      URL.revokeObjectURL(url)
                      notify('已导出《企业 AI 月度积分预测简报》Markdown')
                    }}
                  >
                    导出预测简报
                  </Button>
                </Space>
              </div>
            </SurfaceCard>
          )
        })()}

      {/* Smart Budget Soft-Fallback Policy */}
      <SurfaceCard
        title={
          <Space size={8} wrap>
            <span className="text-sm font-semibold text-[#1F2329]">个人额度预警自动切经济模型</span>
            <Tag color={policyEnabled ? 'success' : 'default'} variant="filled" className="m-0">
              {policyEnabled ? `已开启 · 达 ${policyThreshold}% 自动降级` : '未开启'}
            </Tag>
          </Space>
        }
        extra={
          <Button size="small" loading={savingPolicy} onClick={handleSaveBudgetPolicy}>
            保存策略
          </Button>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#646A73]">
            员工月度消费接近上限时，自动平滑切换到低价或本地 Ollama 模型继续办公，避免硬熔断中断任务。
          </div>
          <Space size={10} wrap>
            <Space size={6}>
              <Switch
                id="billing-policy-enabled"
                size="sm"
                ariaLabel="启用额度自动降级"
                checked={policyEnabled}
                onChange={(next) => setPolicyEnabled(next)}
              />
              <span className="text-xs text-[#1F2329]">启用降级</span>
            </Space>
            <Select
              id="billing-policy-threshold"
              size="small"
              className="w-44"
              value={policyThreshold}
              onChange={(val) => setPolicyThreshold(val)}
              options={[
                { value: 70, label: '达到 70% 额度' },
                { value: 80, label: '达到 80% 额度（推荐）' },
                { value: 90, label: '达到 90% 额度' },
              ]}
            />
            <SearchableSelect
              id="billing-policy-model"
              ariaLabel="自动切换目标经济模型"
              size="sm"
              allowClear
              clearLabel="选择降级经济模型..."
              placeholder="选择降级经济模型..."
              searchPlaceholder="搜索经济模型..."
              className="w-52"
              value={policyFallbackId}
              onChange={(val) => setPolicyFallbackId(val)}
              options={chatModels.map((m) => ({
                value: m.id,
                label: m.name,
                sublabel: m.model_id,
                icon: <BrandIcon brand={detectModelBrand(m.name, m.model_id, m.base_url)} size={14} />,
              }))}
            />
          </Space>
        </div>
      </SurfaceCard>

      {/* Department Cost Distribution & 14-Day Spend Trend */}
      {((data?.by_department && data.by_department.length > 0) || (data?.daily_trend && data.daily_trend.length > 0)) && (
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={12}>
            <SurfaceCard
              title={<span className="text-sm font-semibold text-[#1F2329]">按部门积分额度与消耗分布</span>}
              extra={<span className="text-xs text-[#8F959E]">80% 自动推三端群告警</span>}
              className="h-full"
            >
              <div className="space-y-3">
                {(data?.by_department || []).map((d) => {
                  const pct = Math.min(100, Math.round((d.used_budget_usd / Math.max(d.monthly_budget_usd, 0.01)) * 100))
                  return (
                    <div key={d.department_id} className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#1F2329]">
                          {d.department_name}{' '}
                          <span className="font-normal text-[#8F959E]">({d.member_count} 人)</span>
                        </span>
                        {editingDeptId === d.department_id ? (
                          <Space size={4}>
                            <span className="text-[11px] text-[#8F959E]">人均</span>
                            <InputNumber
                              id={`dept-budget-${d.department_id}`}
                              size="small"
                              min={0}
                              max={10000000}
                              step={1000}
                              className="w-24"
                              value={Number(editingDeptBudget) || 0}
                              onChange={(v) => setEditingDeptBudget(String(v ?? 0))}
                            />
                            <Button
                              type="primary"
                              size="small"
                              onClick={() => handleSaveDeptBudget(d.department_id, d.department_name)}
                            >
                              应用
                            </Button>
                            <Button size="small" onClick={() => setEditingDeptId('')}>
                              取消
                            </Button>
                          </Space>
                        ) : (
                          <Space size={8}>
                            <span className="font-mono text-[11px] text-[#4E5969]">
                              {formatCredits(usdToCredits(d.used_budget_usd, creditsRate))} /{' '}
                              {formatCredits(usdToCredits(d.monthly_budget_usd, creditsRate))} 积分
                            </span>
                            {d.member_count > 0 && (
                              <Button
                                type="link"
                                size="small"
                                className="h-auto p-0 text-xs"
                                onClick={() => {
                                  setEditingDeptId(d.department_id)
                                  setEditingDeptBudget(
                                    String(Math.round(usdToCredits(d.monthly_budget_usd / Math.max(d.member_count, 1), creditsRate))),
                                  )
                                }}
                              >
                                批量调额
                              </Button>
                            )}
                          </Space>
                        )}
                      </div>
                      <Progress
                        percent={d.credits_used > 0 ? Math.max(3, pct) : pct}
                        size="small"
                        showInfo={false}
                        strokeColor={pct >= 80 ? '#D97706' : '#0D9468'}
                      />
                    </div>
                  )
                })}
              </div>
            </SurfaceCard>
          </Col>

          <Col xs={24} lg={12}>
            <SurfaceCard
              title={<span className="text-sm font-semibold text-[#1F2329]">近 14 天真实 Token 消耗趋势</span>}
              extra={<span className="font-mono text-xs text-[#8F959E]">{(data?.daily_trend || []).length} 个活跃日</span>}
              className="h-full"
            >
              {(data?.daily_trend || []).length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="近 14 天暂无消费记录" />
              ) : (
                (() => {
                  const trend = data?.daily_trend || []
                  const maxTok = Math.max(1, ...trend.map((x) => Number(x.total_tokens || 0)))
                  return (
                    <div className="flex h-40 items-end gap-2 pt-4">
                      {trend.map((t, ti) => {
                        const tok = Number(t.total_tokens || 0)
                        const barPx = Math.max(10, Math.round((tok / maxTok) * 100))
                        const dayLabel = t.day || (t as any).date || String(ti + 1)
                        return (
                          <Tooltip
                            key={dayLabel}
                            title={`${dayLabel}: ${t.calls ?? 0} 次调用 · ${tok.toLocaleString()} Tokens · ${formatCredits(usdToCredits(t.cost_usd || 0, creditsRate), { withUnit: true })}`}
                          >
                            <div className="flex flex-1 flex-col items-center justify-end gap-1">
                              <span className="font-mono text-[10px] text-[#646A73]">
                                {tok >= 1000 ? `${(tok / 1000).toFixed(0)}K` : tok}
                              </span>
                              <div
                                className="w-full max-w-[36px] rounded-t bg-[#0D9468] transition-opacity hover:opacity-80"
                                style={{ height: `${barPx}px` }}
                              />
                              <span className="font-mono text-[10px] text-[#8F959E]">{dayLabel.length > 5 ? dayLabel.slice(5) : dayLabel}</span>
                            </div>
                          </Tooltip>
                        )
                      })}
                    </div>
                  )
                })()
              )}
            </SurfaceCard>
          </Col>
        </Row>
      )}

      {/* Breakdown Grid */}
      <Row gutter={[16, 16]}>
        {/* By User */}
        <Col xs={24} lg={12}>
          <SurfaceCard
            title={<span className="text-sm font-semibold text-[#1F2329]">员工 / 部门积分明细</span>}
            extra={
              <Space size={8}>
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined className="text-[#8F959E]" />}
                  value={userKeyword}
                  onChange={(e) => setUserKeyword(e.target.value)}
                  placeholder="搜员工/部门..."
                  aria-label="搜索员工或部门积分明细"
                  className="w-36"
                />
                <Popconfirm
                  title="确认重置全员本月已用积分为 0？"
                  description="适用于新账期结算，历史消费流水将完整保留。"
                  okText="确认清零"
                  cancelText="取消"
                  onConfirm={() => handleResetMonthlyBudgets()}
                >
                  <Button size="small">月初重置已用</Button>
                </Popconfirm>
              </Space>
            }
            bodyPadding={0}
          >
            <Table
              rowKey="user_id"
              size="small"
              columns={userColumns}
              dataSource={filteredBillingUsers}
              scroll={{ x: 520 }}
              pagination={{ pageSize: 10, size: 'small', showTotal: (t) => `共 ${t} 人` }}
            />
          </SurfaceCard>
        </Col>

        {/* By Model */}
        <Col xs={24} lg={12}>
          <SurfaceCard
            title={<span className="text-sm font-semibold text-[#1F2329]">按模型真实调用积分统计</span>}
            bodyPadding={0}
          >
            <Table
              rowKey="model_id"
              size="small"
              columns={modelColumns}
              dataSource={data?.by_model || []}
              scroll={{ x: 520 }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="暂无真实模型调用记录；发起任意对话后将自动按精确 Token 核算积分。"
                  />
                ),
              }}
              pagination={{ pageSize: 10, size: 'small', showTotal: (t) => `共 ${t} 个模型` }}
            />
          </SurfaceCard>
        </Col>
      </Row>

      {/* Immutable Billing Ledger */}
      <SurfaceCard
        title={<span className="text-sm font-semibold text-[#1F2329]">不可篡改积分计费流水 (Billing Ledger)</span>}
        extra={
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined className="text-[#8F959E]" />}
            value={ledgerKeyword}
            onChange={(e) => setLedgerKeyword(e.target.value)}
            placeholder="搜索成员、模型、Trace ID 或备注..."
            aria-label="搜索计费流水"
            className="w-64"
          />
        }
        bodyPadding={0}
      >
        <Table
          rowKey="id"
          size="small"
          columns={ledgerColumns}
          dataSource={filteredLedger}
          scroll={{ x: 860 }}
          pagination={{
            pageSize: 15,
            size: 'small',
            showSizeChanger: true,
            pageSizeOptions: ['15', '30', '50'],
            showTotal: (t) => `共 ${t} 条流水`,
          }}
        />
      </SurfaceCard>

      {/* Recharge Modal */}
      <Modal
        open={showRecharge}
        destroyOnHidden
        width={440}
        title="充值企业主积分池"
        onCancel={() => setShowRecharge(false)}
        onOk={handleRecharge}
        okText="确认入账"
        cancelText="取消"
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div>
            <label htmlFor="billing-recharge-amount" className="mb-1.5 block font-medium text-[#1F2329]">
              充值积分数
            </label>
            <InputNumber
              id="billing-recharge-amount"
              className="w-full font-mono"
              min={1}
              value={Number(rechargeAmount) || 0}
              onChange={(v) => setRechargeAmount(String(v ?? ''))}
            />
          </div>
          <div>
            <label htmlFor="billing-recharge-note" className="mb-1.5 block font-medium text-[#1F2329]">
              备注说明
            </label>
            <Input
              id="billing-recharge-note"
              name="billing_recharge_note"
              value={rechargeNote}
              onChange={(e) => setRechargeNote(e.target.value)}
            />
          </div>
        </div>
      </Modal>

      {/* Settings Modal */}
      <Modal
        open={showSettings}
        destroyOnHidden
        width={460}
        title="配置企业积分规则与预警线"
        onCancel={() => setShowSettings(false)}
        onOk={handleSaveSettings}
        okText="保存配置"
        cancelText="取消"
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div>
            <label htmlFor="billing-rate-input" className="mb-1.5 block font-medium text-[#1F2329]">
              积分折算系数（每基准计费单位折合积分）
            </label>
            <InputNumber
              id="billing-rate-input"
              className="w-full font-mono"
              min={1}
              value={Number(rateInput) || 0}
              onChange={(v) => setRateInput(String(v ?? ''))}
            />
            <p className="mt-1 mb-0 text-[11px] text-[#8F959E]">
              各模型内部单价仅在「模型管理」中配置，系统会自动按此系数统一核算为企业积分。
            </p>
          </div>
          <div>
            <label htmlFor="billing-alert-input" className="mb-1.5 block font-medium text-[#1F2329]">
              余额低水位告警阈值（积分）
            </label>
            <InputNumber
              id="billing-alert-input"
              className="w-full font-mono"
              min={0}
              value={Number(alertInput) || 0}
              onChange={(v) => setAlertInput(String(v ?? ''))}
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
