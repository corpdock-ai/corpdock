import { useEffect, useState } from 'react'
import { CheckCircle2, EyeOff, Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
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
  })
  const [toast, setToast] = useState('')
  const [confirmCloseHighRisk, setConfirmCloseHighRisk] = useState(false)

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
            对齐 WorkBuddy 企业版安全中心：统一管控全企业高风险技能拦截、沙箱执行默认权限模式、敏感数据防泄密脱敏与长期记忆治理。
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
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={!!cfg.block_high_risk_skill_install}
              onChange={(e) => {
                if (!e.target.checked) {
                  setConfirmCloseHighRisk(true)
                } else {
                  save({ block_high_risk_skill_install: true }, '已开启高风险技能强制拦截')
                }
              }}
              className="h-4 w-4 accent-[#07C160]"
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
            <Lock className="h-4 w-4 text-[#059669]" />
            默认权限与沙箱护栏
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1.5 block font-medium text-[#1D2129]">会话默认执行权限档位</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'default_safe', label: '默认权限（高危动作需确认）' },
                  { id: 'full_access', label: '完全访问（隔离容器免打断）' },
                ].map((m) => (
                  <button
                    key={m.id}
                    onClick={() => save({ default_permission_mode: m.id })}
                    className={`rounded-lg border px-3 py-2 text-left font-medium ${
                      cfg.default_permission_mode === m.id
                        ? 'border-[#07C160] bg-[#E8F8EE] text-[#059669]'
                        : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5">
              <div>
                <div className="font-medium text-[#1D2129]">修改文件前自动创建备份</div>
                <div className="text-[11px] text-[#86909C]">防止 Agent 脚本误覆盖工作空间中的已有文件</div>
              </div>
              <input
                type="checkbox"
                checked={!!cfg.sandbox_file_backup}
                onChange={(e) => save({ sandbox_file_backup: e.target.checked })}
                className="h-4 w-4 accent-[#07C160]"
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
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5">
              <div>
                <div className="font-medium text-[#1D2129]">回答输出敏感信息自动脱敏（DLP）</div>
                <div className="text-[11px] text-[#86909C]">自动掩码中国手机号、身份证号、API Key 与 PEM 私钥</div>
              </div>
              <input
                type="checkbox"
                checked={!!cfg.sensitive_data_redaction}
                onChange={(e) => save({ sensitive_data_redaction: e.target.checked })}
                className="h-4 w-4 accent-[#07C160]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] px-3.5 py-2.5">
              <div>
                <div className="font-medium text-[#1D2129]">允许员工启用跨会话长期记忆</div>
                <div className="text-[11px] text-[#86909C]">记忆按员工账号严格隔离，支持手动增删、确认待定与一键清空</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.memory_enabled !== false}
                onChange={(e) => save({ memory_enabled: e.target.checked })}
                className="h-4 w-4 accent-[#07C160]"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 3: Built-in SSRF & Network Guard Info */}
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
