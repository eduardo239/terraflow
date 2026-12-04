import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LANES, PROVIDER_LIST, PROVIDERS, resourceDef } from '../catalog'
import type { Issue } from '../catalog/types'
import { lineage, type GEdge, type Graph } from '../core/graph'
import { edgePath, HEADER, layout, NODE_H, NODE_W } from '../core/layout'
import type { Project } from '../core/project'
import { healthOf } from '../core/validate'
import { l, t, useLocale } from '../i18n'
import { IconFit, IconMinus, IconPlus, IconSearch, IconX } from './Icons'
import { HealthDot, ResourceIcon } from './ResourceIcon'

interface Props {
  project: Project
  graph: Graph
  issues: Issue[]
  selected: string | null
  onSelect: (id: string | null) => void
  onAdd: (type: string) => void
  focus: { id: string; n: number } | null
}

interface View { x: number; y: number; k: number }
const PAD = 60

export function DiagramView({ project, graph, issues, selected, onSelect, onAdd, focus }: Props) {
  useLocale()
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 })
  const [size, setSize] = useState({ w: 800, h: 600 })
  const wrap = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  /** True once the user pans/zooms; until then the map re-fits when its area or content changes. */
  const touched = useRef(false)
  const fitRef = useRef<() => void>(() => {})

  // Only lanes that have something, so an empty "Firewall" band doesn't take space.
  const lanes = useMemo(() => {
    const used = new Set(graph.nodes.map((n) => n.lane))
    const list = LANES.filter((s) => used.has(s.id))
    return list.length ? list : PROVIDERS.google.lanes.slice(0, 1)
  }, [graph])
  const lay = useMemo(() => layout(graph.nodes, graph.edges, lanes), [graph, lanes])
  const byId = useMemo(() => new Map(project.resources.map((r) => [r.id, r])), [project])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight })
      if (!touched.current) fitRef.current()
    })
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const el = wrap.current
    if (!el || !el.clientWidth) return
    touched.current = false
    const w = el.clientWidth, h = el.clientHeight
    const k = Math.max(0.25, Math.min(1, (w - PAD * 2) / Math.max(1, lay.width), (h - PAD * 2) / Math.max(1, lay.height)))
    setView({ k, x: (w - lay.width * k) / 2, y: Math.max(PAD / 2, (h - lay.height * k) / 2) })
  }, [lay])
  fitRef.current = fit
  useEffect(() => { if (!touched.current) fit() }, [fit])

  const centerOn = useCallback((id: string) => {
    const p = lay.pos.get(id)
    const el = wrap.current
    if (!p || !el) return
    // Keep the whole graph framed while it still fits; otherwise pan to the node.
    const k = view.k
    const sx = p.x * k + view.x, sy = p.y * k + view.y
    if (sx > 0 && sy > 0 && sx + NODE_W * k < el.clientWidth && sy + NODE_H * k < el.clientHeight) return
    touched.current = true
    setView((v) => ({ k: v.k, x: el.clientWidth / 2 - (p.x + NODE_W / 2) * v.k, y: el.clientHeight / 2 - (p.y + NODE_H / 2) * v.k }))
  }, [lay, view])
  useEffect(() => { if (focus) requestAnimationFrame(() => centerOn(focus.id)) }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      touched.current = true
      const r = el.getBoundingClientRect()
      const mx = e.clientX - r.left, my = e.clientY - r.top
      if (!e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaY) < 40 && (Math.abs(e.deltaX) > 0 || !Number.isInteger(e.deltaY))) {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
        return
      }
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))
      setView((v) => {
        const k = Math.min(2.4, Math.max(0.15, v.k * f))
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const zoom = (f: number) => {
    touched.current = true
    setView((v) => {
      const k = Math.min(2.4, Math.max(0.15, v.k * f))
      const mx = size.w / 2, my = size.h / 2
      return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
    })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? '')
      if (e.key === '/' && !typing) { e.preventDefault(); search.current?.focus() }
      if (e.key === 'Escape' && !typing) onSelect(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSelect])

  const q = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!q) return null
    return new Set(graph.nodes.filter((n) => {
      const r = byId.get(n.id)
      return `${n.name} ${n.type} ${String(r?.values.name ?? '')}`.toLowerCase().includes(q)
    }).map((n) => n.id))
  }, [graph, byId, q])
  const focusId = hover ?? selected
  const lit = useMemo(() => (focusId && lay.pos.has(focusId) ? lineage(graph, focusId) : null), [graph, focusId, lay])
  const isDim = (id: string) => (lit ? !lit.has(id) : matches ? !matches.has(id) : false)
  const hotEdge = (e: GEdge) => !!lit && lit.has(e.from) && lit.has(e.to) && (e.rel === 'ref' || e.from === focusId || e.to === focusId)

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.gnode, .map-controls, .minimap, .map-legend, .empty-card')) return
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (Math.abs(dx) + Math.abs(dy) > 3) { d.moved = true; touched.current = true }
    setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }))
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) onSelect(null)
  }

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const first = matches && graph.nodes.find((n) => matches.has(n.id))
    if (first) { onSelect(first.id); centerOn(first.id) }
  }

  const mm = useMemo(() => {
    const s = Math.min(180 / Math.max(1, lay.width), 110 / Math.max(1, lay.height))
    return { s, w: lay.width * s, h: lay.height * s }
  }, [lay])
  const mmJump = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const lx = (e.clientX - r.left) / mm.s, ly = (e.clientY - r.top) / mm.s
    touched.current = true
    setView((v) => ({ ...v, x: size.w / 2 - lx * v.k, y: size.h / 2 - ly * v.k }))
  }

  const addMenu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: PointerEvent | KeyboardEvent) => {
      const m = addMenu.current
      if (!m?.open) return
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !m.contains(e.target as Node)) m.open = false
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [])
  const laneLabel = (id: string) => l(LANES.find((x) => x.id === id)!.label)

  return (
    <div className="map">
      <div className="toolbar">
        <details className="add-menu" ref={addMenu}>
          <summary className="btn primary sm"><IconPlus size={14} />{t('map.add')}</summary>
          <div className="add-panel" role="menu">
            {PROVIDER_LIST.map((p) => (
              <div className="add-provider" key={p.id}>
                <h4><span className="provider-logo sm" aria-hidden>{p.mark}</span>{p.name} <span className="mono muted">{p.version}</span></h4>
                {p.groups.map((g) => {
                  const items = p.resources.filter((r) => r.group === g.id)
                  if (!items.length) return null
                  return (
                    <div className="add-section" key={g.id}>
                      <h5>{l(g.label)}</h5>
                      {items.map((r) => (
                        <button key={r.type} role="menuitem" className="add-item" onClick={() => { onAdd(r.type); if (addMenu.current) addMenu.current.open = false }} title={r.type}>
                          <ResourceIcon def={r} size={22} /><span>{l(r.label)}</span>
                        </button>
                      ))}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </details>
        <form className="search" onSubmit={submitSearch}>
          <IconSearch size={15} />
          <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('map.search')} aria-label={t('map.search')} />
          {query && <button type="button" className="btn ghost icon sm" onClick={() => setQuery('')} aria-label={t('close')}><IconX size={13} /></button>}
          {matches && <span className="rowcount">{matches.size}</span>}
        </form>
        <span className="spacer" />
        <span className="rowcount">{t('map.count', { n: graph.nodes.length, e: graph.edges.length })}</span>
      </div>

      <div ref={wrap} className="map-wrap" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        {!graph.nodes.length && (
          <div className="empty">
            <div className="empty-card map-empty">
              <p>{t('map.empty')}</p>
              <div className="empty-actions">
                {PROVIDER_LIST.map((p) => (
                  <button key={p.id} className={`btn${p.id === 'google' ? ' primary' : ''}`} onClick={() => onAdd(p.resources.find((r) => r.lane === p.lanes[0].id)!.type)}>
                    <IconPlus size={15} />{l(p.resources.find((r) => r.lane === p.lanes[0].id)!.label)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        <div className="map-stage" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="map-svg" width={lay.width + 40} height={lay.height + 40} style={{ overflow: 'visible' }}>
            {graph.nodes.length > 0 && lay.lanes.map((b) => (
              <rect key={b.lane} className="lane-bg" x={b.x - 14} y={b.y - HEADER + 4} width={NODE_W + 28} height={b.h + HEADER + 10} rx={16} />
            ))}
            {graph.edges.map((e) => {
              const a = lay.pos.get(e.from), b = lay.pos.get(e.to)
              if (!a || !b) return null
              const hot = hotEdge(e)
              return <path key={e.id} className={`edge rel-${e.rel}${hot ? ' hot' : lit ? ' dim' : ''}`} d={edgePath(a, b)} />
            })}
            {lit && graph.edges.filter(hotEdge).map((e) => {
              const a = lay.pos.get(e.from)!, b = lay.pos.get(e.to)!
              const fwd = a.x <= b.x
              const x = ((fwd ? a.x + NODE_W : a.x) + (fwd ? b.x : b.x + NODE_W)) / 2
              const y = (a.y + b.y) / 2 + NODE_H / 2
              return <text key={`l-${e.id}`} className={`edge-label rel-${e.rel}`} x={x} y={y - 6} textAnchor="middle">{e.label}</text>
            })}
          </svg>
          {graph.nodes.length > 0 && lay.lanes.map((b) => (
            <div key={`h-${b.lane}`} className="lane-head" style={{ left: b.x, top: b.y - HEADER + 8, width: NODE_W }}>
              <span>{laneLabel(b.lane)}</span><span className="count">{b.count}</span>
            </div>
          ))}
          {graph.nodes.map((n) => {
            const p = lay.pos.get(n.id)
            const r = byId.get(n.id)
            const def = resourceDef(n.type)
            if (!p || !r || !def) return null
            const health = healthOf(issues, n.id)
            return (
              <button
                key={n.id}
                className={`gnode h-${health}${selected === n.id ? ' sel' : ''}${isDim(n.id) ? ' dim' : ''}${matches?.has(n.id) ? ' match' : ''}`}
                style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                onClick={() => onSelect(selected === n.id ? null : n.id)}
                title={`${n.type}.${n.name}\n${String(r.values.name ?? '')}`}
              >
                <ResourceIcon def={def} />
                <span className="gn-text">
                  <span className="gn-name">{n.name}</span>
                  <span className="gn-sub">{def.short} · {def.summary(r.values)}</span>
                </span>
                <HealthDot health={health} />
              </button>
            )
          })}
        </div>

        <div className="map-controls">
          <button className="btn icon" onClick={() => zoom(1.25)} aria-label={t('map.zoomIn')} title={t('map.zoomIn')}><IconPlus /></button>
          <button className="btn icon" onClick={() => zoom(0.8)} aria-label={t('map.zoomOut')} title={t('map.zoomOut')}><IconMinus /></button>
          <button className="btn icon" onClick={fit} aria-label={t('map.fit')} title={t('map.fit')}><IconFit /></button>
        </div>

        {graph.nodes.length > 2 && (
          <div className="minimap">
            <svg width={mm.w} height={mm.h} onPointerDown={mmJump} onPointerMove={(e) => { if (e.buttons) mmJump(e) }}>
              {graph.nodes.map((n) => {
                const p = lay.pos.get(n.id)
                return p ? <rect key={n.id} className={`mm-node h-${healthOf(issues, n.id)}${isDim(n.id) ? ' dim' : ''}`} x={p.x * mm.s} y={p.y * mm.s} width={Math.max(2, NODE_W * mm.s)} height={Math.max(1.5, NODE_H * mm.s)} rx={1} /> : null
              })}
              <rect className="mm-view" x={(-view.x / view.k) * mm.s} y={(-view.y / view.k) * mm.s} width={(size.w / view.k) * mm.s} height={(size.h / view.k) * mm.s} rx={2} />
            </svg>
          </div>
        )}

        {graph.nodes.length > 0 && (
          <div className="map-legend">
            {(['ok', 'warn', 'bad'] as const).map((h) => <span key={h}><HealthDot health={h} />{t(`health.${h}`)}</span>)}
            <span><i className="legend-line ref" />{t('map.refEdge')}</span>
            <span><i className="legend-line applies" />{t('map.appliesEdge')}</span>
            <span className="muted legend-hint">{t('map.hint')}</span>
          </div>
        )}
      </div>
    </div>
  )
}
