export interface AIPolicyGeneratorInput {
  companyName?: string
  effectiveDate?: string
  dlpEnabled: boolean
  customDlpTermCount: number
  blockHighRiskSkill: boolean
  defaultPermissionMode: string
  memoryEnabled: boolean
  memoryWriteMode: string
  complianceScore?: number
  complianceGrade?: string
}

function permissionModeLabel(mode: string): string {
  switch (mode) {
    case 'plan_only':
      return '只读规划模式（严禁执行写入或外部修改操作）'
    case 'full_access':
      return '高效授权模式（仅超管可启用，常规工具自动执行，高危写操作留痕审计）'
    default:
      return '默认安全审批模式（只读检索自动放行，涉及数据写入或外部系统变更必须经人工审批卡片批准）'
  }
}

export function generateEnterpriseAIPolicyMarkdown(input: AIPolicyGeneratorInput): string {
  const company = (input.companyName || '').trim() || '本公司'
  const dateStr = input.effectiveDate || new Date().toISOString().slice(0, 10)
  const dlpStatus = input.dlpEnabled
    ? `已强制开启外发前自动脱敏（已覆盖手机号、身份证号、私钥/API 密钥及 ${input.customDlpTermCount} 条企业自定义机密词）`
    : `当前为提醒模式（建议在「安全与权限策略」开启外发脱敏，已配置 ${input.customDlpTermCount} 条企业机密词）`
  const skillGuard = input.blockHighRiskSkill
    ? '已开启高风险技能强制阻断：所有导入技能须通过 10 项静态安全扫描，高危脚本自动拦截并写入审计日志。'
    : '已启用技能安全扫描提醒：导入第三方技能前须经管理员人工复核。'
  const memRule = input.memoryEnabled
    ? input.memoryWriteMode === 'explicit_only'
      ? '已开启个人长期记忆（仅在员工明确指示时保存工作偏好，随时可在设置中检索或清空）。'
      : '已开启个人长期记忆（自动沉淀常用汇报风格与偏好，严禁在记忆中留存系统密码或客户机密）。'
    : '当前已关闭跨会话长期记忆，所有对话上下文仅在当前会话内保留。'
  const scoreLine =
    typeof input.complianceScore === 'number'
      ? `${input.complianceScore}/100（${input.complianceGrade || '-'} 级）`
      : '以平台实时 7 维合规体检为准'

  return [
    `# ${company} 企业 AI 办公平台安全与合规使用管理制度（试行）`,
    '',
    `> **生效日期**：${dateStr} ｜ **适用平台**：CorpDock（企坞）企业工作台及飞书 / 钉钉 / 企业微信办公群 ｜ **当前安全基线评级**：${scoreLine}`,
    '',
    '## 第一章 总则与适用范围',
    '',
    `1. 为规范 ${company} 全体员工安全、高效使用企业级 AI 办公助手，防止商业秘密、财务底价与客户个人信息泄露，特制定本制度。`,
    '2. 本制度适用于全体在职员工、部门主管、外包协作人员以及通过 Web 工作台、飞书、钉钉、企业微信或 OpenAI 兼容 API 网关调用平台的所有场景。',
    '3. 严禁将公司未脱敏的涉密文件、核心源代码、客户完整名单或系统明文密码粘贴至未经公司批准的外部个人 AI 工具中。',
    '',
    '## 第二章 账号权限、部门隔离与离职回收',
    '',
    '1. **三级角色与最小权限原则**：平台严格区分「企业超级管理员 / 部门主管 / 普通员工」三级角色；知识库、对话记录与沙箱产物默认按所属部门实施数据库级硬隔离，禁止跨部门越权查阅。',
    '2. **账号保管责任**：员工须妥善保管个人登录密码及企业签发的 `cd_sk_...` API 密钥，严禁转借他人或提交至公开代码仓库。',
    '3. **离职秒停与资产交接**：员工办理离职或调岗时，管理员须在平台执行「离职停权与交接」，系统将即时阻断三端访问权限、通过 `token_version` 瞬时吊销全端已签发 JWT 令牌，并将工作会话与知识产物平稳移交接任同事。',
    '',
    '## 第三章 数据保密与敏感信息防护（DLP）',
    '',
    `1. **敏感信息脱敏策略**：${dlpStatus}。`,
    '2. **数据处理隔离边界**：所有 Excel/CSV 统计分析与图表绘制均在公司内网 `--network=none` 断网隔离沙箱中完成，沙箱容器内零外部凭据，闲置自动回收销毁。',
    '3. **长期记忆使用规范**：' + memRule,
    '',
    '## 第四章 技能、外部连接器与高危审批',
    '',
    `1. **默认执行审批模式**：${permissionModeLabel(input.defaultPermissionMode)}。`,
    `2. **技能包安全准入**：${skillGuard}`,
    '3. **外部系统连接器（MCP）**：所有 ERP / CRM / 数据库只读数据源凭据均由控制面 AES-256-GCM 加密保险库托管，严禁在提示词中明文粘贴数据库密码或 Token。',
    '',
    '## 第五章 预算额度、外链分享与合规审计',
    '',
    '1. **月度预算与自动降级**：公司按部门及个人分配月度 AI 使用额度；达到预警阈值后平台自动平滑切换至经济型模型保障日常工作不断档，确因重点项目需加额的可在员工门户自助发起审批申请。',
    '2. **只读外链分享规范**：对外生成的只读分享快照默认自动剥离思考过程、工具原始参数与敏感信息；涉及内部机密的对话禁止生成公开外链，管理员保有随时一键熔断全公司外链的权限。',
    '3. **全链路审计留痕**：所有模型调用、工具执行、权限变更、审批决策与文件导出均记入不可篡改审计日志，定期归档用于内部复核与客户安全审厂。',
    '',
    '---',
    '',
    `*本制度由 CorpDock（企坞）安全中心根据当前实时安全策略自动生成（${dateStr}），发布前可按公司法务要求微调。*`,
  ].join('\n')
}
