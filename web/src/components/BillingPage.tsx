import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Coins,
  Cpu,
  Download,
  PlusCircle,
  Printer,
  RefreshCw,
  Settings2,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react'
import { BillingSummaryResp, ModelItem, apiJSON, downloadWithAuth } from '../lib/api'
import { buildBillingStatementHTML } from '../lib/billingStatement'
import { buildBillingForecastMarkdown, forecastMonthEndBilling } from '../lib/billingForecast'
import { formatTokenCount } from '../lib/agentRuntime'
import { DEFAULT_CREDITS_PER_USD, creditsToUsd, formatCredits, usdToCredits } from '../lib/credits'
import { BrandIcon, Pagination, SearchableSelect, Switch, detectModelBrand, usePagination } from './ui'

export default function BillingPage() {
  const [data, setData] = useState<BillingSummaryResp | null>(null)
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState('')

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

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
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
      notify('保存降级策略失败：' + (e?.message || '仅超管可修改'))
    } finally {
      setSavingPolicy(false)
    }
  }

  async function handleRecharge() {
    const amt = parseFloat(rechargeAmount)
    if (!amt || amt <= 0) return
    await apiJSON('/api/v1/billing/recharge', {
      method: 'POST',
      body: JSON.stringify({ amount_credits: amt, note: rechargeNote }),
    })
    setShowRecharge(false)
    notify(`成功充值 ${amt.toLocaleString()} 积分`)
    load()
  }

  async function handleSaveSettings() {
    const rate = parseFloat(rateInput)
    const alertVal = parseFloat(alertInput)
    if (!rate || rate <= 0) return
    await apiJSON('/api/v1/billing/settings', {
      method: 'PUT',
      body: JSON.stringify({ credits_per_usd: rate, low_balance_alert: alertVal || 0 }),
    })
    setShowSettings(false)
    notify('企业积分换算规则与预警阈值已更新')
    load()
  }

  async function handleSaveDeptBudget(deptId: string, deptName: string) {
    const valCredits = parseFloat(editingDeptBudget)
    const rate = data?.wallet?.credits_per_usd && data.wallet.credits_per_usd > 0 ? data.wallet.credits_per_usd : DEFAULT_CREDITS_PER_USD
    if (isNaN(valCredits) || valCredits < 0 || valCredits > 10_000_000) {
      notify('单人月度额度须在 0 ～ 10,000,000 积分之间')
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
      notify('批量调额失败：' + (e?.message || '仅限企业超级管理员'))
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
    const label = uid ? '重置该员工本月已用积分为 0' : '重置全员本月已用积分为 0（新账期结算）'
    if (!confirm(`确认${label}？历史消费流水将完整保留。`)) return
    await apiJSON('/api/v1/billing/reset-monthly-budgets', {
      method: 'POST',
      body: JSON.stringify(uid ? { user_id: uid } : {}),
    })
    notify(uid ? '该员工月度已用积分已清零' : '全员新账期月度已用积分已清零')
    load()
  }

  const wallet = data?.wallet
  const totals = data?.totals
  const creditsRate = wallet?.credits_per_usd && wallet.credits_per_usd > 0 ? wallet.credits_per_usd : DEFAULT_CREDITS_PER_USD
  const [ledgerKeyword, setLedgerKeyword] = useState('')
  const [userKeyword, setUserKeyword] = useState('')

  const filteredBillingUsers = (data?.by_user || []).filter((u) => {
    const q = userKeyword.trim().toLowerCase()
    if (!q) return true
    return u.display_name.toLowerCase().includes(q) || (u.department_name || '').toLowerCase().includes(q)
  })
  const billingUsersPager = usePagination(filteredBillingUsers, 10)
  const billingModelsPager = usePagination(data?.by_model || [], 10)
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
  const ledgerPager = usePagination(filteredLedger, 15)

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">计费与企业积分中心</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">
            基于每次真实对话与工具调用的字数消耗自动核算企业积分，实时扣减主积分池并触发员工月度超额保护。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            onClick={() =>
              downloadWithAuth('/api/v1/billing/export?format=csv', `corpdock-billing-${new Date().toISOString().slice(0, 10)}.csv`)
                .then(() => notify('财务对账流水 CSV 已下载（UTF-8 BOM，Excel 直开无乱码）'))
                .catch((e) => notify('导出失败：' + e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <Download className="h-3.5 w-3.5" />
            导出对账 CSV
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={() => {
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
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-2 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            月度报表 (PDF)
          </button>
          <button
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新账单
          </button>
          <button
            onClick={() => setShowSettings(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <Settings2 className="h-3.5 w-3.5" />
            积分规则
          </button>
          <button
            onClick={() => setShowRecharge(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white shadow-xs hover:bg-[#0B7A56]"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            充值积分
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>企业主积分池余额</span>
            <Coins className="h-4 w-4 text-[#0B7A56]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#0B7A56]">
            {formatCredits(wallet?.balance_credits ?? 0)}
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">
            低水位预警线 {formatCredits(wallet?.low_balance_alert ?? 500, { withUnit: true })}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>累计真实 Token 消耗</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D2129]">
            {(totals?.total_tokens ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#86909C]">
            输入 {(totals?.prompt_tokens ?? 0).toLocaleString()} / 输出 {(totals?.completion_tokens ?? 0).toLocaleString()}
          </div>
          {Number(totals?.cached_tokens || 0) > 0 && (
            <div
              className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF7F3] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#0B7A56]"
              title={`累计 KV 缓存命中 ${Number(totals?.cached_tokens || 0).toLocaleString()} Tokens，占全部输入 ${totals?.cache_hit_pct || 0}%`}
            >
              ⚡ 缓存命中 {formatTokenCount(totals?.cached_tokens || 0)} · {totals?.cache_hit_pct || 0}%
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>累计消耗企业积分</span>
            <Sparkles className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D2129]">
            {formatCredits(totals?.credits_consumed ?? 0, { decimals: 2 })}
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">
            按「模型管理」内部单价自动折算扣减
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>积分折算系数</span>
            <Cpu className="h-4 w-4 text-violet-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D2129]">
            {formatCredits(creditsRate)} <span className="text-xs font-normal text-[#86909C]">积分 / 基准单位</span>
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">
            模型内部单价仅在「模型管理」统一维护
          </div>
        </div>
      </div>

      {/* Month-End Burn Rate & Overspend Forecast Strip (Sprint 85) */}
      {data?.by_department && data.by_department.length > 0 && (() => {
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAECEF] bg-white px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-[#1D2129]">
                本月积分预测（第 {fc.dayOfMonth}/{fc.daysInMonth} 天）
              </span>
              <span className="text-[#52525B]">
                日均消耗 <strong className="font-mono text-[#1D2129]">{formatCredits(usdToCredits(fc.dailyBurnUsd, creditsRate), { withUnit: true })}/天</strong>
              </span>
              <span className="text-[#52525B]">
                预计月末总计{' '}
                <strong
                  className={`font-mono ${
                    fc.projectedPct >= 100
                      ? 'text-rose-600'
                      : fc.projectedPct >= 80
                        ? 'text-amber-700'
                        : 'text-[#0B7A56]'
                  }`}
                >
                  {formatCredits(usdToCredits(fc.projectedTotalUsd, creditsRate), { withUnit: true })}
                </strong>
                {fc.totalBudgetUsd > 0 && (
                  <span className="ml-1 text-[#86909C]">
                    / 额度 {formatCredits(usdToCredits(fc.totalBudgetUsd, creditsRate), { withUnit: true })}（{fc.projectedPct}%）
                  </span>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {fc.atRiskDepts.length === 0 ? (
                <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[10.5px] font-medium text-[#0B7A56]">
                  ✓ 各部门月末积分均在安全水位内
                </span>
              ) : (
                fc.atRiskDepts.slice(0, 3).map((d) => (
                  <span
                    key={d.id}
                    className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-medium text-amber-800"
                  >
                    ⚠ {d.name} 预计达 {d.projectedPct}%（{formatCredits(usdToCredits(d.projectedUsd, creditsRate), { withUnit: true })}）
                  </span>
                ))
              )}
              <button
                type="button"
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
                className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#FAFAFB] px-2 py-0.5 text-[10.5px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Download className="h-3 w-3" />
                导出预测简报
              </button>
            </div>
          </div>
        )
      })()}

      {/* Smart Budget Soft-Fallback Policy Strip */}
      <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1D2129]">
              <span>省钱不断工 · 个人额度预警自动切经济模型</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${policyEnabled ? 'bg-[#0D9468] text-white' : 'bg-white text-[#86909C]'}`}>
                {policyEnabled ? `已开启 · 达 ${policyThreshold}% 自动降级` : '未开启'}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#52525B]">
              员工月度消费接近上限时，自动平滑切换到低价或本地 Ollama 模型继续办公，避免硬熔断中断任务。
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="inline-flex items-center gap-2 rounded-lg border border-[#EAECEF] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D2129]">
              <Switch
                id="billing-policy-enabled"
                size="sm"
                ariaLabel="启用额度自动降级"
                checked={policyEnabled}
                onChange={(next) => setPolicyEnabled(next)}
              />
              <span>启用降级</span>
            </div>
            <SearchableSelect
              id="billing-policy-threshold"
              ariaLabel="触发降级额度比例"
              size="sm"
              searchable={false}
              className="w-44"
              value={String(policyThreshold)}
              onChange={(val) => setPolicyThreshold(Number(val))}
              options={[
                { value: '70', label: '达到 70% 额度' },
                { value: '80', label: '达到 80% 额度（推荐）' },
                { value: '90', label: '达到 90% 额度' },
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
            <button
              type="button"
              disabled={savingPolicy}
              onClick={handleSaveBudgetPolicy}
              className="h-8 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              {savingPolicy ? '保存中...' : '保存策略'}
            </button>
          </div>
        </div>
      </div>

      {/* Department Cost Distribution & 14-Day Spend Trend (v0.1.24) */}
      {((data?.by_department && data.by_department.length > 0) || (data?.daily_trend && data.daily_trend.length > 0)) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 flex items-center justify-between text-xs font-semibold text-[#1D2129]">
              <span>按部门积分额度与消耗分布</span>
              <span className="text-[11px] font-normal text-[#86909C]">80% 自动推三端群告警</span>
            </div>
            <div className="space-y-2.5">
              {(data?.by_department || []).map((d) => {
                const pct = Math.min(100, (d.used_budget_usd / Math.max(d.monthly_budget_usd, 0.01)) * 100)
                return (
                  <div key={d.department_id} className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#1D2129]">
                        {d.department_name}{' '}
                        <span className="text-[11px] font-normal text-[#86909C]">({d.member_count} 人)</span>
                      </span>
                      {editingDeptId === d.department_id ? (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-[10.5px] text-[#86909C]">人均</span>
                          <input
                            id={`dept-budget-${d.department_id}`}
                            name="dept_per_member_budget"
                            aria-label={`设置 ${d.department_name} 人均月度积分额度`}
                            type="number"
                            min={0}
                            max={10000000}
                            step={1000}
                            value={editingDeptBudget}
                            onChange={(e) => setEditingDeptBudget(e.target.value)}
                            className="h-6 w-20 rounded border border-[#0D9468] px-1.5 font-mono text-[11px] focus:outline-none"
                          />
                          <span className="text-[10.5px] text-[#86909C]">积分</span>
                          <button
                            type="button"
                            onClick={() => handleSaveDeptBudget(d.department_id, d.department_name)}
                            className="rounded bg-[#0D9468] px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-[#0B7A56]"
                          >
                            应用
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingDeptId('')}
                            className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10.5px] text-[#4E5969]"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-[11px] text-[#4E5969]">
                            {formatCredits(usdToCredits(d.used_budget_usd, creditsRate))} / {formatCredits(usdToCredits(d.monthly_budget_usd, creditsRate))} 积分
                          </span>
                          {d.member_count > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDeptId(d.department_id)
                                setEditingDeptBudget(
                                  String(Math.round(usdToCredits(d.monthly_budget_usd / Math.max(d.member_count, 1), creditsRate))),
                                )
                              }}
                              title="一键统一调整该部门全员人均月度积分额度"
                              className="rounded border border-[#E5E7EB] px-1.5 py-0 text-[10px] font-medium text-[#0B7A56] hover:border-[#0D9468] hover:bg-[#F6FBF9]"
                            >
                              批量调额
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F2F3F5]">
                      <div
                        className={`h-full rounded-full transition-all ${pct >= 80 ? 'bg-amber-500' : 'bg-[#0D9468]'}`}
                        style={{ width: `${Math.max(d.credits_used > 0 ? 3 : 0, pct)}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 flex items-center justify-between text-xs font-semibold text-[#1D2129]">
              <span>近 14 天真实 Token 消耗趋势</span>
              <span className="font-mono text-[11px] font-normal text-[#86909C]">
                {(data?.daily_trend || []).length} 个活跃日
              </span>
            </div>
            {(data?.daily_trend || []).length === 0 ? (
              <div className="py-8 text-center text-xs text-[#86909C]">近 14 天暂无消费记录</div>
            ) : (
              (() => {
                const trend = data?.daily_trend || []
                const maxTok = Math.max(1, ...trend.map((x) => x.total_tokens))
                return (
                  <div className="flex h-36 items-end gap-2 pt-3">
                    {trend.map((t) => {
                      const barPx = Math.max(10, Math.round((t.total_tokens / maxTok) * 96))
                      return (
                        <div key={t.day} className="group flex flex-1 flex-col items-center justify-end gap-1">
                          <span className="font-mono text-[9.5px] text-[#71717A]">
                            {t.total_tokens >= 1000 ? `${(t.total_tokens / 1000).toFixed(0)}K` : t.total_tokens}
                          </span>
                          <div
                            className="w-full max-w-[40px] rounded-t-md bg-[#0D9468]/85 transition hover:bg-[#0B7A56]"
                            style={{ height: `${barPx}px` }}
                            title={`${t.day}: ${t.calls} 次调用 · ${t.total_tokens.toLocaleString()} Tokens · ${formatCredits(usdToCredits(t.cost_usd, creditsRate), { withUnit: true })}`}
                          />
                          <span className="font-mono text-[9.5px] text-[#86909C]">{t.day.slice(5)}</span>
                        </div>
                      )
                    })}
                  </div>
                )
              })()
            )}
          </div>
        </div>
      )}

      {/* Breakdown Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* By User */}
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-[#F2F3F5] px-5 py-3.5 text-xs font-semibold text-[#1D2129]">
            <div className="flex min-w-0 items-center gap-2 truncate">
              <Users className="h-4 w-4 shrink-0 text-[#0B7A56]" />
              <span className="truncate">员工 / 部门积分明细</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 font-normal">
              <input
                type="search"
                value={userKeyword}
                onChange={(e) => setUserKeyword(e.target.value)}
                placeholder="搜员工/部门..."
                aria-label="搜索员工或部门积分明细"
                className="h-7 w-32 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-2.5 text-[11px] text-[#1D2129] outline-none focus:border-[#0D9468] focus:bg-white"
              />
              <button
                type="button"
                onClick={() => handleResetMonthlyBudgets()}
                className="rounded-md border border-[#E5E7EB] bg-white px-2 py-1 text-[10px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                title="新月度账期一键将全员已用额度清零"
              >
                月初重置已用
              </button>
            </div>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="px-4 py-2.5 font-medium">员工 / 部门</th>
                <th className="px-4 py-2.5 font-medium">真实 Tokens</th>
                <th className="px-4 py-2.5 font-medium">消耗积分</th>
                <th className="px-4 py-2.5 text-right font-medium">月度额度进度</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {billingUsersPager.items.map((u) => {
                const pct = Math.min(100, (u.used_budget_usd / Math.max(u.monthly_budget_usd, 0.01)) * 100)
                return (
                  <tr key={u.user_id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#1D2129]">{u.display_name}</div>
                      <div className="text-[11px] text-[#86909C]">{u.department_name}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#4E5969]">{u.total_tokens.toLocaleString()}</td>
                    <td className="px-4 py-3 font-mono font-medium text-[#0B7A56]">{u.credits_used.toFixed(3)}</td>
                    <td className="px-4 py-3 text-right">
                      {editingBudgetUid === u.user_id ? (
                        <div className="inline-flex items-center gap-1">
                          <input
                            id={`billing-edit-budget-${u.user_id}`}
                            name="user_monthly_budget_credits"
                            aria-label={`编辑 ${u.display_name} 月度积分上限`}
                            type="number"
                            min={0}
                            step={1000}
                            value={editingBudgetVal}
                            onChange={(e) => setEditingBudgetVal(e.target.value)}
                            className="h-6 w-20 rounded border border-[#0D9468] px-1.5 text-right font-mono text-[11px]"
                          />
                          <span className="text-[10px] text-[#86909C]">积分</span>
                          <button
                            type="button"
                            onClick={() => handleSaveUserBudget(u.user_id)}
                            className="rounded bg-[#0D9468] px-1.5 py-0.5 text-[10px] font-medium text-white"
                          >
                            存
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBudgetUid('')}
                            className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#4E5969]"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#1D2129]">
                            <span>
                              {formatCredits(usdToCredits(u.used_budget_usd, creditsRate))} / {formatCredits(usdToCredits(u.monthly_budget_usd, creditsRate))} 积分
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBudgetUid(u.user_id)
                                setEditingBudgetVal(String(Math.round(usdToCredits(u.monthly_budget_usd, creditsRate))))
                              }}
                              className="rounded border border-[#E5E7EB] px-1.5 py-0 text-[10px] font-sans text-[#0B7A56] hover:border-[#0D9468] hover:bg-[#F6FBF9]"
                            >
                              调额
                            </button>
                          </div>
                          <div className="ml-auto mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-[#F2F3F5]">
                            <div
                              className={`h-full rounded-full ${pct >= 90 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-[#0D9468]'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <Pagination
            compact
            total={billingUsersPager.total}
            page={billingUsersPager.page}
            pageSize={billingUsersPager.pageSize}
            onPageChange={billingUsersPager.setPage}
            onPageSizeChange={billingUsersPager.setPageSize}
          />
        </div>

        {/* By Model */}
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="flex items-center gap-2 border-b border-[#F2F3F5] px-5 py-3.5 text-xs font-semibold text-[#1D2129]">
            <Cpu className="h-4 w-4 text-violet-600" />
            按模型真实调用积分统计
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="whitespace-nowrap px-4 py-2.5 font-medium">模型名称</th>
                <th className="whitespace-nowrap px-3 py-2.5 font-medium">调用次数</th>
                <th className="whitespace-nowrap px-3 py-2.5 font-medium">输入 / 输出 Tokens</th>
                <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">消耗积分</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {(data?.by_model || []).length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-xs text-[#86909C]">
                    暂无真实模型调用记录；发起任意对话后将自动按精确 Token 核算积分。
                  </td>
                </tr>
              ) : (
                billingModelsPager.items.map((m) => (
                  <tr key={m.model_id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3 font-mono font-medium text-[#1D2129]">
                      <div className="flex items-center gap-2">
                        <BrandIcon brand={detectModelBrand(m.model_id, m.model_id)} size={15} />
                        <span>{m.model_id}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#4E5969]">{m.calls} 次</td>
                    <td className="px-4 py-3 font-mono text-[#4E5969]">
                      {m.prompt_tokens.toLocaleString()} / {m.completion_tokens.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#0B7A56]">
                      {formatCredits(m.credits_used, { decimals: 3, withUnit: true })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            compact
            total={billingModelsPager.total}
            page={billingModelsPager.page}
            pageSize={billingModelsPager.pageSize}
            onPageChange={billingModelsPager.setPage}
            onPageSizeChange={billingModelsPager.setPageSize}
          />
        </div>
      </div>

      {/* Immutable Billing Ledger */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F3F5] px-5 py-3.5 text-xs font-semibold text-[#1D2129]">
          <span>不可篡改积分计费流水 (Billing Ledger)</span>
          <input
            type="search"
            value={ledgerKeyword}
            onChange={(e) => setLedgerKeyword(e.target.value)}
            placeholder="搜索成员、模型、Trace ID 或备注..."
            aria-label="搜索计费流水"
            className="h-7 w-60 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-2.5 font-normal text-[11px] text-[#1D2129] outline-none focus:border-[#0D9468] focus:bg-white"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="px-4 py-2.5 font-medium">时间</th>
                <th className="px-4 py-2.5 font-medium">类型</th>
                <th className="px-4 py-2.5 font-medium">操作人 / 模型</th>
                <th className="px-4 py-2.5 font-medium">明细说明</th>
                <th className="px-4 py-2.5 text-right font-medium">积分变动</th>
                <th className="px-4 py-2.5 text-right font-medium">变动后余额</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {ledgerPager.items.map((l) => (
                <tr key={l.id} className="hover:bg-[#F7F8FA]/80">
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-[#86909C]">
                    {new Date(l.created_at).toLocaleString()}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        l.tx_type === 'recharge'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-[#EEF7F3] text-[#0B7A56]'
                      }`}
                    >
                      {l.tx_type === 'recharge' ? '积分充值' : '调用扣费'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#1D2129]">{l.user_name || l.user_id}</div>
                    {l.model_id && <div className="font-mono text-[10px] text-[#86909C]">{l.model_id}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-[#4E5969]">
                    <div>{l.note}</div>
                    {l.trace_id && <div className="font-mono text-[10px] text-[#86909C]">Trace: {l.trace_id}</div>}
                  </td>
                  <td
                    className={`whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold ${
                      l.credits_delta >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {l.credits_delta >= 0 ? '+' : ''}
                    {l.credits_delta.toFixed(4)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#1D2129]">
                    {l.balance_after.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          total={ledgerPager.total}
          page={ledgerPager.page}
          pageSize={ledgerPager.pageSize}
          onPageChange={ledgerPager.setPage}
          onPageSizeChange={ledgerPager.setPageSize}
          pageSizeOptions={[15, 30, 50]}
        />
      </div>

      {/* Recharge Modal */}
      {showRecharge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">充值企业主积分池</h3>
              <button type="button" aria-label="关闭充值弹窗" onClick={() => setShowRecharge(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div>
                <label htmlFor="billing-recharge-amount" className="mb-1 block font-medium text-[#1D2129]">充值积分数</label>
                <input
                  id="billing-recharge-amount"
                  name="billing_recharge_amount"
                  type="number"
                  value={rechargeAmount}
                  onChange={(e) => setRechargeAmount(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label htmlFor="billing-recharge-note" className="mb-1 block font-medium text-[#1D2129]">备注说明</label>
                <input
                  id="billing-recharge-note"
                  name="billing_recharge_note"
                  value={rechargeNote}
                  onChange={(e) => setRechargeNote(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => setShowRecharge(false)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                onClick={handleRecharge}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                确认入账
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">配置企业积分规则与预警线</h3>
              <button type="button" aria-label="关闭积分规则弹窗" onClick={() => setShowSettings(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div>
                <label htmlFor="billing-rate-input" className="mb-1 block font-medium text-[#1D2129]">
                  积分折算系数（每基准计费单位折合积分）
                </label>
                <input
                  id="billing-rate-input"
                  name="billing_rate_input"
                  type="number"
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                />
                <p className="mt-1 text-[11px] text-[#86909C]">
                  各模型内部单价仅在「模型管理」中配置，系统会自动按此系数统一核算为企业积分。
                </p>
              </div>
              <div>
                <label htmlFor="billing-alert-input" className="mb-1 block font-medium text-[#1D2129]">余额低水位告警阈值（积分）</label>
                <input
                  id="billing-alert-input"
                  name="billing_alert_input"
                  type="number"
                  value={alertInput}
                  onChange={(e) => setAlertInput(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => setShowSettings(false)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                onClick={handleSaveSettings}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
