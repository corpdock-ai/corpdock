import { useEffect, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  Bot,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react'
import {
  ApiError,
  AuthConfigResponse,
  AuthPrincipal,
  apiJSON,
  setAuthToken,
  setRefreshToken,
  validatePasswordStrength,
} from '../lib/api'
import { WorkspaceBranding } from '../lib/brandPresets'
import LanguageSwitcher from './LanguageSwitcher'

interface Props {
  branding: WorkspaceBranding
  onLoggedIn: (user: AuthPrincipal) => void
}

type AuthTab = 'login' | 'register'

export default function LoginPage({ branding, onLoggedIn }: Props) {
  const [tab, setTab] = useState<AuthTab>('login')
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null)

  // Login form state
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showLoginPw, setShowLoginPw] = useState(false)

  // Register form state (WeKnora-style self-service registration)
  const [regUsername, setRegUsername] = useState('')
  const [regDisplayName, setRegDisplayName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regConfirm, setRegConfirm] = useState('')
  const [showRegPw, setShowRegPw] = useState(false)

  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  useEffect(() => {
    let active = true
    apiJSON<AuthConfigResponse>('/api/v1/auth/config')
      .then((cfg) => {
        if (!active) return
        setAuthConfig(cfg)
        if (!cfg.has_users && cfg.allow_registration) {
          setTab('register')
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const accentHex = branding?.accent_hex || '#0D9468'
  const allowRegistration = authConfig?.allow_registration ?? true
  const pwCheck = validatePasswordStrength(regPassword)

  function switchTab(next: AuthTab) {
    setTab(next)
    setErrMsg('')
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    const id = identifier.trim()
    if (!id) {
      setErrMsg('请输入用户名或企业邮箱')
      return
    }
    if (!password) {
      setErrMsg('请输入登录密码')
      return
    }
    setBusy(true)
    setErrMsg('')
    try {
      const res = await apiJSON<{ token: string; refresh_token?: string; user: AuthPrincipal }>(
        '/api/v1/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ identifier: id, password }),
        },
      )
      setAuthToken(res.token)
      if (res.refresh_token) setRefreshToken(res.refresh_token)
      onLoggedIn(res.user)
    } catch (err: any) {
      if (err instanceof ApiError) {
        setErrMsg(err.message)
      } else {
        setErrMsg(err?.message || '登录失败，请检查账号和密码')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault()
    const uname = regUsername.trim()
    const email = regEmail.trim()
    const dname = regDisplayName.trim() || uname
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/.test(uname)) {
      setErrMsg('用户名需为 3-32 位字母/数字/下划线，且以字母或数字开头')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrMsg('请输入有效的企业邮箱地址')
      return
    }
    if (!pwCheck.ok) {
      setErrMsg(pwCheck.error)
      return
    }
    if (regPassword !== regConfirm) {
      setErrMsg('两次输入的密码不一致')
      return
    }
    setBusy(true)
    setErrMsg('')
    try {
      const res = await apiJSON<{ token: string; refresh_token?: string; user: AuthPrincipal }>(
        '/api/v1/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            username: uname,
            display_name: dname,
            email,
            password: regPassword,
          }),
        },
      )
      setAuthToken(res.token)
      if (res.refresh_token) setRefreshToken(res.refresh_token)
      onLoggedIn(res.user)
    } catch (err: any) {
      if (err instanceof ApiError) {
        setErrMsg(err.message)
      } else {
        setErrMsg(err?.message || '注册失败，请稍后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen w-full bg-[#F5F7F9] text-[#18181B]">
      {/* Subtle ambient background accents */}
      <div
        className="pointer-events-none fixed inset-0 opacity-60"
        style={{
          background:
            'radial-gradient(640px circle at 12% 18%, rgba(13,148,104,0.10), transparent 60%), radial-gradient(520px circle at 88% 82%, rgba(15,23,42,0.06), transparent 65%)',
        }}
      />

      {/* Top-right language switcher */}
      <div className="fixed top-4 right-5 z-20 flex items-center gap-2">
        <LanguageSwitcher variant="compact" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-6xl flex-col items-center justify-center gap-10 px-5 py-10 lg:flex-row lg:justify-between lg:gap-14 lg:px-10">
        {/* Left Enterprise Brand Showcase (Desktop & Tablet) */}
        <div className="hidden max-w-lg flex-1 flex-col justify-center lg:flex">
          <div className="flex items-center gap-3.5">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-2xl text-lg font-bold text-white shadow-sm"
              style={{ backgroundColor: accentHex }}
            >
              {branding.company_short || 'C'}
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-[#18181B]">
                {branding.company_name || '企坞 CorpDock'}
              </div>
              <div className="text-xs text-[#71717A]">
                {branding.subtitle || '企业级智能体与知识库工作台'}
              </div>
            </div>
          </div>

          <h1 className="mt-8 text-3xl font-bold leading-snug tracking-tight text-[#111827]">
            安全可控的企业级
            <br />
            <span style={{ color: accentHex }}>AI 知识库与自主智能体</span>平台
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#52525B]">
            私有化部署、多模态文档解析与向量重排检索，结合隔离沙箱与企业/个人双态 MCP 治理，让团队高效协作且数据零外泄。
          </p>

          <div className="mt-8 space-y-3.5">
            <div className="flex items-start gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 backdrop-blur-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0D9468]">
                <BookOpen className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#18181B]">多引擎知识库与高精度检索</div>
                <div className="mt-0.5 text-[11.5px] leading-relaxed text-[#71717A]">
                  内置 MinerU / 飞桨 OCR 多模态解析与语义重排，图文溯源一目了然。
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 backdrop-blur-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0D9468]">
                <Bot className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#18181B]">自主智能体与双态 MCP 工具生态</div>
                <div className="mt-0.5 text-[11.5px] leading-relaxed text-[#71717A]">
                  支持企业公共 MCP 授权与个人凭证隔离，内置工具按需勾选、高危操作人工审批。
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 backdrop-blur-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0D9468]">
                <ShieldCheck className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#18181B]">严格身份认证与部门权限隔离</div>
                <div className="mt-0.5 text-[11.5px] leading-relaxed text-[#71717A]">
                  加盐 PBKDF2 密码保护、令牌版本即时吊销、防爆破锁定与全链路操作审计。
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Clean Auth Card */}
        <div className="w-full max-w-[430px] shrink-0">
          {/* Mobile Brand Header */}
          <div className="mb-6 flex flex-col items-center text-center lg:hidden">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-2xl text-lg font-bold text-white shadow-sm"
              style={{ backgroundColor: accentHex }}
            >
              {branding.company_short || 'C'}
            </div>
            <h1 className="mt-3 text-lg font-bold text-[#18181B]">
              {branding.company_name || '企坞 CorpDock'}
            </h1>
            <p className="mt-0.5 text-xs text-[#71717A]">
              {branding.subtitle || '企业级智能体与知识库工作台'}
            </p>
          </div>

          <div className="overflow-hidden rounded-3xl border border-black/[0.08] bg-white shadow-[0_20px_50px_-24px_rgba(15,23,42,0.18)]">
            {/* Card Header + Mode Tabs */}
            <div className="border-b border-black/[0.06] px-7 pt-7 pb-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#18181B]">
                    {tab === 'login' ? '欢迎回来' : '创建企业账号'}
                  </h2>
                  <p className="mt-1 text-xs text-[#71717A]">
                    {tab === 'login'
                      ? '请使用您的用户名或企业邮箱登录工作台'
                      : '注册后即刻拥有专属会话空间与知识助手'}
                  </p>
                </div>
              </div>

              {allowRegistration && (
                <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#F4F5F7] p-1">
                  <button
                    type="button"
                    onClick={() => switchTab('login')}
                    className={`rounded-lg py-1.5 text-xs font-medium transition ${
                      tab === 'login'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    账号登录
                  </button>
                  <button
                    type="button"
                    onClick={() => switchTab('register')}
                    className={`rounded-lg py-1.5 text-xs font-medium transition ${
                      tab === 'register'
                        ? 'bg-white text-[#18181B] shadow-2xs'
                        : 'text-[#71717A] hover:text-[#18181B]'
                    }`}
                  >
                    注册账号
                  </button>
                </div>
              )}
            </div>

            <div className="px-7 py-6">
              {branding.welcome_banner && (
                <div className="mb-4 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 py-2.5 text-xs leading-relaxed text-[#0B7A56]">
                  {branding.welcome_banner}
                </div>
              )}

              {tab === 'login' ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="login-identifier" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
                      账号 / 邮箱
                    </label>
                    <div className="flex items-center gap-2.5 rounded-xl border border-black/[0.12] bg-white px-3.5 transition focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
                      <User className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                      <input
                        id="login-identifier"
                        name="username"
                        autoComplete="username"
                        autoFocus
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="请输入用户名或企业邮箱"
                        className="h-11 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-[#3F3F46]">
                      登录密码
                    </label>
                    <div className="flex items-center gap-2.5 rounded-xl border border-black/[0.12] bg-white px-3.5 transition focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
                      <Lock className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                      <input
                        id="login-password"
                        name="password"
                        type={showLoginPw ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="请输入登录密码"
                        className="h-11 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPw((v) => !v)}
                        aria-label={showLoginPw ? '隐藏密码' : '显示密码'}
                        className="rounded-md p-1 text-[#A1A1AA] transition hover:text-[#52525B]"
                      >
                        {showLoginPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {errMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{errMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    style={{ backgroundColor: accentHex }}
                    className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium text-white shadow-xs transition hover:brightness-95 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                    {busy ? '正在验证登录...' : '立即登录'}
                  </button>

                  {!allowRegistration && (
                    <p className="pt-1 text-center text-[11px] text-[#8E95A2]">
                      当前企业仅支持管理员开通账号，如需开通或重置密码请联系管理员
                    </p>
                  )}
                </form>
              ) : (
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-username" className="mb-1 block text-xs font-medium text-[#3F3F46]">
                        用户名 <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex items-center gap-2 rounded-xl border border-black/[0.12] bg-white px-3 focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
                        <User className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                        <input
                          id="reg-username"
                          name="username"
                          autoComplete="username"
                          autoFocus
                          value={regUsername}
                          onChange={(e) => setRegUsername(e.target.value)}
                          placeholder="如 wangxm"
                          className="h-10 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="reg-displayname" className="mb-1 block text-xs font-medium text-[#3F3F46]">
                        显示姓名
                      </label>
                      <input
                        id="reg-displayname"
                        name="name"
                        autoComplete="name"
                        value={regDisplayName}
                        onChange={(e) => setRegDisplayName(e.target.value)}
                        placeholder="如 王小明"
                        className="h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none focus:border-[#0D9468] focus:ring-2 focus:ring-[#0D9468]/15"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="mb-1 block text-xs font-medium text-[#3F3F46]">
                      企业邮箱 <span className="text-rose-500">*</span>
                    </label>
                    <div className="flex items-center gap-2 rounded-xl border border-black/[0.12] bg-white px-3 focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                      <input
                        id="reg-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="name@company.com"
                        className="h-10 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-password" className="mb-1 block text-xs font-medium text-[#3F3F46]">
                      登录密码 <span className="text-rose-500">*</span>
                    </label>
                    <div className="flex items-center gap-2 rounded-xl border border-black/[0.12] bg-white px-3 focus-within:border-[#0D9468] focus-within:ring-2 focus-within:ring-[#0D9468]/15">
                      <Lock className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                      <input
                        id="reg-password"
                        name="new-password"
                        type={showRegPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="8-32 位，需包含字母和数字"
                        className="h-10 flex-1 bg-transparent text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPw((v) => !v)}
                        aria-label={showRegPw ? '隐藏密码' : '显示密码'}
                        className="rounded-md p-1 text-[#A1A1AA] hover:text-[#52525B]"
                      >
                        {showRegPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>

                    {/* Password Strength & Policy Checklist */}
                    {regPassword.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <div className="grid flex-1 grid-cols-3 gap-1">
                            {[1, 2, 3].map((lvl) => (
                              <div
                                key={lvl}
                                className={`h-1 rounded-full transition-colors ${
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
                          <span className={`inline-flex items-center gap-1 ${pwCheck.noSpace ? 'text-[#0D9468]' : 'text-rose-500'}`}>
                            <Check className="h-3 w-3" /> 无空格
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="reg-confirm" className="mb-1 block text-xs font-medium text-[#3F3F46]">
                      确认密码 <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="reg-confirm"
                      name="confirm-password"
                      type={showRegPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={regConfirm}
                      onChange={(e) => setRegConfirm(e.target.value)}
                      placeholder="请再次输入登录密码"
                      className="h-10 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-sm text-[#18181B] placeholder-[#A1A1AA] outline-none focus:border-[#0D9468] focus:ring-2 focus:ring-[#0D9468]/15"
                    />
                  </div>

                  {errMsg && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{errMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    style={{ backgroundColor: accentHex }}
                    className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium text-white shadow-xs transition hover:brightness-95 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                    {busy ? '正在创建账号...' : '注册并进入工作台'}
                  </button>
                </form>
              )}

              <p className="mt-5 text-center text-[11px] text-[#A1A1AA]">
                数据全量内网私有存储 · 加盐 PBKDF2 密码校验 · 令牌版本即时吊销
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
