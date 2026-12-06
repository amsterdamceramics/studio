import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { glowRings, pathData, type BezierLoop, type FlatShape, type Frame } from '../engine'
import { outer, type TextBox } from './box'

export interface View {
  outline: boolean
  points: boolean
  ghost: boolean
  actualSize: boolean
}

type Box = TextBox

export interface TextEdit {
  id: number
  text: string
  fontSize: number
  /** Line pitch and letter spacing, in em. */
  lineHeight: number
  tracking: number
  align: 'left' | 'center' | 'right'
  /** A fixed box: the overlay wraps at its width, as the board does. */
  wrap: boolean
  /** The font's ascent plus descent, in em: where the letters sit inside a CSS line. */
  extent: number
}
/** `extra-<id>` is one of the extra flat shapes under the main one. */
export type Picked = 'shape' | 'image' | 'ground' | 'overlay' | `extra-${number}` | null

interface Props {
  /** A finished layout laid over everything, stretched to the board. */
  overlay?: string | null
  /** Each text layer's outlines and colour. */
  paints: { id: number; loops: BezierLoop[]; fill: string; behind?: boolean; through?: string; opacity?: number; under?: boolean; glow?: number }[]
  /** False when the type is only the photo's crop and has no colour of its own. */
  textShown: boolean
  /** Every layer's outlines together, for the outline and points views. */
  loops: BezierLoop[]
  source: BezierLoop[]
  frame: Frame
  background: string
  /** The board without its type (ground plus photo), when a photo is loaded. */
  backdrop?: HTMLCanvasElement | null
  /** Even-odd path data, in board pixels, for where the type may show. */
  typeClip?: string | null
  /** The opposite of `typeClip`: inside the shape, where text behind a see-through shape shows mixed. */
  typeShow?: string | null
  /** A glowing shape, drawn over the texts marked `under` and under the rest. */
  glow?: FlatShape | null
  view: View
  /** Each layer's text box in board pixels. */
  boxes: Box[]
  /** The selected texts. */
  selected: number[]
  /** Text can be picked and dragged: a fixed board, not recording. */
  editable: boolean
  /** `add` is true with shift or ⌘ held: add to the selection or take out, instead of replacing it. */
  onSelect: (id: number, add: boolean) => void
  /** A click on the empty board lets go of the selection. */
  onClear: () => void
  onMove: (id: number, x: number, y: number) => void
  /** Dragging a box over empty board selects every text it touches. */
  onSelectMany?: (ids: number[]) => void
  /** Side and corner handles: a new box width (steps of 8 px) the text wraps to, and the place that keeps the other side still. */
  onResize: (id: number, width: number, x: number, y: number) => void
  /** Corner handles: a new type size (steps of 8 px), and the place that keeps the opposite corner still. */
  onScale: (id: number, fontSize: number, x: number, y: number) => void
  /** Dragging just outside a corner turns the text, in whole degrees; shift snaps to 15°. */
  onRotate: (id: number, deg: number) => void
  /** The shape's outline in board pixels, when there is one: what a click on the board picks, and the outline drawn when picked. */
  shape?: string | null
  /** The extra flat shapes, bottom first, as path data in board pixels. */
  extras?: { id: number; d: string }[]
  /** The text being typed into on the board, with what the overlay needs to sit on the drawn letters. */
  editing?: TextEdit | null
  /** Double-click on a text starts editing it on the board. */
  onEdit?: (id: number) => void
  onEditText?: (text: string) => void
  onEditDone?: () => void
  /** A photo or video is on the board. */
  hasPhoto: boolean
  /** The non-text layer picked, outlined on the board. */
  picked: Picked
  /** A click on the board but not on a text picks the layer under the pointer. */
  onPick: (layer: Exclude<Picked, null>) => void
  /** Lines a dragged box's edges and middle snap to, in board pixels. */
  snaps: { x: number[]; y: number[] }
  /** Column and row bands to draw, when the grid is shown. */
  grid: { cols: [number, number][]; rows: [number, number][] } | null
  /** Labelled frames for where a reel is cropped or covered elsewhere on Instagram, in board pixels. */
  safe: { id: string; label: string; x: number; y: number; w: number; h: number; colour: string }[] | null
}

/** Figma's selection blue: it reads on every brand colour, which the acid ring did not. */
const PICK = '#0D99FF'
/** A curved double arrow, the usual rotate cursor. */
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M6 15a7 7 0 0 1 9-9" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M6 15a7 7 0 0 1 9-9" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round"/><path d="M3 12.5l3 3.5 3-3.5M12.5 3l3.5 3-3.5 3" fill="none" stroke="#000" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>',
)}") 12 12, alias`

/** How close, in screen pixels, an edge has to come before it snaps. */
const SNAP = 6

/** The nearest snap line to any of `edges`, within reach: how far to move, and the line. */
function snapTo(edges: number[], lines: number[], reach: number) {
  let best: { d: number; line: number } | null = null
  for (const e of edges) for (const l of lines) if (Math.abs(l - e) <= reach && (!best || Math.abs(l - e) < Math.abs(best.d))) best = { d: l - e, line: l }
  return best
}

/** The artboard: live vector paths over the photo. Selection, grid and safe area are drawn here only and never export. */
export function Stage({ overlay, paints, textShown, loops, source, frame, background, backdrop, typeClip, typeShow, glow, view, boxes, selected, editable, onSelect, onClear, onMove, onSelectMany, shape, extras = [], editing, onEdit, onEditText, onEditDone, hasPhoto, picked, onPick, onResize, onScale, onRotate, snaps, grid, safe }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const photo = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = photo.current
    if (!canvas || !backdrop) return
    canvas.width = backdrop.width
    canvas.height = backdrop.height
    canvas.getContext('2d')!.drawImage(backdrop, 0, 0)
  }, [backdrop])
  const [room, setRoom] = useState({ w: 800, h: 600 })

  useEffect(() => {
    const el = host.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const w = frame.w * frame.scale
  const h = frame.h * frame.scale
  const fit = Math.min((room.w - 64) / w, (room.h - 64) / h)
  const zoom = view.actualSize ? 1 : Math.max(0.01, fit)
  // Overlay marks are sized in screen pixels, whatever the zoom.
  const px = 1 / zoom

  const ds = useMemo(() => paints.map((p) => ({ id: p.id, fill: p.fill, behind: p.behind, through: p.through, opacity: p.opacity, under: p.under, rings: p.glow ? glowRings(p.glow * frame.scale, p.opacity) : null, d: pathData(p.loops, frame) })), [paints, frame])
  // What sits under a point: the shape (or the photo cropped to it), else the full-board photo, else the ground.
  const glowPaint = useMemo(() => (glow?.glow ? { d: pathData(glow.loops, frame), fill: glow.fill, rings: glowRings(glow.glow * frame.scale, glow.opacity) } : null), [glow, frame])
  const text = (p: (typeof ds)[number]) =>
    p.rings ? (
      <g key={p.id}>
        <defs>
          <path id={`type-glow-${p.id}`} d={p.d} />
          <clipPath id={`type-glow-${p.id}-in`}>
            <use href={`#type-glow-${p.id}`} />
          </clipPath>
        </defs>
        <g clipPath={`url(#type-glow-${p.id}-in)`} fill="none" stroke={p.fill} strokeLinejoin="round">
          {p.rings.map((r, i) => (
            <use key={i} href={`#type-glow-${p.id}`} strokeWidth={r.width} strokeOpacity={r.alpha} />
          ))}
        </g>
      </g>
    ) : (
    <g key={p.id}>
      <path clipPath={typeClip && p.behind ? 'url(#type-hide)' : undefined} d={p.d} fill={p.fill} fillOpacity={p.opacity} fillRule="nonzero" />
      {typeShow && p.behind && p.through && <path clipPath="url(#type-show)" d={p.d} fill={p.through} fillRule="nonzero" />}
    </g>
  )
  const shapePath = useMemo(() => (shape ? new Path2D(shape) : null), [shape])
  const layerAt = (p: { x: number; y: number }): Exclude<Picked, null> => {
    if (shapePath && document.createElement('canvas').getContext('2d')!.isPointInPath(shapePath, p.x, p.y, 'evenodd')) return hasPhoto ? 'image' : 'shape'
    if (hasPhoto && !shape) return 'image'
    // The extra shapes lie under the main one, so the topmost that holds the point wins.
    const ctx = document.createElement('canvas').getContext('2d')!
    for (let i = extras.length - 1; i >= 0; i--) if (ctx.isPointInPath(new Path2D(extras[i].d), p.x, p.y, 'evenodd')) return `extra-${extras[i].id}`
    return 'ground'
  }
  const pickedExtra = typeof picked === 'string' && picked.startsWith('extra-') ? extras.find((e) => `extra-${e.id}` === picked) : undefined
  const all = useMemo(() => (view.outline || view.points ? pathData(loops, frame) : ''), [loops, frame, view.outline, view.points])
  const ghost = useMemo(() => (view.ghost ? pathData(source, frame) : ''), [source, frame, view.ghost])

  const marks = useMemo(() => {
    if (!view.points) return null
    const X = (v: number) => (v - frame.x) * frame.scale
    const Y = (v: number) => (v - frame.y) * frame.scale
    let handles = ''
    const nodes: { x: number; y: number }[] = []
    for (const l of loops) {
      let prev = l.start
      for (const s of l.segs) {
        handles += `M${X(prev.x)} ${Y(prev.y)}L${X(s.c1.x)} ${Y(s.c1.y)}M${X(s.p.x)} ${Y(s.p.y)}L${X(s.c2.x)} ${Y(s.c2.y)}`
        nodes.push({ x: X(s.p.x), y: Y(s.p.y) })
        prev = s.p
      }
    }
    return { handles, nodes }
  }, [loops, frame, view.points])

  // Over a photo the overlay ink follows the type colour's opposite, since the ground no longer says much.
  const first = paints[0]?.fill
  const light = backdrop && first ? !isLight(first) : isLight(background)
  const ink = light ? '#000' : '#fff'

  // Each frame's label sits inside its top-left corner; frames that start close together have their
  // labels stacked, top frame first, so no two overlap.
  const labelY = useMemo(() => {
    if (!safe) return []
    const out: number[] = []
    let below = -Infinity
    for (const i of safe.map((_, i) => i).sort((a, b) => safe[a].y - safe[b].y)) {
      out[i] = Math.max(safe[i].y + 8 * px, below + 4 * px)
      below = out[i] + 18 * px
    }
    return out
  }, [safe, px])

  // A drag moves every selected text together; `boxes` holds where each one started.
  const drag = useRef<{ id: number; px: number; py: number; boxes: Box[]; moved: boolean } | null>(null)
  // Drag-to-select on empty board, in board pixels; `base` is the selection it adds to with shift held.
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number; base: number[]; moved: boolean } | null>(null)
  const [snapped, setSnapped] = useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const down = (e: PointerEvent<SVGRectElement>, box: Box) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const add = e.shiftKey || e.metaKey || e.ctrlKey
    // As in Figma: pressing on a text that is already part of the selection keeps the selection, so the group can be dragged.
    const inGroup = !add && selected.includes(box.id) && selected.length > 1
    if (!inGroup) onSelect(box.id, add)
    // Shift-clicking only changes the selection.
    if (add) return
    const ids = inGroup ? selected : [box.id]
    drag.current = { id: box.id, px: e.clientX, py: e.clientY, boxes: boxes.filter((b) => ids.includes(b.id)), moved: false }
  }
  const move = (e: PointerEvent<SVGRectElement>) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.px) / zoom
    const dy = (e.clientY - d.py) / zoom
    if (!d.moved && Math.hypot(dx, dy) * zoom < 3) return
    d.moved = true
    // The group snaps by the upright box around all of it; a turned text by the upright box around it. Alt holds off snapping, as in Figma.
    const os = d.boxes.map((b) => outer({ ...b, x: b.x + dx, y: b.y + dy }))
    const ox = Math.min(...os.map((o) => o.x))
    const oy = Math.min(...os.map((o) => o.y))
    const ow = Math.max(...os.map((o) => o.x + o.w)) - ox
    const oh = Math.max(...os.map((o) => o.y + o.h)) - oy
    const sx = e.altKey ? null : snapTo([ox, ox + ow / 2, ox + ow], snaps.x, SNAP / zoom)
    const sy = e.altKey ? null : snapTo([oy, oy + oh / 2, oy + oh], snaps.y, SNAP / zoom)
    const mx = dx + (sx?.d ?? 0)
    const my = dy + (sy?.d ?? 0)
    setSnapped({ x: sx?.line ?? null, y: sy?.line ?? null })
    for (const b of d.boxes) onMove(b.id, Math.round(b.x + mx), Math.round(b.y + my))
  }
  const up = () => {
    // A click without a drag on a text inside a group selects just that text, as in Figma.
    const d = drag.current
    if (d && !d.moved && d.boxes.length > 1) onSelect(d.id, false)
    drag.current = null
    setSnapped({ x: null, y: null })
  }

  // Width handles on the corners and sides, and the rotate zones just outside the corners, for the one selected text.
  const pointAt = (e: PointerEvent<Element>) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }
  }
  const handle = useRef<{ kind: 'scale' | 'grow' | 'turn'; box: Box; corner: number; start: { x: number; y: number } } | null>(null)
  const grab = (e: PointerEvent<SVGElement>, kind: 'scale' | 'grow' | 'turn', box: Box, corner: number) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    handle.current = { kind, box, corner, start: pointAt(e) }
  }
  const pull = (e: PointerEvent<SVGElement>) => {
    const h = handle.current
    if (!h) return
    const p = pointAt(e)
    const b = h.box
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    if (h.kind === 'turn') {
      const a0 = Math.atan2(h.start.y - cy, h.start.x - cx)
      const a1 = Math.atan2(p.y - cy, p.x - cx)
      let deg = (b.rotate ?? 0) + ((a1 - a0) * 180) / Math.PI
      deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg)
      deg = ((((deg + 180) % 360) + 360) % 360) - 180
      onRotate(b.id, deg)
      return
    }
    const a = ((b.rotate ?? 0) * Math.PI) / 180
    if (h.kind === 'grow' && b.fontSize) {
      // Scale, as with Figma's scale tool: the opposite corner stays put and the type grows or shrinks along the diagonal.
      const sx = h.corner === 1 || h.corner === 2 ? 1 : -1
      const sy = h.corner >= 2 ? 1 : -1
      const lx = (p.x - cx) * Math.cos(a) + (p.y - cy) * Math.sin(a)
      const ly = -(p.x - cx) * Math.sin(a) + (p.y - cy) * Math.cos(a)
      const dx = sx * b.w
      const dy = sy * b.h
      const s = ((lx + dx / 2) * dx + (ly + dy / 2) * dy) / (dx * dx + dy * dy)
      const size = Math.max(8, Math.round((b.fontSize * s) / 8) * 8)
      const r = size / b.fontSize
      const ox = -dx / 2 + (dx * r) / 2
      const oy = -dy / 2 + (dy * r) / 2
      const ncx = cx + ox * Math.cos(a) - oy * Math.sin(a)
      const ncy = cy + ox * Math.sin(a) + oy * Math.cos(a)
      onScale(b.id, size, Math.round(ncx - (b.w * r) / 2), Math.round(ncy - (b.h * r) / 2))
      return
    }
    // Width, as in Figma: the dragged side follows the pointer along the box's own (turned) width, the other side stays put.
    // The text then wraps to the new width; the corners scale it instead.
    const local = (p.x - cx) * Math.cos(a) + (p.y - cy) * Math.sin(a)
    const right = h.corner === 1 || h.corner === 2 || h.corner === 4
    const width = Math.max(32, Math.round((right ? local + b.w / 2 : b.w / 2 - local) / 8) * 8)
    const shift = ((width - b.w) / 2) * (right ? 1 : -1)
    const ncx = cx + shift * Math.cos(a)
    const ncy = cy + shift * Math.sin(a)
    onResize(b.id, width, Math.round(ncx - width / 2), Math.round(ncy - b.h / 2))
  }
  const release = () => {
    handle.current = null
  }
  const only = selected.length === 1 ? boxes.find((b) => b.id === selected[0]) : undefined

  return (
    <div
      ref={host}
      className={`stage ${view.actualSize ? 'scroll' : ''}`}
      onPointerDown={(e) => {
        if (editable && e.target === e.currentTarget) onClear()
      }}
    >
      <div className="artboard" style={{ width: w * zoom, height: h * zoom, background }}>
        {backdrop && <canvas ref={photo} className="artboard-photo" aria-hidden="true" />}
        <svg
          width={w * zoom}
          height={h * zoom}
          viewBox={`0 0 ${w} ${h}`}
          ref={svg}
          role="img"
          aria-label="Generated typography preview"
          onPointerDown={(e) => {
            if (!editable || (e.target as Element).classList.contains('text-box') || e.target !== e.currentTarget && (e.target as Element).closest('[data-handle]')) return
            // Pressing on the board starts a selection box; a press without a drag picks the layer under the pointer.
            const p = pointAt(e)
            e.currentTarget.setPointerCapture(e.pointerId)
            setMarquee({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, base: e.shiftKey || e.metaKey || e.ctrlKey ? selected : [], moved: false })
          }}
          onPointerMove={(e) => {
            if (!marquee) return
            const p = pointAt(e)
            const moved = marquee.moved || Math.hypot(p.x - marquee.x0, p.y - marquee.y0) * zoom > 4
            const m = { ...marquee, x1: p.x, y1: p.y, moved }
            setMarquee(m)
            if (!moved) return
            const x0 = Math.min(m.x0, m.x1)
            const y0 = Math.min(m.y0, m.y1)
            const x1 = Math.max(m.x0, m.x1)
            const y1 = Math.max(m.y0, m.y1)
            const hit = boxes.filter((b) => {
              const o = outer(b)
              return o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0
            })
            onSelectMany?.([...new Set([...m.base, ...hit.map((b) => b.id)])])
          }}
          onPointerUp={(e) => {
            if (!marquee) return
            if (!marquee.moved) onPick(layerAt(pointAt(e)))
            setMarquee(null)
          }}
          onPointerCancel={() => setMarquee(null)}
        >
          {view.ghost && <path d={ghost} fill="none" stroke={ink} strokeOpacity={0.35} strokeWidth={px} strokeDasharray={`${3 * px} ${3 * px}`} />}
          {typeClip && (
            <clipPath id="type-hide">
              <path d={typeClip} clipRule="evenodd" />
            </clipPath>
          )}
          {typeShow && (
            <clipPath id="type-show">
              <path d={typeShow} clipRule="evenodd" />
            </clipPath>
          )}
          {view.outline || view.points ? (
            <path d={all} fill="none" stroke={ink} strokeWidth={px} />
          ) : (
            <>
              {textShown && ds.filter((p) => glowPaint && p.under).map(text)}
              {glowPaint && (
                <>
                  <defs>
                    <path id="glow-edge" d={glowPaint.d} />
                    <clipPath id="glow-inside">
                      <use href="#glow-edge" />
                    </clipPath>
                  </defs>
                  <g clipPath="url(#glow-inside)" fill="none" stroke={glowPaint.fill} strokeLinejoin="round">
                    {glowPaint.rings.map((r, i) => (
                      <use key={i} href="#glow-edge" strokeWidth={r.width} strokeOpacity={r.alpha} />
                    ))}
                  </g>
                </>
              )}
              {textShown && ds.filter((p) => !(glowPaint && p.under)).map(text)}
            </>
          )}
          {overlay && <image href={overlay} x={0} y={0} width={w} height={h} preserveAspectRatio="none" pointerEvents="none" />}
          {marks && (
            <>
              <path d={marks.handles} stroke="#ff4d8d" strokeWidth={px * 0.75} fill="none" />
              {marks.nodes.map((n, i) => (
                <rect key={i} x={n.x - 2.5 * px} y={n.y - 2.5 * px} width={5 * px} height={5 * px} fill={light ? '#fff' : '#000'} stroke="#ff4d8d" strokeWidth={px} />
              ))}
            </>
          )}

          {grid && (
            <g aria-hidden="true" pointerEvents="none">
              {grid.cols.map(([a, b], i) => (
                <rect key={`c${i}`} x={a} y={0} width={b - a} height={h} fill="#ff0000" fillOpacity={0.1} />
              ))}
              {grid.rows.map(([a, b], i) => (
                <rect key={`r${i}`} x={0} y={a} width={w} height={b - a} fill="#ff0000" fillOpacity={0.1} />
              ))}
            </g>
          )}
          {safe && (
            <g aria-hidden="true" pointerEvents="none">
              {safe.map((f, i) => {
                const ly = labelY[i]
                return (
                  <g key={f.id}>
                    <rect x={f.x + px} y={f.y} width={f.w - px * 2} height={f.h} fill="none" stroke={f.colour} strokeWidth={px * 2} />
                    <rect x={f.x + 8 * px} y={ly} width={(f.label.length * 6.6 + 12) * px} height={18 * px} rx={4 * px} fill={f.colour} />
                    <text x={f.x + 14 * px} y={ly + 13 * px} fontSize={11 * px} fontWeight={600} fill="#fff">
                      {f.label}
                    </text>
                  </g>
                )
              })}
            </g>
          )}

          {editable && picked && (
            <g aria-hidden="true" pointerEvents="none">
              {pickedExtra ? (
                <path d={pickedExtra.d} fill="none" stroke={PICK} strokeWidth={2 * px} fillRule="evenodd" />
              ) : shape && picked !== 'ground' && picked !== 'overlay' ? (
                <path d={shape} fill="none" stroke={PICK} strokeWidth={2 * px} fillRule="evenodd" />
              ) : (
                <rect x={px} y={px} width={w - 2 * px} height={h - 2 * px} fill="none" stroke={PICK} strokeWidth={2 * px} />
              )}
            </g>
          )}
          {editable &&
            boxes.map((b) => (
              <rect
                key={b.id}
                className="text-box"
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                transform={b.rotate ? `rotate(${b.rotate} ${b.x + b.w / 2} ${b.y + b.h / 2})` : undefined}
                fill="transparent"
                stroke={selected.includes(b.id) ? PICK : undefined}
                strokeWidth={px * 1.5}
                onPointerDown={(e) => down(e, b)}
                onDoubleClick={() => onEdit?.(b.id)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
              />
            ))}
          {editable && only && (
            <g transform={only.rotate ? `rotate(${only.rotate} ${only.x + only.w / 2} ${only.y + only.h / 2})` : undefined}>
              {[
                [only.x, only.y],
                [only.x + only.w, only.y],
                [only.x + only.w, only.y + only.h],
                [only.x, only.y + only.h],
              ].map(([x, y], i) => (
                <g key={i}>
                  {/* The rotate zone sits under the handle and reaches out past the corner, as in Figma. */}
                  <circle
                    cx={x + (i === 1 || i === 2 ? 8 : -8) * px}
                    cy={y + (i >= 2 ? 8 : -8) * px}
                    r={14 * px}
                    fill="transparent"
                    style={{ cursor: ROTATE_CURSOR }}
                    onPointerDown={(e) => grab(e, 'turn', only, i)}
                    onPointerMove={pull}
                    onPointerUp={release}
                    onPointerCancel={release}
                  />
                  <rect
                    x={x - 4 * px}
                    y={y - 4 * px}
                    width={8 * px}
                    height={8 * px}
                    fill="#fff"
                    stroke={PICK}
                    strokeWidth={px * 1.5}
                    style={{ cursor: i % 2 ? 'nesw-resize' : 'nwse-resize' }}
                    onPointerDown={(e) => grab(e, 'grow', only, i)}
                    onPointerMove={pull}
                    onPointerUp={release}
                    onPointerCancel={release}
                  />
                </g>
              ))}
              {/* Side handles: drag either side to set the box width; the corners scale the type. */}
              {[
                [only.x + only.w, 4],
                [only.x, 5],
              ].map(([x, i]) => (
                <rect
                  key={i}
                  x={x - 3 * px}
                  y={only.y + only.h / 2 - 8 * px}
                  width={6 * px}
                  height={16 * px}
                  rx={3 * px}
                  fill="#fff"
                  stroke={PICK}
                  strokeWidth={px * 1.5}
                  style={{ cursor: 'ew-resize' }}
                  onPointerDown={(e) => grab(e, 'scale', only, i)}
                  onPointerMove={pull}
                  onPointerUp={release}
                  onPointerCancel={release}
                />
              ))}
            </g>
          )}
          {marquee?.moved && (
            <rect
              x={Math.min(marquee.x0, marquee.x1)}
              y={Math.min(marquee.y0, marquee.y1)}
              width={Math.abs(marquee.x1 - marquee.x0)}
              height={Math.abs(marquee.y1 - marquee.y0)}
              fill="rgba(13, 153, 255, 0.08)"
              stroke={PICK}
              strokeWidth={px}
              pointerEvents="none"
            />
          )}
          {snapped.x !== null && <line x1={snapped.x} x2={snapped.x} y1={0} y2={h} stroke="#ff4d8d" strokeWidth={px} pointerEvents="none" />}
          {snapped.y !== null && <line x1={0} x2={w} y1={snapped.y} y2={snapped.y} stroke="#ff4d8d" strokeWidth={px} pointerEvents="none" />}
        </svg>
        {editing && <EditBox edit={editing} box={boxes.find((b) => b.id === editing.id)} zoom={zoom} onText={onEditText} onDone={onEditDone} />}
      </div>
    </div>
  )
}

/**
 * Typing on the board: a see-through text field laid over the drawn letters in the same font, size, leading
 * and spacing, so the caret and selection land on them while the board redraws the type underneath.
 */
function EditBox({ edit, box, zoom, onText, onDone }: { edit: TextEdit; box?: Box; zoom: number; onText?: (t: string) => void; onDone?: () => void }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [edit.id])
  if (!box) return null
  const size = edit.fontSize * zoom
  const line = edit.lineHeight * size
  // A CSS line centres the letters in it; the board's box starts at the top of the first line's letters.
  const top = box.y * zoom - (line - edit.extent * size) / 2
  const width = edit.wrap ? box.w * zoom : Math.max(box.w * zoom + size, size * 2)
  const left = edit.wrap || edit.align === 'left' ? box.x * zoom : edit.align === 'right' ? box.x * zoom + box.w * zoom - width : box.x * zoom + (box.w * zoom - width) / 2
  return (
    <textarea
      ref={field}
      className="edit-box"
      aria-label="Edit text"
      spellCheck={false}
      value={edit.text}
      onChange={(e) => onText?.(e.target.value)}
      onBlur={onDone}
      onKeyDown={(e) => {
        // Escape, or ⌘Return, ends typing; Return alone is a new line.
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault()
          e.stopPropagation()
          onDone?.()
        }
      }}
      style={{
        left,
        top,
        width,
        height: box.h * zoom + (line - edit.extent * size) + size * 0.2,
        fontSize: size,
        lineHeight: `${line}px`,
        letterSpacing: `${edit.tracking}em`,
        textAlign: edit.align,
        whiteSpace: edit.wrap ? 'pre-wrap' : 'pre',
        transform: box.rotate ? `rotate(${box.rotate}deg)` : undefined,
        transformOrigin: `${box.x * zoom + (box.w * zoom) / 2 - left}px ${box.y * zoom + (box.h * zoom) / 2 - top}px`,
      }}
    />
  )
}

function isLight(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150
}
