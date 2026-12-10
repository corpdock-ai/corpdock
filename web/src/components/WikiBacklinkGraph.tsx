import { useMemo, useState } from 'react'
import { AlertCircle, BookOpen, GitBranch, Link2, Sparkles } from 'lucide-react'
import { WikiPageItem } from '../lib/api'

interface Props {
  pages: WikiPageItem[]
  activePageId: string
  onSelectPage: (pageId: string) => void
  onCreateMissingTarget: (title: string) => void
}

interface GraphNode {
  id: string
  title: string
  slug: string
  pageType: string
  revision: number
  isBroken: boolean
  isOrphan: boolean
  inDegree: number
  outDegree: number
  x: number
  y: number
}

interface GraphEdge {
  from: string
  to: string
  broken: boolean
}

export default function WikiBacklinkGraph({
  pages,
  activePageId,
  onSelectPage,
  onCreateMissingTarget,
}: Props) {
  const [hoveredId, setHoveredId] = useState<string>('')

  const { nodes, edges, stats } = useMemo(() => {
    const byKey = new Map<string, WikiPageItem>()
    for (const p of pages) {
      byKey.set(p.title.toLowerCase().trim(), p)
      byKey.set(p.slug.toLowerCase().trim(), p)
    }

    const inDeg = new Map<string, number>()
    const outDeg = new Map<string, number>()
    const brokenMap = new Map<string, string>() // brokenId -> rawTitle
    const edgeSet = new Set<string>()
    const edgeList: GraphEdge[] = []

    for (const p of pages) {
      for (const targetRaw of p.outbound_links || []) {
        const key = targetRaw.toLowerCase().trim()
        if (!key) continue
        const targetPage = byKey.get(key)
        if (targetPage) {
          if (targetPage.id === p.id) continue
          const ek = `${p.id}->${targetPage.id}`
          if (!edgeSet.has(ek)) {
            edgeSet.add(ek)
            edgeList.push({ from: p.id, to: targetPage.id, broken: false })
            outDeg.set(p.id, (outDeg.get(p.id) || 0) + 1)
            inDeg.set(targetPage.id, (inDeg.get(targetPage.id) || 0) + 1)
          }
        } else {
          const bid = `broken:${key}`
          if (!brokenMap.has(bid)) brokenMap.set(bid, targetRaw.trim())
          const ek = `${p.id}->${bid}`
          if (!edgeSet.has(ek)) {
            edgeSet.add(ek)
            edgeList.push({ from: p.id, to: bid, broken: true })
            outDeg.set(p.id, (outDeg.get(p.id) || 0) + 1)
            inDeg.set(bid, (inDeg.get(bid) || 0) + 1)
          }
        }
      }
    }

    const W = 760
    const H = 460
    const cx = W / 2
    const cy = H / 2

    // Sort pages so hub/overview lands in center, connected in inner ring, orphans in outer ring
    const ranked = [...pages].sort((a, b) => {
      const aOverview = a.slug === 'overview' || a.page_type === 'overview' ? 100 : 0
      const bOverview = b.slug === 'overview' || b.page_type === 'overview' ? 100 : 0
      const aDeg = (inDeg.get(a.id) || 0) + (outDeg.get(a.id) || 0) + aOverview
      const bDeg = (inDeg.get(b.id) || 0) + (outDeg.get(b.id) || 0) + bOverview
      return bDeg - aDeg
    })

    const nodeList: GraphNode[] = []
    const connected: WikiPageItem[] = []
    const orphans: WikiPageItem[] = []
    for (const p of ranked) {
      const deg = (inDeg.get(p.id) || 0) + (outDeg.get(p.id) || 0)
      if (deg === 0 && p.slug !== 'overview' && ranked.length > 1) {
        orphans.push(p)
      } else {
        connected.push(p)
      }
    }

    // Center hub node
    if (connected.length > 0) {
      const hub = connected[0]
      nodeList.push({
        id: hub.id,
        title: hub.title,
        slug: hub.slug,
        pageType: hub.page_type,
        revision: hub.revision,
        isBroken: false,
        isOrphan: false,
        inDegree: inDeg.get(hub.id) || 0,
        outDegree: outDeg.get(hub.id) || 0,
        x: cx,
        y: cy,
      })
    }

    // Inner ring for remaining connected nodes
    const inner = connected.slice(1)
    inner.forEach((p, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, inner.length) - Math.PI / 2
      const rx = inner.length > 8 ? 225 : 185
      const ry = inner.length > 8 ? 150 : 128
      nodeList.push({
        id: p.id,
        title: p.title,
        slug: p.slug,
        pageType: p.page_type,
        revision: p.revision,
        isBroken: false,
        isOrphan: false,
        inDegree: inDeg.get(p.id) || 0,
        outDegree: outDeg.get(p.id) || 0,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      })
    })

    // Outer ring for orphans + broken targets
    const outerItems: Array<{ kind: 'orphan'; p: WikiPageItem } | { kind: 'broken'; id: string; title: string }> = [
      ...orphans.map((p) => ({ kind: 'orphan' as const, p })),
      ...Array.from(brokenMap.entries()).map(([id, title]) => ({ kind: 'broken' as const, id, title })),
    ]
    outerItems.forEach((item, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, outerItems.length) + Math.PI / 6
      const rx = 315
      const ry = 195
      if (item.kind === 'orphan') {
        const p = item.p
        nodeList.push({
          id: p.id,
          title: p.title,
          slug: p.slug,
          pageType: p.page_type,
          revision: p.revision,
          isBroken: false,
          isOrphan: true,
          inDegree: 0,
          outDegree: 0,
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
        })
      } else {
        nodeList.push({
          id: item.id,
          title: item.title,
          slug: '',
          pageType: 'missing',
          revision: 0,
          isBroken: true,
          isOrphan: false,
          inDegree: inDeg.get(item.id) || 0,
          outDegree: 0,
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
        })
      }
    })

    return {
      nodes: nodeList,
      edges: edgeList,
      stats: {
        totalPages: pages.length,
        totalLinks: edgeList.filter((e) => !e.broken).length,
        orphanCount: orphans.length,
        brokenCount: brokenMap.size,
      },
    }
  }, [pages])

  const nodeMap = useMemo(() => {
    const m = new Map<string, GraphNode>()
    for (const n of nodes) m.set(n.id, n)
    return m
  }, [nodes])

  const focusId = hoveredId || activePageId
  const hoveredNode = hoveredId ? nodeMap.get(hoveredId) : nodeMap.get(activePageId)

  if (pages.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E7EB] py-20 text-xs text-[#86909C]">
        <GitBranch className="mb-2 h-6 w-6 opacity-50" />
        当前空间暂无 Wiki 页面，请先点击右上角「一键生成 / 刷新 Wiki」构建双链知识网络。
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Legend & Metrics Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-3.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-[#4E5969]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0D9468]" />
            核心 / 当前页 ({stats.totalPages})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0F766E]/70" />
            已联通 ({stats.totalLinks} 条双链)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            孤立页 ({stats.orphanCount})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-dashed border-rose-500 bg-rose-100" />
            待补齐断链 ({stats.brokenCount})
          </span>
        </div>
        <span className="text-[10px] text-[#86909C]">点击节点跳转阅读 · 点击红色虚线断链一键新建</span>
      </div>

      {/* Interactive SVG Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-[#EAECEF] bg-gradient-to-b from-[#FCFDFD] to-[#F5F9F7]">
        <svg viewBox="0 0 760 460" className="h-[430px] w-full select-none">
          <defs>
            <marker id="wiki-arrow" viewBox="0 0 10 10" refX="22" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#9CA3AF" />
            </marker>
            <marker id="wiki-arrow-active" viewBox="0 0 10 10" refX="22" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0D9468" />
            </marker>
            <marker id="wiki-arrow-broken" viewBox="0 0 10 10" refX="20" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#E11D48" />
            </marker>
          </defs>

          {/* Edges */}
          {edges.map((e, i) => {
            const src = nodeMap.get(e.from)
            const dst = nodeMap.get(e.to)
            if (!src || !dst) return null
            const connectedFocus = focusId && (e.from === focusId || e.to === focusId)
            return (
              <line
                key={i}
                x1={src.x}
                y1={src.y}
                x2={dst.x}
                y2={dst.y}
                stroke={e.broken ? '#F43F5E' : connectedFocus ? '#0D9468' : '#CBD5E1'}
                strokeWidth={connectedFocus ? 2 : 1.2}
                strokeDasharray={e.broken ? '4 3' : undefined}
                strokeOpacity={focusId && !connectedFocus ? 0.3 : 0.85}
                markerEnd={
                  e.broken
                    ? 'url(#wiki-arrow-broken)'
                    : connectedFocus
                      ? 'url(#wiki-arrow-active)'
                      : 'url(#wiki-arrow)'
                }
              />
            )
          })}

          {/* Nodes */}
          {nodes.map((n) => {
            const isSelected = n.id === activePageId
            const isHovered = n.id === hoveredId
            const deg = n.inDegree + n.outDegree
            const r = n.isBroken ? 11 : Math.min(20, 12 + Math.min(6, deg * 1.4))
            const fill = n.isBroken
              ? '#FFF1F2'
              : isSelected
                ? '#0D9468'
                : n.isOrphan
                  ? '#FEF3C7'
                  : deg >= 3
                    ? '#0B7A56'
                    : '#EEF7F3'
            const stroke = n.isBroken
              ? '#E11D48'
              : isSelected || isHovered
                ? '#0D9468'
                : n.isOrphan
                  ? '#D97706'
                  : '#0D9468'
            const textFill = isSelected || (!n.isBroken && !n.isOrphan && deg >= 3) ? '#FFFFFF' : '#1D2129'
            const shortTitle = n.title.length > 12 ? n.title.slice(0, 11) + '…' : n.title

            return (
              <g
                key={n.id}
                transform={`translate(${n.x}, ${n.y})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(n.id)}
                onMouseLeave={() => setHoveredId('')}
                onClick={() => {
                  if (n.isBroken) {
                    onCreateMissingTarget(n.title)
                  } else {
                    onSelectPage(n.id)
                  }
                }}
              >
                {(isSelected || isHovered) && (
                  <circle
                    r={r + 6}
                    fill={n.isBroken ? '#FFE4E6' : '#C5E6D8'}
                    fillOpacity={0.45}
                  />
                )}
                <circle
                  r={r}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                  strokeDasharray={n.isBroken ? '3 2' : undefined}
                />
                <text
                  textAnchor="middle"
                  dy="0.35em"
                  fontSize={9}
                  fontWeight={600}
                  fill={textFill}
                >
                  {n.isBroken ? '?' : `v${n.revision}`}
                </text>
                <text
                  textAnchor="middle"
                  y={r + 14}
                  fontSize={10.5}
                  fontWeight={isSelected || isHovered ? 700 : 500}
                  fill={n.isBroken ? '#BE123C' : '#1D2129'}
                >
                  {shortTitle}
                </text>
              </g>
            )
          })}
        </svg>

        {/* Bottom-left live inspector badge */}
        {hoveredNode && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2.5 rounded-lg border border-[#EAECEF] bg-white/95 px-3 py-2 text-[11px] shadow-xs backdrop-blur-xs">
            {hoveredNode.isBroken ? (
              <AlertCircle className="h-4 w-4 text-rose-500" />
            ) : hoveredNode.isOrphan ? (
              <Sparkles className="h-4 w-4 text-amber-500" />
            ) : (
              <BookOpen className="h-4 w-4 text-[#0D9468]" />
            )}
            <div>
              <div className="font-semibold text-[#1D2129]">
                {hoveredNode.title}
                {hoveredNode.isBroken && <span className="ml-1.5 text-[10px] font-normal text-rose-600">（断裂双链 · 点击一键补建）</span>}
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[#86909C]">
                <span className="inline-flex items-center gap-0.5">
                  <Link2 className="h-2.5 w-2.5" />
                  入链 {hoveredNode.inDegree} · 出链 {hoveredNode.outDegree}
                </span>
                {!hoveredNode.isBroken && <span>· 版本 v{hoveredNode.revision}</span>}
                {hoveredNode.isOrphan && <span className="text-amber-700">· 孤立节点，建议在总览页补充双链</span>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
