import { useState } from 'react'
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react'
import { ApiError, AuthPrincipal, apiJSON, setActiveUserId, setAuthToken } from '../lib/api'
import { WorkspaceBranding } from '../lib/brandPresets'
import LanguageSwitcher from './LanguageSwitcher'

interface Props {
  open: boolean
  requiredMode?: boolean
  branding?: WorkspaceBranding
  onClose?: () => void
  onLoggedIn: (user: AuthPrincipal) => void
}

export default function LoginModal({ open, requiredMode = false, branding, onClose, onLoggedIn }: Props) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  if (!open) return null

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const id = identifier.trim()
    if (!id) {
      setErrMsg('请输入企业账号或邮箱')
      return
    }
    setBusy(true)
    setErrMsg('')
    try {
      const res = await apiJSON<{ token: string; user: AuthPrincipal }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: id, password }),
      })
      setAuthToken(res.token)
      setActiveUserId('')
      setIdentifier('')
      setPassword('')
      onLoggedIn(res.user)
    } catch (err: any) {
      if (err instanceof ApiError) {
        setErrMsg(err.message)
      } else {
        setErrMsg(err?.message || '登录失败，请检查账号或联系管理员')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        requiredMode ? 'bg-[#F8F9FA]' : 'bg-black/35 backdrop-blur-[2px]'
      }`}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-5">
          <div className="flex items-center gap-3">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold text-white"
              style={{ backgroundColor: branding?.accent_hex || '#0D9468' }}
            >
              {branding?.company_short || 'C'}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#18181B]">
                登录 {branding?.company_name || '企坞'}
              </h2>
              <p className="mt-0.5 text-xs text-[#71717A]">
                {branding?.subtitle || (requiredMode ? '请登录你的企业账号以继续使用' : '使用企业账号登录工作台')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <LanguageSwitcher variant="compact" />
            {!requiredMode && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭登录弹窗"
                className="rounded-lg p-1.5 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {branding?.welcome_banner && (
            <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 py-2.5 text-xs leading-relaxed text-[#0B7A56]">
              {branding.welcome_banner}
            </div>
          )}
          <div>
            <label htmlFor="login-identifier" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
              账号
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-black/[0.12] bg-white px-3 focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
              <KeyRound className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
              <input
                id="login-identifier"
                name="username"
                autoComplete="username"
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="用户名、邮箱或工号"
                className="h-10 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
              密码
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入登录密码（未设密码可留空）"
              className="h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-sm text-[#18181B] placeholder-[#A1A1AA] focus:border-[#0D9468] focus:outline-none focus:ring-2 focus:ring-[#0D9468]/15"
            />
          </div>

          {errMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            style={{ backgroundColor: branding?.accent_hex || '#0D9468' }}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium text-white shadow-xs transition hover:brightness-95 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {busy ? '正在登录...' : '登录'}
          </button>

          <p className="pt-1 text-center text-[11px] text-[#A1A1AA]">
            数据全量内网私有存储 · 部门权限隔离 · 离职毫秒级停权
          </p>
        </form>
      </div>
    </div>
  )
}
