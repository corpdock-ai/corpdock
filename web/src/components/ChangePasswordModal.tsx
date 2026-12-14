import { useState } from 'react'
import { AlertCircle, Check, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, X } from 'lucide-react'
import {
  ApiError,
  apiJSON,
  setAuthToken,
  setRefreshToken,
  validatePasswordStrength,
} from '../lib/api'

interface Props {
  open: boolean
  username?: string
  mustChangePassword?: boolean
  onClose: () => void
  onChanged: () => void
}

export default function ChangePasswordModal({
  open,
  username,
  mustChangePassword,
  onClose,
  onChanged,
}: Props) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [okMsg, setOkMsg] = useState('')

  if (!open) return null

  const pwCheck = validatePasswordStrength(newPassword)

  function resetAndClose() {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setErrMsg('')
    setOkMsg('')
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!currentPassword) {
      setErrMsg('请输入当前原密码')
      return
    }
    if (!pwCheck.ok) {
      setErrMsg(pwCheck.error)
      return
    }
    if (newPassword === currentPassword) {
      setErrMsg('新密码不能与当前原密码相同')
      return
    }
    if (newPassword !== confirmPassword) {
      setErrMsg('两次输入的新密码不一致')
      return
    }
    setBusy(true)
    setErrMsg('')
    setOkMsg('')
    try {
      const res = await apiJSON<{ token?: string; refresh_token?: string; token_version?: number }>(
        '/api/v1/auth/password',
        {
          method: 'POST',
          body: JSON.stringify({
            current_password: currentPassword,
            new_password: newPassword,
          }),
        },
      )
      if (res.token) setAuthToken(res.token)
      if (res.refresh_token) setRefreshToken(res.refresh_token)
      setOkMsg('密码已安全更新，其他设备的旧登录态已自动作废')
      onChanged()
      setTimeout(() => {
        resetAndClose()
      }, 900)
    } catch (err: any) {
      if (err instanceof ApiError) {
        setErrMsg(err.message)
      } else {
        setErrMsg(err?.message || '修改密码失败，请稍后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0D9468]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">修改登录密码</h3>
              <p className="text-[11px] text-[#71717A]">
                {mustChangePassword
                  ? '建议立即替换系统初始密码，保障企业账号安全'
                  : '修改后当前浏览器保持登录，其他设备将自动下线'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="关闭修改密码弹窗"
            className="rounded-lg p-1.5 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={username || ''}
            readOnly
            hidden
            aria-hidden="true"
            tabIndex={-1}
          />
          <div>
            <label htmlFor="cpw-current" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
              当前原密码
            </label>
            <div className="flex items-center rounded-xl border border-black/[0.12] bg-white px-3 focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
              <input
                id="cpw-current"
                name="current-password"
                type={showPw ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="请输入当前正在使用的密码"
                className="h-10 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? '隐藏密码' : '显示密码'}
                className="rounded-md p-1 text-[#A1A1AA] hover:text-[#52525B]"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="cpw-new" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
              新密码
            </label>
            <input
              id="cpw-new"
              name="new-password"
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="8-32 位，需同时包含字母和数字"
              className="h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none focus:border-[#0D9468] focus:ring-2 focus:ring-[#0D9468]/15"
            />
            {newPassword.length > 0 && (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <div className="grid flex-1 grid-cols-3 gap-1">
                    {[1, 2, 3].map((lvl) => (
                      <div
                        key={lvl}
                        className={`h-1 rounded-full ${
                          pwCheck.score >= lvl
                            ? pwCheck.score === 1
                              ? 'bg-rose-400'
                              : pwCheck.score === 2
                                ? 'bg-amber-400'
                                : 'bg-[#0D9468]'
                            : 'bg-black/[0.08]'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-[10.5px] font-medium text-[#71717A]">{pwCheck.label}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                  <span className={`inline-flex items-center gap-1 ${pwCheck.lengthOk ? 'text-[#0D9468]' : 'text-[#8E95A2]'}`}>
                    <Check className="h-3 w-3" /> 8-32 位
                  </span>
                  <span className={`inline-flex items-center gap-1 ${pwCheck.hasLetter ? 'text-[#0D9468]' : 'text-[#8E95A2]'}`}>
                    <Check className="h-3 w-3" /> 含字母
                  </span>
                  <span className={`inline-flex items-center gap-1 ${pwCheck.hasNumber ? 'text-[#0D9468]' : 'text-[#8E95A2]'}`}>
                    <Check className="h-3 w-3" /> 含数字
                  </span>
                </div>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="cpw-confirm" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
              确认新密码
            </label>
            <input
              id="cpw-confirm"
              name="confirm-new-password"
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="请再次输入新密码"
              className="h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none focus:border-[#0D9468] focus:ring-2 focus:ring-[#0D9468]/15"
            />
          </div>

          {errMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errMsg}</span>
            </div>
          )}

          {okMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{okMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={resetAndClose}
              className="h-9 rounded-xl border border-black/[0.1] px-4 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-60"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {busy ? '保存中...' : '确认修改密码'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
