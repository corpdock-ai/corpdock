export interface RolloutKitInput {
  portalUrl: string
  companyKBs: Array<{ name: string; doc_count?: number }>
  topAgents: Array<{ name: string; queries_30d?: number }>
  configuredIMCount: number
  generatedDate?: string
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildCompanyRolloutMarkdown(input: RolloutKitInput): string {
  const date = input.generatedDate || new Date().toISOString().slice(0, 10)
  const kbs = (input.companyKBs || []).slice(0, 6)
  const agents = (input.topAgents || []).slice(0, 5)
  const lines: string[] = [
    `# 企坞 CorpDock · 全员 AI 办公工作台上手一页纸`,
    ``,
    `> 上线日期：${date} · 访问地址：${input.portalUrl}`,
    ``,
    `各位同事好！公司专属私有化 AI 办公工作台 **企坞（CorpDock）** 已正式上线。公司文档与敏感数据均留在内网受控环境，支持网页端${input.configuredIMCount > 0 ? '与办公群（飞书/钉钉/企业微信）' : ''}直接使用：`,
    ``,
    `## 三步快速上手`,
    `1. **打开即问**：访问 ${input.portalUrl}，在对话框直接提问或点击「模板」套用高频办公模板。`,
    `2. **精准查制度 / 用指令**：输入 \`@\` 指定公司知识库（回答自动附带原文出处），输入 \`/\` 快速调用团队标准指令（如 \`/weekly\`、\`/reimburse\`、\`/contract-check\`）。`,
    `3. **拖入表格与文档**：直接把 Excel / CSV / PDF / 截图拖入聊天框，助手可在隔离沙箱中自动分析数据、绘制中文图表并生成可下载文件。`,
  ]
  if (kbs.length > 0) {
    lines.push(``, `## 已就绪企业知识库`)
    for (const kb of kbs) {
      lines.push(`- **${kb.name}**${typeof kb.doc_count === 'number' ? `（${kb.doc_count} 篇文档）` : ''}`)
    }
  }
  if (agents.length > 0) {
    lines.push(``, `## 推荐使用助手`)
    for (const ag of agents) {
      lines.push(`- **${ag.name}**`)
    }
  }
  lines.push(
    ``,
    `## 实用快捷键与安全提示`,
    `- \`⌘K\` / \`Ctrl+K\`：全局搜索历史对话、制度文档与文件；\`⌘/\` 查看全部快捷键；\`Shift+Enter\` 输入换行。`,
    `- 长对话可随时输入 \`/compact\` 整理上下文（支持 \`/uncompact\` 无损恢复），输入 \`/pin 规则\` 固定本会话口径；触发敏感技能或写入操作时系统会暂停弹出「人工确认卡」，核对参数后点击批准才执行。`,
    `- 个人月度额度与三端绑定可在右上角「设置 → 常规与工作台显示」自助查看。`,
    `- 请勿向外部未知公开网站粘贴公司机密资料，公司业务问题请优先在企坞内处理。`,
  )
  return lines.join('\n')
}

export function buildCompanyRolloutHTML(input: RolloutKitInput): string {
  const date = escapeHtml(input.generatedDate || new Date().toISOString().slice(0, 10))
  const url = escapeHtml(input.portalUrl)
  const kbsHtml = (input.companyKBs || [])
    .slice(0, 8)
    .map((k) => `<li><strong>${escapeHtml(k.name)}</strong>${typeof k.doc_count === 'number' ? ` <span class="muted">(${k.doc_count} 篇)</span>` : ''}</li>`)
    .join('')
  const agentsHtml = (input.topAgents || [])
    .slice(0, 6)
    .map((a) => `<span class="pill">${escapeHtml(a.name)}</span>`)
    .join('')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>企坞 CorpDock · 全员 AI 办公上手一页纸</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#18181B;background:#fff;margin:28px auto;max-width:820px;line-height:1.65;padding:0 18px}
  .hero{border-bottom:2px solid #0D9468;padding-bottom:14px;margin-bottom:20px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px}
  .hero h1{margin:0;font-size:22px;color:#18181B}
  .hero .sub{font-size:12px;color:#52525B;margin-top:4px}
  .url{background:#EEF7F3;border:1px solid #C5E6D8;color:#0B7A56;padding:6px 12px;border-radius:8px;font-family:monospace;font-size:12px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:16px 0}
  .card{border:1px solid #E5E7EB;border-radius:12px;padding:14px;background:#FAFAFA}
  .card b{display:block;font-size:13px;color:#0B7A56;margin-bottom:6px}
  .card p{margin:0;font-size:12px;color:#3F3F46}
  h2{font-size:14px;margin:20px 0 8px;color:#18181B}
  ul{margin:6px 0 0 18px;padding:0;font-size:12.5px}
  li{margin:4px 0}
  .muted{color:#71717A;font-size:11.5px}
  .pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
  .pill{background:#EEF7F3;color:#0B7A56;border:1px solid #C5E6D8;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:500}
  .foot{margin-top:24px;padding-top:12px;border-top:1px dashed #D4D4D8;font-size:11.5px;color:#71717A;display:flex;justify-content:space-between}
  @media print{body{margin:10mm}}
</style>
</head>
<body>
  <div class="hero">
    <div>
      <h1>企坞 CorpDock · 全员 AI 办公上手一页纸</h1>
      <div class="sub">公司专属私有化 AI 工作台 · 部门权限隔离 · 原文出处溯源 · 沙箱自动出表出图</div>
    </div>
    <div class="url">${url}</div>
  </div>
  <div class="grid">
    <div class="card"><b>1. 网页 / 办公群直连</b><p>打开企坞工作台或直接在办公群 @助手 提问，支持多轮追问与一键复制带出处结论。</p></div>
    <div class="card"><b>2. @ 查制度 · / 用模板</b><p>输入 @ 选择公司知识库查条款；输入 / 呼出周报、报销、合同审查等团队标准指令。</p></div>
    <div class="card"><b>3. 拖入表格自动出图</b><p>直接拖入 Excel / CSV / PDF / 截图，隔离沙箱自动跑数据统计并生成图表文件下载。</p></div>
  </div>
  ${kbsHtml ? `<h2>已就绪企业知识库</h2><ul>${kbsHtml}</ul>` : ''}
  ${agentsHtml ? `<h2>推荐使用助手</h2><div class="pills">${agentsHtml}</div>` : ''}
  <h2>快捷键与安全提醒</h2>
  <ul>
    <li><strong>⌘K / Ctrl+K</strong>：全局秒搜历史对话、文档与文件；<strong>⌘/</strong>：打开快捷键速查卡；<strong>Shift+Enter</strong>：输入框换行。</li>
    <li>长对话支持 <strong>/compact</strong> 压缩与 <strong>/uncompact</strong> 无损恢复、<strong>/pin</strong> 固定会话口径；涉及敏感技能或写入操作将弹出「人工确认卡」，核对参数后批准才执行。</li>
    <li>个人本月 AI 额度与飞书/钉钉/企微绑定状态，可在右上角「设置 → 常规与工作台显示」自助查看。</li>
    <li>公司内部数据请统一在企坞工作台处理，严禁将机密原件粘贴到未经授权的外部网站。</li>
  </ul>
  <div class="foot"><span>由企坞 CorpDock 经营驾驶舱一键生成</span><span>发布日期：${date}</span></div>
</body>
</html>`
}
