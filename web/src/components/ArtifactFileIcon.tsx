// WeKnora-inspired folded-corner colored document icon & human file type helpers

export interface FileTypeVisual {
  accent: string
  fold: string
  badge: string
  label: string
}

export function getFileExtension(filename: string): string {
  const clean = (filename || '').split('?')[0].split('#')[0]
  const dot = clean.lastIndexOf('.')
  if (dot < 0 || dot === clean.length - 1) return ''
  return clean.slice(dot + 1).toLowerCase()
}

export function getFileVisual(filename: string): FileTypeVisual {
  const ext = getFileExtension(filename)
  switch (ext) {
    case 'doc':
    case 'docx':
      return { accent: '#5381C4', fold: '#3D69A8', badge: ext.toUpperCase().slice(0, 4), label: 'Word 文档' }
    case 'xls':
    case 'xlsx':
      return { accent: '#419781', fold: '#2F7A66', badge: ext.toUpperCase().slice(0, 4), label: 'Excel 表格' }
    case 'csv':
      return { accent: '#419781', fold: '#2F7A66', badge: 'CSV', label: '表格数据' }
    case 'ppt':
    case 'pptx':
      return { accent: '#C18A4E', fold: '#A16E35', badge: ext.toUpperCase().slice(0, 4), label: '演示文稿' }
    case 'pdf':
      return { accent: '#C56868', fold: '#A34D4D', badge: 'PDF', label: 'PDF 文档' }
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
    case 'svg':
    case 'bmp':
      return { accent: '#9273BD', fold: '#7556A0', badge: ext === 'jpeg' ? 'JPG' : ext.toUpperCase().slice(0, 4), label: '图片' }
    case 'html':
    case 'htm':
      return { accent: '#5D95AD', fold: '#43788F', badge: 'HTML', label: '网页报告' }
    case 'md':
    case 'markdown':
      return { accent: '#64748B', fold: '#475569', badge: 'MD', label: '文档' }
    case 'txt':
    case 'log':
      return { accent: '#6B7280', fold: '#4B5563', badge: 'TXT', label: '文本文档' }
    case 'py':
    case 'js':
    case 'ts':
    case 'tsx':
    case 'jsx':
    case 'go':
    case 'json':
    case 'sql':
    case 'yaml':
    case 'yml':
    case 'sh':
    case 'css':
    case 'xml':
      return { accent: '#5D95AD', fold: '#43788F', badge: ext.toUpperCase().slice(0, 4), label: '代码文件' }
    case 'zip':
    case 'tar':
    case 'gz':
    case '7z':
    case 'rar':
      return { accent: '#8C7A6B', fold: '#6E5E50', badge: ext.toUpperCase().slice(0, 4), label: '压缩包' }
    default:
      return { accent: '#6B7280', fold: '#4B5563', badge: (ext || 'FILE').toUpperCase().slice(0, 4), label: '文件' }
  }
}

export function getFileCategoryLabel(filename: string): string {
  return getFileVisual(filename).label
}

export function isPreviewableImage(filename: string): boolean {
  return /^(png|jpe?g|gif|webp|svg|bmp)$/i.test(getFileExtension(filename))
}

export function isDocxFile(filename: string): boolean {
  return getFileExtension(filename) === 'docx'
}

export function isPdfFile(filename: string): boolean {
  return getFileExtension(filename) === 'pdf'
}

export function isExcelFile(filename: string): boolean {
  return /^xlsx?$/i.test(getFileExtension(filename))
}

export function isHtmlFile(filename: string): boolean {
  return /^html?$/i.test(getFileExtension(filename))
}

export function isTextCodeFile(filename: string): boolean {
  return /^(md|markdown|txt|csv|json|py|js|ts|tsx|jsx|go|sql|yaml|yml|sh|css|xml|log)$/i.test(
    getFileExtension(filename)
  )
}

interface ArtifactFileIconProps {
  filename: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const SIZE_MAP = {
  sm: { w: 28, h: 32, text: 'text-[7.5px]', badgeY: 22 },
  md: { w: 34, h: 40, text: 'text-[8.5px]', badgeY: 28 },
  lg: { w: 42, h: 48, text: 'text-[9.5px]', badgeY: 33 },
}

export default function ArtifactFileIcon({ filename, size = 'md', className = '' }: ArtifactFileIconProps) {
  const visual = getFileVisual(filename)
  const dim = SIZE_MAP[size]
  return (
    <span
      className={`relative inline-flex shrink-0 select-none items-center justify-center ${className}`}
      style={{ width: dim.w, height: dim.h }}
      aria-hidden="true"
    >
      <svg
        width={dim.w}
        height={dim.h}
        viewBox="0 0 36 42"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.06)]"
      >
        <path
          d="M5 2C3.34315 2 2 3.34315 2 5V37C2 38.6569 3.34315 40 5 40H31C32.6569 40 34 38.6569 34 37V12.5L23.5 2H5Z"
          fill={visual.accent}
        />
        <path
          d="M23.5 2V9.5C23.5 11.1569 24.8431 12.5 26.5 12.5H34L23.5 2Z"
          fill={visual.fold}
          fillOpacity="0.88"
        />
        <rect x="6" y="17" width="14" height="1.8" rx="0.9" fill="#FFFFFF" fillOpacity="0.35" />
        <rect x="6" y="21" width="22" height="1.8" rx="0.9" fill="#FFFFFF" fillOpacity="0.26" />
        <text
          x="18"
          y="34"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize={visual.badge.length >= 4 ? '8.5' : '9.5'}
          fontWeight="700"
          fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
          letterSpacing="0.03em"
        >
          {visual.badge}
        </text>
      </svg>
    </span>
  )
}
