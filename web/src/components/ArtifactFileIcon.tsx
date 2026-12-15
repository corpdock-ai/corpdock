// Crisp enterprise file icon container & human file type helpers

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
      return { accent: '#3B6EC2', fold: '#2B569E', badge: ext.toUpperCase().slice(0, 4), label: 'Word 文档' }
    case 'xls':
    case 'xlsx':
      return { accent: '#0D9468', fold: '#0A7250', badge: ext.toUpperCase().slice(0, 4), label: 'Excel 表格' }
    case 'csv':
      return { accent: '#0D9468', fold: '#0A7250', badge: 'CSV', label: '表格数据' }
    case 'ppt':
    case 'pptx':
      return { accent: '#C17A36', fold: '#9A5E25', badge: ext.toUpperCase().slice(0, 4), label: '演示文稿' }
    case 'pdf':
      return { accent: '#C84B4B', fold: '#A13737', badge: 'PDF', label: 'PDF 文档' }
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
    case 'svg':
    case 'bmp':
      return {
        accent: '#7C5BB5',
        fold: '#5E4194',
        badge: ext === 'jpeg' ? 'JPG' : ext.toUpperCase().slice(0, 4),
        label: '图片',
      }
    case 'html':
    case 'htm':
      return { accent: '#2D829E', fold: '#1F647B', badge: 'HTML', label: '网页报告' }
    case 'md':
    case 'markdown':
      return { accent: '#4E5969', fold: '#36404E', badge: 'MD', label: '文档' }
    case 'txt':
    case 'log':
      return { accent: '#646A73', fold: '#494E56', badge: 'TXT', label: '文本文档' }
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
      return { accent: '#2D829E', fold: '#1F647B', badge: ext.toUpperCase().slice(0, 4), label: '代码文件' }
    case 'zip':
    case 'tar':
    case 'gz':
    case '7z':
    case 'rar':
      return { accent: '#7A6855', fold: '#5D4E3E', badge: ext.toUpperCase().slice(0, 4), label: '压缩包' }
    default:
      return { accent: '#646A73', fold: '#494E56', badge: (ext || 'FILE').toUpperCase().slice(0, 4), label: '文件' }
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
    getFileExtension(filename),
  )
}

interface ArtifactFileIconProps {
  filename: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const SIZE_MAP = {
  sm: { w: 28, h: 32, radius: 'rounded-md', font: 'text-[8px]', barH: 'h-[2.5px]' },
  md: { w: 34, h: 38, radius: 'rounded-md', font: 'text-[9px]', barH: 'h-[3px]' },
  lg: { w: 42, h: 46, radius: 'rounded-lg', font: 'text-[10px]', barH: 'h-[3px]' },
}

export default function ArtifactFileIcon({ filename, size = 'md', className = '' }: ArtifactFileIconProps) {
  const visual = getFileVisual(filename)
  const dim = SIZE_MAP[size]
  return (
    <span
      className={`relative inline-flex shrink-0 select-none flex-col justify-between overflow-hidden border bg-white ${dim.radius} ${className}`}
      style={{
        width: dim.w,
        height: dim.h,
        borderColor: `${visual.accent}38`,
        backgroundColor: `${visual.accent}0A`,
      }}
      aria-hidden="true"
    >
      <span className={`block w-full ${dim.barH}`} style={{ backgroundColor: visual.accent }} />
      <span className="flex flex-1 flex-col items-center justify-center px-0.5">
        <span
          className={`font-mono font-bold leading-none tracking-tight ${dim.font}`}
          style={{ color: visual.fold }}
        >
          {visual.badge}
        </span>
      </span>
    </span>
  )
}
