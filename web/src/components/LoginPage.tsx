import { useEffect, useState } from 'react'
import { Alert, Button, Card, Input, Segmented } from 'antd'
import {
  BookOutlined,
  CheckOutlined,
  KeyOutlined,
  LockOutlined,
  MailOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  UserAddOutlined,
  UserOutlined,
} from '@ant-design/icons'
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

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')

  const [regUsername, setRegUsername] = useState('')
  const [regDisplayName, setRegDisplayName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regConfirm, setRegConfirm] = useState('')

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
    <div className="relative flex min-h-screen w-full bg-[#F5F6F8] text-[#1F2329]">
      <div className="fixed top-4 right-5 z-20 flex items-center gap-2">
        <LanguageSwitcher variant="compact" />
      </div>

      <div className="mx-auto flex min-h-screen w-full max-w-[1040px] flex-col items-center justify-center gap-12 px-6 py-10 lg:flex-row lg:justify-between">
        {/* Left Enterprise Overview (MaxKB × WeKnora understated style) */}
        <div className="hidden max-w-[460px] flex-1 flex-col justify-center lg:flex">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-lg text-base font-bold text-white"
              style={{ backgroundColor: accentHex }}
            >
              {branding.company_short || 'C'}
            </div>
            <div>
              <div className="text-[18px] font-semibold tracking-tight text-[#1F2329]">
                {branding.company_name || '企坞 CorpDock'}
              </div>
              <div className="text-xs text-[#646A73]">
                {branding.subtitle || '企业级智能体与知识库工作台'}
              </div>
            </div>
          </div>

          <h1 className="mt-8 mb-0 text-[26px] font-semibold leading-snug tracking-tight text-[#1F2329]">
            安全可控的企业级
            <br />
            <span style={{ color: accentHex }}>AI 知识库与自主智能体</span>平台
          </h1>
          <p className="mt-3 mb-0 text-[13px] leading-relaxed text-[#646A73]">
            私有化部署、多模态文档解析与向量重排检索，结合断网隔离沙箱与企业/个人双态 MCP 治理，让团队高效协作且数据零外泄。
          </p>

          <div className="mt-7 divide-y divide-[#EAECEF] rounded-lg border border-[#EAECEF] bg-white">
            {[
              {
                icon: <BookOutlined className="text-[#0D9468]" />,
                title: '多引擎知识库与高精度检索',
                desc: '支持多模态文档解析与混合重排，问答自带原文高亮溯源。',
              },
              {
                icon: <RobotOutlined className="text-[#0D9468]" />,
                title: '自主智能体与通用人工确认',
                desc: '支持企业公共 MCP 授权与断网沙箱执行，高危操作审批可控。',
              },
              {
                icon: <SafetyCertificateOutlined className="text-[#0D9468]" />,
                title: '严格身份认证与部门权限隔离',
                desc: '加盐 PBKDF2 密码保护、离职秒停与全链路操作审计留痕。',
              },
            ].map((item) => (
              <div key={item.title} className="flex items-start gap-3 px-4 py-3.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-sm">
                  {item.icon}
                </div>
                <div>
                  <div className="text-[13px] font-semibold text-[#1F2329]">{item.title}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-[#646A73]">{item.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Clean Enterprise Auth Card */}
        <div className="w-full max-w-[408px] shrink-0">
          <div className="mb-6 flex flex-col items-center text-center lg:hidden">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-lg text-base font-bold text-white"
              style={{ backgroundColor: accentHex }}
            >
              {branding.company_short || 'C'}
            </div>
            <h1 className="mt-3 mb-0 text-base font-semibold text-[#1F2329]">
              {branding.company_name || '企坞 CorpDock'}
            </h1>
            <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
              {branding.subtitle || '企业级智能体与知识库工作台'}
            </p>
          </div>

          <Card
            variant="outlined"
            className="border-[#E5E7EB] shadow-[0_6px_24px_-8px_rgba(15,23,42,0.08)]"
            styles={{ body: { padding: 28 } }}
          >
            <div className="mb-5">
              <h2 className="m-0 text-[18px] font-semibold text-[#1F2329]">
                {tab === 'login' ? '登录工作台' : '创建企业账号'}
              </h2>
              <p className="mt-1 mb-0 text-xs text-[#646A73]">
                {tab === 'login'
                  ? '请使用您的用户名或企业邮箱登录'
                  : '注册后即刻拥有专属会话空间与知识助手'}
              </p>

              {allowRegistration && (
                <div className="mt-4">
                  <Segmented
                    block
                    value={tab}
                    onChange={(v) => switchTab(v as AuthTab)}
                    options={[
                      { label: '账号登录', value: 'login' },
                      { label: '注册账号', value: 'register' },
                    ]}
                  />
                </div>
              )}
            </div>

            {branding.welcome_banner && (
              <Alert
                type="success"
                showIcon={false}
                title={branding.welcome_banner}
                className="mb-4 text-xs"
              />
            )}

            {tab === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="login-identifier" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
                    账号 / 邮箱
                  </label>
                  <Input
                    id="login-identifier"
                    name="username"
                    size="large"
                    autoComplete="username"
                    autoFocus
                    prefix={<UserOutlined className="text-[#8F959E]" />}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="请输入用户名或企业邮箱"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
                    登录密码
                  </label>
                  <Input.Password
                    id="login-password"
                    name="password"
                    size="large"
                    autoComplete="current-password"
                    prefix={<LockOutlined className="text-[#8F959E]" />}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入登录密码"
                  />
                </div>

                {errMsg && <Alert type="error" showIcon title={errMsg} className="text-xs" />}

                <Button
                  type="primary"
                  htmlType="submit"
                  size="large"
                  block
                  loading={busy}
                  icon={!busy ? <KeyOutlined /> : undefined}
                >
                  {busy ? '正在验证登录...' : '立即登录'}
                </Button>

                {!allowRegistration && (
                  <p className="m-0 pt-1 text-center text-[11px] text-[#8F959E]">
                    当前企业仅支持管理员开通账号，如需开通或重置密码请联系管理员
                  </p>
                )}
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="reg-username" className="mb-1 block text-xs font-medium text-[#1F2329]">
                      用户名 <span className="text-[#DC2626]">*</span>
                    </label>
                    <Input
                      id="reg-username"
                      name="username"
                      autoComplete="username"
                      autoFocus
                      prefix={<UserOutlined className="text-[#8F959E]" />}
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      placeholder="如 wangxm"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-displayname" className="mb-1 block text-xs font-medium text-[#1F2329]">
                      显示姓名
                    </label>
                    <Input
                      id="reg-displayname"
                      name="name"
                      autoComplete="name"
                      value={regDisplayName}
                      onChange={(e) => setRegDisplayName(e.target.value)}
                      placeholder="如 王小明"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-email" className="mb-1 block text-xs font-medium text-[#1F2329]">
                    企业邮箱 <span className="text-[#DC2626]">*</span>
                  </label>
                  <Input
                    id="reg-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    prefix={<MailOutlined className="text-[#8F959E]" />}
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="name@company.com"
                  />
                </div>

                <div>
                  <label htmlFor="reg-password" className="mb-1 block text-xs font-medium text-[#1F2329]">
                    登录密码 <span className="text-[#DC2626]">*</span>
                  </label>
                  <Input.Password
                    id="reg-password"
                    name="new-password"
                    autoComplete="new-password"
                    prefix={<LockOutlined className="text-[#8F959E]" />}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="8-32 位，需包含字母和数字"
                  />

                  {regPassword.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <div className="grid flex-1 grid-cols-3 gap-1">
                          {[1, 2, 3].map((lvl) => (
                            <div
                              key={lvl}
                              className={`h-1 rounded-sm transition-colors ${
                                pwCheck.score >= lvl
                                  ? pwCheck.score === 1
                                    ? 'bg-[#DC2626]'
                                    : pwCheck.score === 2
                                      ? 'bg-[#D97706]'
                                      : 'bg-[#0D9468]'
                                  : 'bg-[#E5E7EB]'
                              }`}
                            />
                          ))}
                        </div>
                        <span className="text-[11px] font-medium text-[#646A73]">{pwCheck.label}</span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                        <span className={pwCheck.lengthOk ? 'text-[#0D9468]' : 'text-[#8F959E]'}>
                          <CheckOutlined className="mr-0.5" /> 8-32 位
                        </span>
                        <span className={pwCheck.hasLetter ? 'text-[#0D9468]' : 'text-[#8F959E]'}>
                          <CheckOutlined className="mr-0.5" /> 含字母
                        </span>
                        <span className={pwCheck.hasNumber ? 'text-[#0D9468]' : 'text-[#8F959E]'}>
                          <CheckOutlined className="mr-0.5" /> 含数字
                        </span>
                        <span className={pwCheck.noSpace ? 'text-[#0D9468]' : 'text-[#DC2626]'}>
                          <CheckOutlined className="mr-0.5" /> 无空格
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="reg-confirm" className="mb-1 block text-xs font-medium text-[#1F2329]">
                    确认密码 <span className="text-[#DC2626]">*</span>
                  </label>
                  <Input.Password
                    id="reg-confirm"
                    name="confirm-password"
                    autoComplete="new-password"
                    value={regConfirm}
                    onChange={(e) => setRegConfirm(e.target.value)}
                    placeholder="请再次输入登录密码"
                  />
                </div>

                {errMsg && <Alert type="error" showIcon title={errMsg} className="text-xs" />}

                <Button
                  type="primary"
                  htmlType="submit"
                  size="large"
                  block
                  loading={busy}
                  icon={!busy ? <UserAddOutlined /> : undefined}
                >
                  {busy ? '正在创建账号...' : '注册并进入工作台'}
                </Button>
              </form>
            )}

            <p className="mt-5 mb-0 text-center text-[11px] text-[#8F959E]">
              数据全量内网私有存储 · 加盐 PBKDF2 密码校验 · 令牌版本即时吊销
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}
