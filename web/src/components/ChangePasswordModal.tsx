import { useState } from 'react'
import { Alert, Button, Input, Modal } from 'antd'
import { Check, KeyRound } from 'lucide-react'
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
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [okMsg, setOkMsg] = useState('')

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
    <Modal
      open={open}
      onCancel={resetAndClose}
      footer={null}
      destroyOnHidden
      centered
      width={440}
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
            <KeyRound className="h-4 w-4" />
          </span>
          <div>
            <div className="text-[14px] font-semibold text-[#1F2329]">修改登录密码</div>
            <div className="text-[11px] font-normal text-[#646A73]">
              {mustChangePassword
                ? '建议立即替换系统初始密码，保障企业账号安全'
                : '修改后当前浏览器保持登录，其他设备将自动下线'}
            </div>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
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
          <label htmlFor="cpw-current" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
            当前原密码
          </label>
          <Input.Password
            id="cpw-current"
            name="current-password"
            autoComplete="current-password"
            autoFocus
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="请输入当前正在使用的密码"
          />
        </div>

        <div>
          <label htmlFor="cpw-new" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
            新密码
          </label>
          <Input.Password
            id="cpw-new"
            name="new-password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="8-32 位，需同时包含字母和数字"
          />
          {newPassword.length > 0 && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center gap-2">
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
                          : 'bg-[#EAECEF]'
                      }`}
                    />
                  ))}
                </div>
                <span className="text-[11px] font-medium text-[#646A73]">{pwCheck.label}</span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 ${pwCheck.lengthOk ? 'text-[#0D9468]' : 'text-[#86909C]'}`}
                >
                  <Check className="h-3 w-3" /> 8-32 位
                </span>
                <span
                  className={`inline-flex items-center gap-1 ${pwCheck.hasLetter ? 'text-[#0D9468]' : 'text-[#86909C]'}`}
                >
                  <Check className="h-3 w-3" /> 含字母
                </span>
                <span
                  className={`inline-flex items-center gap-1 ${pwCheck.hasNumber ? 'text-[#0D9468]' : 'text-[#86909C]'}`}
                >
                  <Check className="h-3 w-3" /> 含数字
                </span>
              </div>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="cpw-confirm" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
            确认新密码
          </label>
          <Input.Password
            id="cpw-confirm"
            name="confirm-new-password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="请再次输入新密码"
          />
        </div>

        {errMsg && <Alert type="error" showIcon title={<span className="text-xs">{errMsg}</span>} />}
        {okMsg && <Alert type="success" showIcon title={<span className="text-xs">{okMsg}</span>} />}

        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={resetAndClose}>取消</Button>
          <Button type="primary" htmlType="submit" loading={busy}>
            {busy ? '保存中...' : '确认修改密码'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
