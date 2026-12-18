export interface PrintableChatEvent {
  type: string
  content?: string
}

export function escapeHTML(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function escapeHTMLWithBreaks(input: string): string {
  return escapeHTML(input).replace(/\n/g, '<br/>')
}

export function buildPrintableChatHTML(
  agentName: string | undefined,
  events: PrintableChatEvent[],
  exportedAt = new Date().toLocaleString(),
): string {
  const safeAgentTitle = escapeHTML(agentName || '企坞助手')
  const safeAgentMeta = escapeHTML(agentName || '通用办公助手')
  const safeExportedAt = escapeHTML(exportedAt)

  const blocksHtml = events
    .filter((ev) => (ev.type === 'user' || ev.type === 'message') && ev.content)
    .map((ev) =>
      ev.type === 'user'
        ? `<div class="turn user"><div class="label">提问</div><div class="body">${escapeHTMLWithBreaks(ev.content || '')}</div></div>`
        : `<div class="turn assistant"><div class="label">${safeAgentTitle}</div><div class="body">${escapeHTMLWithBreaks(ev.content || '')}</div></div>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>企坞对话报告 - ${safeAgentTitle}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #18181B; background: #F8F9FA; margin: 0; padding: 32px 16px; line-height: 1.7; }
  .sheet { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #E5E7EB; border-radius: 16px; padding: 32px 36px; }
  .head { border-bottom: 1px solid #EAECEF; padding-bottom: 16px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: baseline; }
  .brand { font-size: 18px; font-weight: 700; color: #0D9468; }
  .meta { font-size: 12px; color: #71717A; }
  .turn { margin-bottom: 18px; padding: 14px 18px; border-radius: 12px; }
  .turn.user { background: #F4F5F7; }
  .turn.assistant { background: #F6FBF9; border: 1px solid #D1FAE5; }
  .label { font-size: 12px; font-weight: 600; color: #0B7A56; margin-bottom: 6px; }
  .turn.user .label { color: #52525B; }
  .body { font-size: 14px; word-break: break-word; }
  .foot { margin-top: 28px; padding-top: 12px; border-top: 1px solid #EAECEF; font-size: 11px; color: #A1A1AA; text-align: center; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div class="brand">企坞 CorpDock · 对话报告</div>
      <div class="meta">${safeAgentMeta} · 导出于 ${safeExportedAt}</div>
    </div>
    ${blocksHtml || '<p>暂无对话内容</p>'}
    <div class="foot">由企坞 CorpDock 企业级工作台生成 · 支持浏览器直接打印或另存为 PDF</div>
  </div>
</body>
</html>`
}
