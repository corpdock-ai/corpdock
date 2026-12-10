import { useState } from 'react'
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react'
import { ApiError, AuthPrincipal, apiJSON, setActiveUserId, setAuthToken } from '../lib/api'

interface Props {
  open: boolean
  requiredMode?: boolean
  onClose?: () => void
  onLoggedIn: (user: AuthPrincipal) => void
}

export default function LoginModal({ open, requiredMode = false, onClose, onLoggedIn }: Props) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  if (!open) return null

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const id = identifier.trim()
    if (!id) {
      setErrMsg('请输入企业用户名、邮箱或员工 ID（例如 leo）')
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
        setErrMsg(err?.message || '登录失败，请确认用户名或联系企业管理员')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        requiredMode ? 'bg-[#F5F7F6]' : 'bg-black/40 backdrop-blur-[2px]'
      }`}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#EAECEF] bg-gradient-to-r from-[#047857] to-[#065F46] px-6 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">企坞 CorpDock · 企业身份签发登录</h2>
              <p className="text-[11px] text-emerald-100">
                {requiredMode ? '当前实例已启用严格鉴权模式（CORPDOCK_AUTH_MODE=required）' : '签发 7 天有效 HS256 Bearer JWT，受部门 SQL RBAC 隔离保护'}
              </p>
            </div>
          </div>
          {!requiredMode && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭登录弹窗"
              className="rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label htmlFor="login-identifier" className="mb-1.5 block text-xs font-medium text-[#374151]">
              企业员工账号（用户名 / 邮箱 / 员工 ID）
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-[#D1D5DB] bg-white px-3 focus-within:border-[#047857] focus-within:ring-2 focus-within:ring-[#047857]/15">
              <KeyRound className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
              <input
                id="login-identifier"
                name="username"
                autoComplete="username"
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="如 leo / zhangsan / lisi / user-admin"
                className="h-10 flex-1 bg-transparent text-sm text-[#1D2129] placeholder-[#9CA3AF] outline-none"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-[#86909C]">
              已离职停权（disabled）员工将被后端策略引擎实时拦截并返回 HTTP 403。
            </p>
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-[#374151]">
              登录密码（已设密码账号必填 · PBKDF2-SHA256 验密）
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="本地未设密码的演示账号可留空直登"
              className="h-10 w-full rounded-xl border border-[#D1D5DB] bg-white px-3 text-sm text-[#1D2129] placeholder-[#9CA3AF] focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/15"
            />
          </div>

          {errMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-medium text-white shadow-xs transition hover:bg-[#065F46] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {busy ? '正在签发 JWT 令牌...' : '确认登录并进入企业工作台'}
          </button>
        </form>
      </div>
    </div>
  )
}
