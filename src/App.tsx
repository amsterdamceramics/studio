import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  BRAND_TYPE,
  PLAIN_TYPE,
  EM,
  MOTIONS,
  REST,
  clayFrame,
  pathData,
  canvasBlob,
  PHOTO_EFFECTS,
  WINDOW_STYLES,
  clayWindow,
  clipData,
  PhotoFx,
  composeBackdrop,
  coverPainter,
  gradientMap,
  loadPhoto,
  loadVideo,
  TypeSetter,
  download,
  drawToCanvas,
  frameAt,
  organic,
  pdfBlob,
  pngBlob,
  svgBlob,
  svgDocument,
  type Align,
  type BezierLoop,
  type Frame,
  type BlobShape,
  type GradientMap,
  type ClayCut,
  CLAY_CUT,
  autoClayCut,
  type PhotoEffect,
  type TypeClip,
  type FlatShape,
  type WindowShape,
  type WindowStyle,
  type Placement,
  type Motion,
  type OrganicParams,
} from './engine'
import { canEncode, encodeMp4, loopedSound } from './engine/video'
import { COLORS, PRESETS, RAMPS } from './presets'
import { IconButton, Panel, Reset, Section, Segmented, Slider, Toggle } from './ui/controls'
import { SwapIcon, Eye, EyeOff, AlignBottom, AlignCentre, AlignLeft, AlignMiddle, AlignRight, AlignTop, Minus, Plus, Forward, Backward, RedoIcon, SidebarLeft, SidebarRight, UndoIcon } from './ui/icons'
import { outer, type TextBox } from './ui/box'
import { dropMedia, getMedia, mediaKey, putMedia } from './ui/media'
import { Stage, type Picked, type TextEdit, type View } from './ui/Stage'

/**
 * Boards by shape. The short side is 1080 px, so the grid's margins mean the same on every board; a print
 * export is vector and scales to the paper size in InDesign or Illustrator.
 */
const BOARDS = [
  { id: 'iso', group: 'Poster', label: 'A0–A5', title: 'ISO A paper, 1 : √2. Scales to any A size without cropping. 1080 × 1527', w: 1080, h: 1527 },
  { id: 'b50x70', group: 'Poster', label: '50×70', title: '50 × 70 cm poster, 5 : 7. 1080 × 1512', w: 1080, h: 1512 },
  { id: 'r2x3', group: 'Poster', label: '2:3', title: '2 : 3. 1080 × 1620', w: 1080, h: 1620 },
  { id: 'r3x4', group: 'Poster', label: '3:4', title: '3 : 4. 1080 × 1440', w: 1080, h: 1440 },
  { id: 'portrait', group: 'Social', label: '4:5', title: 'Portrait post, 1080 × 1350', w: 1080, h: 1350 },
  { id: 'story', group: 'Social', label: '9:16', title: 'Story and reel, 1080 × 1920', w: 1080, h: 1920 },
  { id: 'square', group: 'Social', label: '1:1', title: 'Square post, 1080 × 1080', w: 1080, h: 1080 },
  { id: 'fit', group: 'Social', label: 'Fit', title: 'Hug the type', w: 0, h: 0 },
  { id: 'r4x3', group: 'Wide', label: '4:3', title: '4 : 3. 1440 × 1080', w: 1440, h: 1080 },
  { id: 'r3x2', group: 'Wide', label: '3:2', title: '3 : 2. 1620 × 1080', w: 1620, h: 1080 },
  { id: 'r16x9', group: 'Wide', label: '16:9', title: '16 : 9, screens and web headers. 1920 × 1080', w: 1920, h: 1080 },
  { id: 'r235', group: 'Wide', label: '2.35:1', title: '2.35 : 1, cinema and banners. 2538 × 1080', w: 2538, h: 1080 },
] as const
type BoardId = (typeof BOARDS)[number]['id']

/** Board-wide settings. Each block of text is a layer of its own. */
interface Type {
  board: BoardId
  /** Room around the type on the Fit board, in em of the first layer. */
  padding: number
}

interface TextLayer {
  id: number
  text: string
  fontSize: number
  align: Align
  /** Clay runs the type through the engine; plain sets the font as it is. */
  style: 'clay' | 'plain'
  /** Leading for plain type. */
  lineHeight: number
  /** Leading for clay type; unset is the brand's 95%. Kept apart from plain leading so switching style keeps each. */
  clayLeading?: number
  /** Edge glow on clay type, 0..1: the colour is solid at the outline and fades to clear inside the letters. Unset is a flat fill. */
  glow?: number
  fill: string
  /** Top-left of the text box on a fixed board, in board pixels; null places it by its alignment, centred top to bottom. */
  x: number | null
  y: number | null
  /** Turn in degrees, clockwise, around the text box's centre. Fixed boards only. */
  rotate?: number
  /** Behind the shape instead of in front of it. Unset follows the older board-wide setting. */
  behind?: boolean
  /** 0..1, unset is solid. */
  opacity?: number
  /** The colour this text turns where the shape covers it, as if the shape cut through it. Unset keeps it one colour. */
  inside?: string
  /** A fixed text box width in board pixels: long lines wrap to it. Unset grows the box with the longest line. */
  box?: number
}

/** A column and row grid like Figma's stretch layout grids, in board pixels. */
/** A flat-colour shape layered under the main shape and the type. */
interface ExtraShape {
  id: number
  /** The drifting pattern, as the moving window draws it. Ignored when `blob` is set. */
  form: WindowShape
  /** Set for a clay shape, as the clay frame draws it, instead of a drifting pattern. */
  blob?: BlobShape
  fill: string
  /** 0..1, unset is solid; mixed with the ground as one flat colour. */
  opacity?: number
}

interface Grid {
  columns: number
  side: number
  rows: number
  top: number
  gutter: number
}
const DEFAULT_GRID: Grid = { columns: 5, side: 80, rows: 10, top: 124, gutter: 20 }

/**
 * What a 9:16 reel looks like elsewhere on Instagram, on the 1080 × 1920 board: the 4:5 part the feed
 * shows, the 3:4 part the profile grid shows, and the part left clear of the reel's own buttons and
 * caption (top 14%, bottom 35%, right 6%). Each is drawn as a labelled frame and snapped to.
 */
const FEED_CROP = { top: 285, bottom: 1635, inset: 124 }
const SAFE_FRAMES = [
  { id: 'feed', label: 'Feed 4:5', x: 0, y: 285, w: 1080, h: 1350, colour: '#0A84FF' },
  { id: 'grid', label: 'Profile grid 3:4', x: 0, y: 240, w: 1080, h: 1440, colour: '#FF9F0A' },
  { id: 'clear', label: 'Clear of Instagram buttons', x: 0, y: 269, w: 1015, h: 979, colour: '#BF5AF2' },
]

function gridLines(w: number, h: number, g: Grid) {
  const cw = (w - g.side * 2 - g.gutter * (g.columns - 1)) / g.columns
  const rh = (h - g.top * 2 - g.gutter * (g.rows - 1)) / g.rows
  return {
    cols: Array.from({ length: g.columns }, (_, i) => [g.side + i * (cw + g.gutter), g.side + i * (cw + g.gutter) + cw] as [number, number]),
    rows: Array.from({ length: g.rows }, (_, i) => [g.top + i * (rh + g.gutter), g.top + i * (rh + g.gutter) + rh] as [number, number]),
  }
}

interface Paint {
  id: number
  loops: BezierLoop[]
  fill: string
}

interface Output {
  /** Each layer's outlines in frame space, with its colour. */
  paints: Paint[]
  /** Every layer's outlines together, for the crop shapes and the outline view. */
  loops: BezierLoop[]
  source: BezierLoop[]
  frame: Frame
  /** Each layer's text box, in board pixels. */
  boxes: TextBox[]
  /** Room around the type in frame units, for the clay frame. */
  pad: number
  nodes: number
  ms: number
  /** True when the type runs past the board. */
  overflow: boolean
  /** Loop phase this frame was generated at. */
  phase: number
}

const DEFAULT_TYPE: Type = { board: 'fit', padding: 0.35 }
const FIRST_LAYER: TextLayer = { id: 1, text: 'amsterdam\nceramics', fontSize: 160, align: 'left', style: 'clay', lineHeight: PLAIN_TYPE.lineHeight, fill: '#000000', x: null, y: null }

/** Ready-made boards. Text, sizes and places are measured from the studio's own Figma files. */
const ACID = '#C7FF00'
const TEMPLATES: { id: string; label: string; title: string; board: BoardId; ground: string; layers: Omit<TextLayer, 'id'>[] }[] = [
  {
    id: 'main',
    label: 'Main visual',
    title: 'The 9:16 main visual: clay title, plain strapline, dates and venue',
    board: 'story',
    // Dark, so the acid type reads before a photo goes in.
    ground: '#000000',
    layers: [
      { text: 'amsterdam\nceramics', style: 'clay', fontSize: 184, align: 'left', lineHeight: PLAIN_TYPE.lineHeight, fill: ACID, x: 80, y: 749 },
      { text: 'Amsterdam’s exhibition for contemporary ceramics', style: 'plain', fontSize: 32, align: 'center', lineHeight: 1.15, fill: ACID, x: null, y: 409 },
      { text: '06 - 07 December 2025\n12:00 - 17:00', style: 'plain', fontSize: 32, align: 'left', lineHeight: 1.15, fill: ACID, x: 80, y: 1435 },
      { text: 'LOODS 6, KNSM-Laan\n143, Amsterdam', style: 'plain', fontSize: 32, align: 'left', lineHeight: 1.15, fill: ACID, x: 644, y: 1435 },
    ],
  },
]

/** The four ways a photo (or, with no photo, a second colour) sits on the board, and the one thing that moves in each. */
const LAYOUTS: { id: 'full' | 'blob' | 'letters' | 'window'; label: string; plain: string; photo: string; colour: string }[] = [
  { id: 'full', label: 'Full board', plain: 'Ground only', photo: 'The photo fills the board. Moves with a photo effect', colour: 'Just the ground colour, no shape' },
  { id: 'blob', label: 'Clay frame', plain: 'Clay shape', photo: 'The photo sits in a clay shape. The shape moves', colour: 'A clay shape in a second colour. The shape moves' },
  { id: 'letters', label: 'Inside the type', plain: 'Inside the type', photo: 'The photo shows through the letters. Moves with the type motion', colour: '' },
  { id: 'window', label: 'Moving window', plain: 'Moving window', photo: 'A drifting opening shows the photo and hides the type', colour: 'A drifting shape in a second colour that hides the type' },
]

const ORGANIC: { key: keyof Omit<OrganicParams, 'seed'>; label: string; hint: string }[] = [
  { key: 'softness', label: 'Softness', hint: 'The blur: rounds corners, fuses what is close' },
  { key: 'blob', label: 'Blob amount', hint: 'The threshold: how heavy the clay sits' },
  { key: 'mergeDistance', label: 'Merge distance', hint: 'Extra reach between neighbouring letters' },
  { key: 'mergeStrength', label: 'Merge strength', hint: 'How full each extra bridge becomes' },
  { key: 'noise', label: 'Noise', hint: 'Hand-made irregularity, same every time' },
  { key: 'counterProtection', label: 'Counter protection', hint: 'Keeps a, e, o and d open' },
  { key: 'edgeSmoothness', label: 'Edge smoothness', hint: 'Relaxes the contour, fewer points' },
]

const turnLoops = (loops: BezierLoop[], deg: number, cx: number, cy: number): BezierLoop[] => {
  if (!deg) return loops
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const n = Math.sin(a)
  const m = (p: { x: number; y: number }) => ({ x: cx + (p.x - cx) * c - (p.y - cy) * n, y: cy + (p.x - cx) * n + (p.y - cy) * c })
  return loops.map((l) => ({ start: m(l.start), segs: l.segs.map((s) => ({ c1: m(s.c1), c2: m(s.c2), p: m(s.p) })) }))
}
const mapLoops = (loops: BezierLoop[], k: number, dx: number, dy: number): BezierLoop[] => {
  const m = (p: { x: number; y: number }) => ({ x: p.x * k + dx, y: p.y * k + dy })
  return loops.map((l) => ({ start: m(l.start), segs: l.segs.map((s) => ({ c1: m(s.c1), c2: m(s.c2), p: m(s.p) })) }))
}

/** Still clay layers are remembered, so moving or recolouring a layer does not run the engine again. */
const shapes = new Map<string, { loops: BezierLoop[]; nodes: number; ms: number }>()

/**
 * `phase` is the position in the whole loop; the type runs `cycles` times within it. On the Fit board
 * only the first layer shows and the board hugs it; on a fixed board every layer sits where it is placed.
 */
function render(ts: TypeSetter, type: Type, layers: TextLayer[], grid: Grid, params: OrganicParams, motion: Motion, phase: number, rest: number, cycles = 1): Output {
  const board = BOARDS.find((b) => b.id === type.board)!
  // Fit hugs a text, so with every text deleted it falls back to the first one a new board starts with.
  const shown = board.w ? layers : layers.length ? layers.slice(0, 1) : [FIRST_LAYER]
  const fr = frameAt(motion, (phase * cycles) % 1, params, rest)
  const set = shown.map((layer) => {
    const setting = layer.style === 'plain' ? { tracking: PLAIN_TYPE.tracking, lineHeight: layer.lineHeight } : { ...BRAND_TYPE, lineHeight: layer.clayLeading ?? BRAND_TYPE.lineHeight }
    const width = layer.box && board.w ? layer.box / (layer.fontSize / EM) : undefined
    const layout = ts.layout({ text: layer.text, align: layer.align, textCase: 'none', width, ...setting })
    if (layer.style === 'plain') return { layer, layout, loops: layout.source, nodes: layout.source.reduce((n, l) => n + l.segs.length, 0), ms: 0 }
    const key = motion === 'off' ? JSON.stringify([layer.text, layer.align, params, width, layer.clayLeading]) : ''
    let res = key ? shapes.get(key) : undefined
    if (!res) {
      res = organic(layout.pieces, layout.source, fr.params, fr.mod(layout.box))
      if (key) {
        if (shapes.size > 64) shapes.clear()
        shapes.set(key, res)
      }
    }
    return { layer, layout, loops: res.loops, nodes: res.nodes, ms: res.ms }
  })
  const nodes = set.reduce((n, l) => n + l.nodes, 0)
  const ms = set.reduce((n, l) => n + l.ms, 0)

  if (!board.w) {
    // Fit: the board hugs the first layer, in its own engine units.
    const { layer, layout, loops } = set[0]
    const pad = type.padding * EM
    const scale = layer.fontSize / EM
    const box = layout.box
    const frame: Frame = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2, scale }
    return {
      paints: [{ id: layer.id, loops, fill: layer.fill }],
      loops,
      source: layout.source,
      frame,
      boxes: [{ id: layer.id, x: pad * scale, y: pad * scale, w: box.w * scale, h: box.h * scale }],
      pad,
      nodes,
      ms,
      phase,
      overflow: false,
    }
  }

  // A fixed board is laid out in its own pixels; each layer is scaled to its size and moved to its place.
  const frame: Frame = { x: 0, y: 0, w: board.w, h: board.h, scale: 1 }
  const paints: Paint[] = []
  const boxes: Output['boxes'] = []
  const source: BezierLoop[] = []
  let overflow = false
  for (const { layer, layout, loops } of set) {
    const k = layer.fontSize / EM
    const box = layout.box
    const w = box.w * k
    const h = box.h * k
    const x = layer.x ?? (layer.align === 'left' ? grid.side : layer.align === 'right' ? board.w - grid.side - w : (board.w - w) / 2)
    const y = layer.y ?? (board.h - h) / 2
    const turn = layer.rotate ?? 0
    const place = (l: BezierLoop[]) => turnLoops(mapLoops(l, k, x - box.x * k, y - box.y * k), turn, x + w / 2, y + h / 2)
    paints.push({ id: layer.id, loops: place(loops), fill: layer.fill })
    source.push(...place(layout.source))
    const b = { id: layer.id, x, y, w, h, rotate: turn, fontSize: layer.fontSize }
    boxes.push(b)
    const o = outer(b)
    if (o.x < -1 || o.y < -1 || o.x + o.w > board.w + 1 || o.y + o.h > board.h + 1) overflow = true
  }
  return { paints, loops: paints.flatMap((p) => p.loops), source, frame, boxes, pad: type.padding * (shown[0] ?? FIRST_LAYER).fontSize, nodes, ms, phase, overflow }
}

export default function App() {
  const [ts, setTs] = useState<TypeSetter | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A first visit opens on the Main visual, so there is a real starting point rather than a blank word.
  const [type, setType] = useState<Type>({ ...DEFAULT_TYPE, board: TEMPLATES[0].board })
  const [params, setParams] = useState<OrganicParams>({ ...PRESETS[0].params, seed: 1 })
  const [layers, setLayers] = useState<TextLayer[]>(() => TEMPLATES[0].layers.map((l, i) => ({ ...l, id: i + 1 })))
  // The texts being edited; the last one picked is the one whose words and place the panel shows.
  const [selection, setSelection] = useState<number[]>([])
  // Besides the texts, the board has three layers that can be picked: the shape, the photo and the ground.
  const [picked, setPicked] = useState<Picked>(null)
  // The layers list stays folded until it is opened by hand, so it never pushes the settings down.
  const [layersOpen, setLayersOpen] = useState(false)
  // The text being typed into on the board, after a double-click.
  const [editing, setEditing] = useState<number | null>(null)
  const setSelected = (id: number) => {
    setSelection([id])
    setPicked(null)
  }
  /** Shift or ⌘ adds a text to the selection or takes it out, as in Figma. Picking a text opens its card. */
  const pick = (id: number, add: boolean) => {
    setSelection((sel) => (!add ? [id] : sel.includes(id) ? (sel.length > 1 ? sel.filter((s) => s !== id) : sel) : [...sel, id]))
    setPicked(null)
    setLeftOpen('Text')
  }
  /** Picking the shape or photo lets go of the texts and opens that layer's card. The ground is set in Colours, so a click on it just lets go. */
  const pickLayer = (kind: Exclude<Picked, null>) => {
    if (kind === 'ground') return clear()
    setSelection([])
    setPicked(kind)
    setLeftOpen(kind === 'image' ? 'Photo' : kind === 'overlay' ? 'Artboard' : 'Shapes')
    // An extra shape's controls are further down the Shapes card, so they are brought into view.
    if (kind.startsWith('extra-')) setTimeout(() => document.querySelector(`[data-extra="${kind}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60)
  }
  /** Deletes the picked shape: an extra one goes, the main one turns back to the plain ground. */
  const deleteShape = () => {
    if (picked === 'overlay') {
      setOverlay(null)
      setPicked(null)
      return true
    }
    if (typeof picked === 'string' && picked.startsWith('extra-')) {
      setExtras((all) => all.filter((x) => `extra-${x.id}` !== picked))
      setPicked(null)
      return true
    }
    if (picked === 'shape' && (crop === 'blob' || crop === 'window')) {
      setCrop('full')
      setPicked(null)
      return true
    }
    return false
  }
  const [grid, setGrid] = useState<Grid>(DEFAULT_GRID)
  const [guides, setGuides] = useState({ grid: false, safe: false })
  // The side panels can be hidden to give the board the whole window, as in a Mac app's sidebar and inspector.
  const [panels, setPanels] = useState({ left: true, right: true })
  const [background, setBackground] = useState(TEMPLATES[0].ground)
  const [transparent, setTransparent] = useState(false)
  const [view, setView] = useState<View>({ outline: false, points: false, ghost: false, actualSize: false })
  const [motionSet, setMotion] = useState<Motion>('off')
  // Plain type has no clay to move, so its motion is simply off while that style is chosen.
  const fixed = BOARDS.find((b) => b.id === type.board)!
  const hasClay = (fixed.w ? layers : layers.slice(0, 1)).some((l) => l.style === 'clay')
  // The Fit board shows only the first text, so that is the one being edited there.
  const chosen = fixed.w ? layers.filter((l) => selection.includes(l.id)) : []
  const layer = (fixed.w && layers.find((l) => l.id === selection[selection.length - 1])) || chosen[0] || layers[0] || FIRST_LAYER
  const many = chosen.length > 1
  // Nothing picked: no selection box on the board, and the panel waits for a text to be chosen.
  const none = fixed.w > 0 && chosen.length === 0
  const isChosen = (id: number) => (many ? selection.includes(id) : id === layer.id)
  const motion: Motion = hasClay ? motionSet : 'off'
  // Style, size, alignment and colour change every selected text; the words only ever change the one shown.
  const setL = <K extends keyof TextLayer>(key: K, v: TextLayer[K]) =>
    setLayers((all) => all.map((l) => (l.id === layer.id || (key !== 'text' && isChosen(l.id)) ? { ...l, [key]: v } : l)))
  // Order, as in Figma: the list is front first, the arrays back first. Texts and shapes each keep their own stack.
  const shift = <T extends { id: number }>(all: T[], ids: number[], by: number | 'front' | 'back') => {
    const moving = all.filter((x) => ids.includes(x.id))
    if (!moving.length) return all
    const rest = all.filter((x) => !ids.includes(x.id))
    if (by === 'front') return [...rest, ...moving]
    if (by === 'back') return [...moving, ...rest]
    // One step: past the next item that is not moving, keeping the moving ones in their order.
    const first = all.findIndex((x) => ids.includes(x.id))
    const last = all.length - 1 - [...all].reverse().findIndex((x) => ids.includes(x.id))
    const at = by > 0 ? rest.filter((x) => all.indexOf(x) < last).length + 1 : rest.filter((x) => all.indexOf(x) < first).length - 1
    if (at < 0 || at > rest.length) return all
    return [...rest.slice(0, at), ...moving, ...rest.slice(at)]
  }
  const arrange = (by: number | 'front' | 'back') => {
    if (typeof picked === 'string' && picked.startsWith('extra-')) {
      const id = Number(picked.slice(6))
      setExtras((all) => shift(all, [id], by))
      return true
    }
    if (picked || !fixed.w) return false
    const ids = chosen.map((l) => l.id)
    // With a shape, the stack runs: texts behind it, the shape, texts in front. A step past the shape moves a text to its other side.
    const SHAPE = -1
    const stack = hasShape ? [...layers.filter(isBehind), { id: SHAPE } as TextLayer, ...layers.filter((l) => !isBehind(l))] : layers
    const next = shift(stack, ids, by)
    const at = next.findIndex((l) => l.id === SHAPE)
    setLayers(next.filter((l) => l.id !== SHAPE).map((l) => (hasShape && ids.includes(l.id) ? { ...l, behind: next.indexOf(l) < at } : l)))
    return true
  }
  /** Drops the dragged row before or after another in the same stack. */
  const dropAt = (kind: 'text' | 'extra', from: number, to: number, after: boolean) => {
    const put = <T extends { id: number }>(all: T[]) => {
      const item = all.find((x) => x.id === from)
      if (!item || from === to) return all
      const rest = all.filter((x) => x.id !== from)
      // The list shows the front first, so lower in the list is further back in the array.
      const i = rest.findIndex((x) => x.id === to) + (after ? 0 : 1)
      return [...rest.slice(0, i), item, ...rest.slice(i)]
    }
    // A text dropped among the ones behind the shape goes behind it too, and the other way round.
    if (kind === 'text') {
      const target = layers.find((l) => l.id === to)
      const side = target && hasShape ? isBehind(target) : undefined
      setLayers((all) => put(all).map((l) => (l.id === from && side !== undefined ? { ...l, behind: side } : l)))
    }
    else setExtras(put)
  }
  const [drag, setDrag] = useState<{ kind: 'text' | 'extra'; id: number } | null>(null)
  const [dropMark, setDropMark] = useState<{ id: number; after: boolean } | null>(null)
  const moveLayer = useCallback((id: number, x: number, y: number) => setLayers((all) => all.map((l) => (l.id === id ? { ...l, x, y } : l))), [])
  const addLayer = () => {
    const id = Math.max(0, ...layers.map((l) => l.id)) + 1
    setLayers([...layers, { ...FIRST_LAYER, id, text: 'New text', style: 'plain', fontSize: 48, fill: layer.fill, x: null, y: null }])
    setSelected(id)
  }
  // Copy and paste, kept while the app is open, so a text or the shape can be carried from one sketch to another.
  const copied = useRef<{ texts: TextLayer[] } | { shape: Pick<Snap, 'crop' | 'blob' | 'windowShape' | 'shapeFill' | 'shapeOpacity' | 'shapeGlow' | 'shapeMotion' | 'shapeSpeed'> } | null>(null)
  const copy = () => {
    if (picked === 'shape' && hasShape) {
      copied.current = { shape: { crop, blob, windowShape, shapeFill, shapeOpacity, shapeGlow: shapeGlow || undefined, shapeMotion, shapeSpeed } }
      return flash('Shape copied'), true
    }
    if (!chosen.length) return false
    copied.current = { texts: chosen.map((l) => ({ ...l })) }
    return flash(chosen.length > 1 ? `${chosen.length} texts copied` : 'Text copied'), true
  }
  const paste = () => {
    const c = copied.current
    if (!c) return false
    if ('shape' in c) {
      const v = c.shape
      setCrop(v.crop)
      setBlob(v.blob)
      setWindowShape(v.windowShape)
      setShapeFill(v.shapeFill)
      setShapeOpacity(v.shapeOpacity ?? 1)
      setShapeGlow(v.shapeGlow ?? 0)
      setShapeMotion(v.shapeMotion)
      setShapeSpeed(v.shapeSpeed)
      setPicked('shape')
      return flash('Shape pasted'), true
    }
    let id = Math.max(0, ...layers.map((l) => l.id))
    const added = c.texts.map((l) => ({ ...l, id: ++id }))
    setLayers([...layers, ...added])
    setSelection(added.map((l) => l.id))
    return flash(added.length > 1 ? `${added.length} texts pasted` : 'Text pasted'), true
  }
  const deleteLayer = () => {
    // Deletes every selected text. The last one can go too, for a board of only shapes.
    const gone = (l: TextLayer) => isChosen(l.id)
    const at = layers.findIndex(gone)
    const rest = layers.filter((l) => !gone(l))
    setLayers(rest)
    if (rest.length) setSelected(rest[Math.max(0, at - 1)].id)
    else clear()
  }
  const applyTemplate = (t: (typeof TEMPLATES)[number]) => {
    setType((tp) => ({ ...tp, board: t.board }))
    setLayers(t.layers.map((l, i) => ({ ...l, id: i + 1 })))
    setSelected(1)
    setGrid(DEFAULT_GRID)
    setBackground(t.ground)
    setGuides({ grid: true, safe: t.board === 'story' })
  }
  const [playing, setPlaying] = useState(true)
  const [phase, setPhase] = useState(0)
  const [out, setOut] = useState<Output | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  // How far an export has rendered, 0 to 1.
  const [progress, setProgress] = useState(0)
  const [loops, setLoops] = useState<'1' | '2' | '3'>('2')
  // Each motion keeps its own resting amount.
  const [restBy, setRestBy] = useState<Partial<Record<Motion, number>>>({})
  const restOf = (m: Motion) => restBy[m] ?? REST[m].start
  // The open card in each side panel; each tab opens on its first card.
  const [leftOpen, setLeftOpen] = useState<string | null>('Templates')
  const [rightOpen, setRightOpen] = useState<string | null>('Clay')
  // A photo, or a video: then `canvas` is a still of its first frame and `video` plays underneath.
  const [photo, setPhoto] = useState<{ canvas: HTMLCanvasElement; name: string; video?: HTMLVideoElement; file?: File; duration?: number } | null>(null)
  // The section of a video that plays and loops, in seconds.
  const [trim, setTrim] = useState({ start: 0, end: 0 })
  const [keepSound, setKeepSound] = useState(false)
  // Bumped when a paused video lands on a new frame, so the board redraws with it.
  const [frameTick, setFrameTick] = useState(0)
  const [gmap, setGmap] = useState<GradientMap>({ enabled: true, shadow: RAMPS[0].shadow, highlight: RAMPS[0].highlight, contrast: 0, brightness: 0 })
  // Colouring the photo: a gradient map, or Clay cut, two flat colours cut from it like the type.
  const [look, setLook] = useState<'map' | 'cut'>('map')
  const [cut, setCut] = useState<ClayCut>(CLAY_CUT)
  const [place, setPlace] = useState<Placement>({ zoom: 1, x: 0, y: 0 })
  const [dropping, setDropping] = useState(false)
  const [crop, setCrop] = useState<'full' | 'blob' | 'letters' | 'window'>('full')
  const [windowShape, setWindowShape] = useState<WindowShape>({ style: 'roam', size: 0.5, seed: 1, round: 0.5 })
  const [hideType, setHideType] = useState(true)
  // With no photo, a shape is filled with a second colour instead.
  const [shapeFill, setShapeFill] = useState('#968FC1')
  // How solid a flat-colour shape is. Below 1 the ground and any text behind show through, mixed as flat colours.
  const [shapeOpacity, setShapeOpacity] = useState(1)
  // Edge glow, 0..1: the shape's colour is solid at its outline and fades to clear inward. 0 is a flat fill.
  const [shapeGlow, setShapeGlow] = useState(0)
  // More shapes: flat colours under the main shape, each with its own form.
  const [extras, setExtras] = useState<ExtraShape[]>([])
  /** A finished layout from Figma (SVG or PNG) laid over everything, with holes where the moving shapes show. A path under the site, or a data URL. */
  const [overlay, setOverlay] = useState<{ src: string; name: string; hidden?: boolean } | null>(null)
  const [photoOpacity, setPhotoOpacity] = useState(1)
  const [blob, setBlob] = useState<BlobShape>({ seed: 1, size: 0.9 })
  const [shapeMotion, setShapeMotion] = useState<Motion | 'follow'>('follow')
  const [shapeSpeed, setShapeSpeed] = useState(1)
  const [typeSpeed, setTypeSpeed] = useState(1)
  const [effect, setEffect] = useState<PhotoEffect>('off')
  // Each effect keeps its own speed and strength, so switching between them does not lose a setting.
  const [fxTune, setFxTune] = useState<Partial<Record<PhotoEffect, { speed: number; strength: number }>>>({})
  const tune = fxTune[effect] ?? { speed: 1, strength: 1 }
  const setTune = (patch: Partial<{ speed: number; strength: number }>) => setFxTune((all) => ({ ...all, [effect]: { ...tune, ...patch } }))
  const [fxSeed, setFxSeed] = useState(1)
  const [swapTo, setSwapTo] = useState(RAMPS[1].id)
  // One WebGL renderer for the photo, made on first use; null if the browser has none.
  const [fx] = useState(() => PhotoFx.create())
  const phaseRef = useRef(0)

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}fonts/InstrumentSans-Bold.ttf`)
      .then((r) => {
        if (!r.ok) throw new Error(`Font request failed (${r.status})`)
        return r.arrayBuffer()
      })
      .then((buf) => setTs(new TypeSetter(buf)))
      .catch((e: Error) => setError(e.message))
  }, [])

  // The photo itself never moves. Its clay shape can, either with the type or on a motion of its own;
  // type and shape share one loop so a recording closes on both.
  const shapeMove: Motion = crop === 'blob' ? (shapeMotion === 'follow' ? motion : shapeMotion) : 'off'
  // One moving thing per layout: a photo effect belongs to the full-board layout only.
  // Clay cut is a look of its own, so the effects, which work on the gradient map's tones, stand down.
  const liveEffect: PhotoEffect = crop === 'full' && look === 'map' ? effect : 'off'
  const fxOn = !!photo && !!fx && liveEffect !== 'off'
  const clip = photo?.video ? Math.max(0.5, trim.end - trim.start) : 0
  // An added drifting shape (not a clay shape) moves on its own, even when the main shape does not.
  const drifting = extras.some((e) => !e.blob)
  const moving = motion !== 'off' || shapeMove !== 'off' || fxOn || crop === 'window' || drifting || clip > 0
  const rest = restOf(motion)
  const shapeRest = restOf(shapeMove)
  const animating = moving && playing && !recording
  // Any speed, and the loop still closes. With still type the loop is simply one shape cycle long.
  // With moving type both have to land on a whole number of cycles, so the loop is stretched to the
  // shortest few type cycles in which the shape can do that, and the shape takes the nearest speed.
  const windowOn = crop === 'window' || drifting
  const WINDOW_SECONDS = 8
  const shapeOn = shapeMove !== 'off' || windowOn
  const base = motion !== 'off' ? (MOTIONS.find((m) => m.id === motion)?.seconds ?? 5) : windowOn ? WINDOW_SECONDS : (MOTIONS.find((m) => m.id === shapeMove)?.seconds ?? 5)
  const FX_SECONDS = 6
  const timing = (() => {
    // The type's speed just sets how long one of its cycles lasts; the shape's speed is measured against that cycle.
    // A photo effect on its own sets the loop.
    if (motion === 'off' && !shapeOn) return { typeCycles: 1, shapeCycles: 1, seconds: FX_SECONDS / tune.speed, speed: 1 }
    if (!shapeOn) return { typeCycles: 1, shapeCycles: 1, seconds: base / typeSpeed, speed: 1 }
    if (motion === 'off') return { typeCycles: 1, shapeCycles: 1, seconds: base / shapeSpeed, speed: shapeSpeed }
    let best = { n: 1, k: 1, err: Infinity }
    for (let n = 1; n <= 4; n++) {
      const k = Math.max(1, Math.round(n * shapeSpeed))
      const err = Math.abs(k / n - shapeSpeed)
      if (err < best.err - 0.04) best = { n, k, err }
    }
    return { typeCycles: best.n, shapeCycles: best.k, seconds: (base * best.n) / typeSpeed, speed: best.k / best.n }
  })()
  // With a video the clip sets the loop, and everything else runs a whole number of times inside it.
  const shapeBase = windowOn ? WINDOW_SECONDS : (MOTIONS.find((m) => m.id === shapeMove)?.seconds ?? 5)
  const { typeCycles, shapeCycles, seconds } = clip
    ? {
        seconds: clip,
        typeCycles: motion !== 'off' ? Math.max(1, Math.round((clip * typeSpeed) / (MOTIONS.find((m) => m.id === motion)?.seconds ?? 5))) : 1,
        shapeCycles: shapeOn ? Math.max(1, Math.round((clip * shapeSpeed) / shapeBase)) : 1,
      }
    : timing
  // Alongside type or shape motion the effect has to finish on a whole number of cycles per loop,
  // so it takes the nearest speed that does.
  const fxAlone = motion === 'off' && !shapeOn && !clip
  const fxCycles = fxAlone ? 1 : Math.max(1, Math.round((seconds * tune.speed) / FX_SECONDS))
  const fxActual = fxAlone ? tune.speed : (fxCycles * FX_SECONDS) / seconds

  useEffect(() => {
    if (!ts || animating || recording) return
    const raf = requestAnimationFrame(() => setOut(render(ts, type, layers, grid, params, motion, moving ? phase : 0, rest, typeCycles)))
    return () => cancelAnimationFrame(raf)
  }, [ts, type, layers, grid, params, motion, phase, animating, recording, rest, moving, typeCycles, frameTick])

  useEffect(() => {
    if (!ts || !animating) return
    let raf = 0
    const origin = performance.now() - phaseRef.current * seconds * 1000
    const video = photo?.video
    if (video) {
      // The video is the clock: it plays natively, and the loop phase is read from where it is.
      video.currentTime = trim.start + phaseRef.current * clip
      void video.play().catch(() => {})
    }
    const loop = (now: number) => {
      let p = (((now - origin) / 1000 / seconds) % 1 + 1) % 1
      if (video) {
        // Wrap at the trim. A file can also end a little before its stated length, so an ended or
        // stalled clip is sent back to the start and played again.
        if (video.ended || video.currentTime >= trim.start + clip - 0.03 || video.currentTime < trim.start - 0.05) {
          video.currentTime = trim.start
          void video.play().catch(() => {})
        } else if (video.paused) {
          void video.play().catch(() => {})
        }
        p = Math.min(0.9999, Math.max(0, (video.currentTime - trim.start) / clip))
      }
      phaseRef.current = p
      setOut(render(ts, type, layers, grid, params, motion, p, rest, typeCycles))
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      video?.pause()
      setPhase(phaseRef.current)
    }
  }, [ts, type, layers, grid, params, motion, animating, seconds, rest, typeCycles, photo, trim.start, clip])

  // Paused on a video: show the frame at the scrubbed position once the browser has it.
  useEffect(() => {
    const video = photo?.video
    if (!video || animating || recording) return
    video.pause()
    const target = trim.start + phase * clip
    if (Math.abs(video.currentTime - target) < 0.01) return
    const landed = () => setFrameTick((n) => n + 1)
    video.addEventListener('seeked', landed, { once: true })
    video.currentTime = target
    return () => video.removeEventListener('seeked', landed)
  }, [photo, animating, recording, phase, trim.start, clip])

  // Undo. Everything that makes up the artwork is gathered into one snapshot; a change is committed
  // to history once it has settled for a moment, so dragging a slider is one step, not hundreds.
  const snap = { type, layers, grid, params, background, transparent, motion: motionSet, typeSpeed, restBy, photo, trim, gmap, look, cut, place, crop, blob, windowShape, hideType, shapeFill, shapeOpacity: solid(shapeOpacity), shapeGlow: shapeGlow || undefined, extras: extras.length ? extras : undefined, overlay: overlay ?? undefined, photoOpacity: solid(photoOpacity), shapeMotion, shapeSpeed, effect, fxTune, fxSeed, swapTo }
  type Snap = typeof snap
  const sameAs = (a: Snap, b: Snap) => (Object.keys(a) as (keyof Snap)[]).every((k) => a[k] === b[k])
  const history = useRef<{ committed: Snap; undo: Snap[]; redo: Snap[] } | null>(null)
  const [steps, setSteps] = useState({ undo: 0, redo: 0 })
  useEffect(() => {
    const h = (history.current ??= { committed: snap, undo: [], redo: [] })
    if (sameAs(snap, h.committed)) return
    const timer = setTimeout(() => {
      h.undo.push(h.committed)
      if (h.undo.length > 80) h.undo.shift()
      h.redo = []
      h.committed = snap
      setSteps({ undo: h.undo.length, redo: 0 })
    }, 350)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, Object.values(snap))

  const restore = (to: Snap) => {
    const h = history.current
    if (!h) return
    h.committed = to
    apply(to)
    setSteps({ undo: h.undo.length, redo: h.redo.length })
  }
  /** Set every part of the artwork from a snapshot. */
  const apply = (to: Snap) => {
    // The renderer holds the photo's pixels, so it has to be handed the old photo before the frame draws.
    if (to.photo && to.photo !== photo) fx?.setPhoto(to.photo.canvas)
    setType(to.type)
    setParams(to.params)
    setLayers(to.layers)
    setGrid(to.grid)
    setBackground(to.background)
    setTransparent(to.transparent)
    setMotion(to.motion)
    setTypeSpeed(to.typeSpeed)
    setRestBy(to.restBy)
    setPhoto(to.photo)
    setTrim(to.trim)
    setGmap(to.gmap)
    setLook(to.look)
    setCut(to.cut)
    setPlace(to.place)
    setCrop(to.crop)
    setBlob(to.blob)
    setWindowShape(to.windowShape)
    setHideType(to.hideType)
    setShapeFill(to.shapeFill)
    setShapeOpacity(to.shapeOpacity ?? 1)
    setShapeGlow(to.shapeGlow ?? 0)
    setExtras(to.extras ?? [])
    setOverlay(to.overlay ?? null)
    setPhotoOpacity(to.photoOpacity ?? 1)
    setShapeMotion(to.shapeMotion)
    setShapeSpeed(to.shapeSpeed)
    setEffect(to.effect)
    setFxTune(to.fxTune)
    setFxSeed(to.fxSeed)
    setSwapTo(to.swapTo)
  }

  // Saved templates: the whole design except the photo or video, which each person brings themselves.
  // They live in this browser; a file carries them to someone else's.
  type Design = Omit<Snap, 'photo' | 'trim'>
  const [saved, setSaved] = useState<SavedTemplate<Design>[]>(() => loadTemplates<Design>())
  useEffect(() => storeTemplates(saved), [saved])
  const [naming, setNaming] = useState<string | null>(null)
  const designOf = (): Design => {
    const { photo: _p, trim: _t, ...design } = snap
    return design
  }
  // The board the app opens with, kept so a new sketch can start from it again.
  const startDesign = useRef<Design | null>(null)
  if (!startDesign.current) startDesign.current = designOf()
  const saveTemplate = (name: string) => {
    const label = name.trim() || `Template ${saved.length + 1}`
    setSaved([...saved, { id: `${Date.now()}`, name: label, design: designOf() }])
    setNaming(null)
    flash(`Saved “${label}”`)
  }
  const useSaved = (t: SavedTemplate<Design>) => {
    // Older files may miss settings added since; those keep what is on the board now.
    apply({ ...snap, ...UNSET, ...t.design, photo, trim })
    setSelection([])
    setGuides((g) => ({ ...g, safe: g.safe && t.design.type?.board === 'story' }))
  }
  const exportTemplates = () => {
    download('ac-studio-templates.json', new Blob([JSON.stringify({ app: 'amsterdam-ceramics-studio', version: 1, templates: saved }, null, 2)], { type: 'application/json' }))
  }
  const importTemplates = async (file: File | undefined) => {
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      const list: SavedTemplate<Design>[] = Array.isArray(data?.templates) ? data.templates : []
      const fresh = list.filter((t) => t && typeof t.name === 'string' && t.design && Array.isArray(t.design.layers))
      if (!fresh.length) return flash('No templates in that file')
      setSaved([...saved, ...fresh.map((t, i) => ({ ...t, id: `${Date.now()}-${i}` }))])
      flash(`Added ${fresh.length} template${fresh.length === 1 ? '' : 's'}`)
    } catch {
      flash('Could not read that file')
    }
  }
  const undo = () => {
    const h = history.current
    if (!h) return
    // A change still settling has not been committed yet: stepping back means dropping it.
    const target = sameAs(snap, h.committed) ? h.undo.pop() : h.committed
    if (!target) return
    h.redo.push(snap)
    restore(target)
  }
  const redo = () => {
    const h = history.current
    const target = h?.redo.pop()
    if (!h || !target) return
    h.undo.push(h.committed)
    restore(target)
  }
  /** Arrow keys move the selected text on a fixed board, 1 px at a time, 10 with shift. */
  /** Arrow keys move every selected text together. */
  const nudge = (key: string, by: number) => {
    const moving = fixed.w && !none ? (out?.boxes.filter((b) => isChosen(b.id)) ?? []) : []
    if (!moving.length) return false
    const dx = key === 'ArrowLeft' ? -by : key === 'ArrowRight' ? by : 0
    const dy = key === 'ArrowUp' ? -by : key === 'ArrowDown' ? by : 0
    for (const box of moving) moveLayer(box.id, Math.round(box.x + dx), Math.round(box.y + dy))
    return true
  }
  const clear = () => {
    setSelection([])
    setPicked(null)
  }
  /**
   * Single-key shortcuts, as in Figma: ⇧G grid, ⇧S safe area, ⌘A select every text, ⌫ delete the
   * selected texts, T add a text, Space play or pause. Returns true when the key was used.
   */
  const shortcut = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase()
    const mod = e.metaKey || e.ctrlKey
    if (e.shiftKey && !mod && k === 'g' && fixed.w) return setGuides((g) => ({ ...g, grid: !g.grid })), true
    if (e.shiftKey && !mod && k === 's' && story) return setGuides((g) => ({ ...g, safe: !g.safe })), true
    if (mod && !e.shiftKey && k === 'a' && fixed.w) return setSelection(layers.map((l) => l.id)), true
    if ((k === 'backspace' || k === 'delete') && !mod && picked && picked !== 'ground' && picked !== 'image') return deleteShape()
    if ((k === 'backspace' || k === 'delete') && !mod && fixed.w && !none) return deleteLayer(), true
    if (k === 't' && !mod && !e.shiftKey && fixed.w) return addLayer(), true
    // ⌘] and ⌘[ move one step forward or back, across the shape too; with ⌥ all the way to the front or back.
    const fwd = e.code === 'BracketRight' || e.key === ']'
    if (mod && (fwd || e.code === 'BracketLeft' || e.key === '[')) return arrange(fwd ? (e.altKey ? 'front' : 1) : e.altKey ? 'back' : -1)
    // ⌘C and ⌘V carry the selected texts, or the picked shape, into another sketch. ⌘D pastes a copy in place.
    if (mod && !e.shiftKey && k === 'c' && fixed.w) return copy()
    if (mod && !e.shiftKey && k === 'v' && fixed.w) return paste()
    if (mod && !e.shiftKey && k === 'd' && fixed.w && chosen.length) return copy() && paste()
    if (k === ' ' && moving) return setPlaying((p) => !p), true
    // ⌘S writes back to the open sketch, as a document app would; ⇧⌘S always keeps a new one.
    if (k === 's' && mod && e.shiftKey) return saveSketch(), true
    if (k === 's' && mod) return (changed ? updateSketch() : current ? flash(`${current.name} has no changes`) : saveSketch()), true
    if (k === '\\' && mod) return setPanels((p) => (p.left || p.right ? { left: false, right: false } : { left: true, right: true })), true
    return false
  }
  const keys = useRef({ undo, redo, nudge, clear, shortcut, step: (_: number): boolean => false })
  useEffect(() => {
    keys.current = { undo, redo, nudge, clear, shortcut, step: stepSketch }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) {
        keys.current.clear()
        return
      }
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
      if (!typing && keys.current.shortcut(e)) {
        e.preventDefault()
        return
      }
      if (e.key.startsWith('Arrow') && !typing) {
        // With no text picked, ← and → step through the sketches.
        if (keys.current.nudge(e.key, e.shiftKey ? 10 : 1)) e.preventDefault()
        else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && keys.current.step(e.key === 'ArrowRight' ? 1 : -1)) e.preventDefault()
        return
      }
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      // Inside the text box, leave the browser's own text undo alone.
      if (e.target instanceof HTMLTextAreaElement) return
      e.preventDefault()
      if (e.shiftKey) keys.current.redo()
      else keys.current.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A trackpad pinch arrives as a wheel event with ctrl held; left alone it zooms the whole page, which
  // is easy to do by accident and hard to undo inside an app window. The board has its own 100% toggle.
  useEffect(() => {
    const stop = (e: Event) => {
      if (e instanceof WheelEvent && !e.ctrlKey) return
      e.preventDefault()
    }
    window.addEventListener('wheel', stop, { passive: false })
    window.addEventListener('gesturestart', stop)
    return () => {
      window.removeEventListener('wheel', stop)
      window.removeEventListener('gesturestart', stop)
    }
  }, [])

  const flash = useCallback((msg: string) => {
    setNote(msg)
    setTimeout(() => setNote(null), 1800)
  }, [])

  const name = useMemo(() => {
    const slug = (layers[0]?.text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    return `ac-${slug || 'type'}`
  }, [layers])

  const finalFrame = () => (ts ? render(ts, type, layers, grid, params, motion, moving ? phaseRef.current : 0, rest, typeCycles) : null)

  const bg = transparent ? null : background

  // Without WebGL the photo is treated once on the CPU and shown without effects.
  const treated = useMemo(() => (photo && !fx ? gradientMap(photo.canvas, gmap) : null), [photo, fx, gmap])

  /** The shape the photo is cropped to for a given frame, in engine space; null for the full board. */
  const windows = useRef(new WeakMap<Output, { shape: WindowShape; cycles: number; loops: BezierLoop[] }>())
  const cropFor = useCallback(
    (o: Output) => {
      if (crop === 'window') {
        // The photo and the type are both clipped by this outline, so it is worked out once per frame.
        // It is remembered against the settings it was drawn with, so a changed slider redraws it at once.
        let hit = windows.current.get(o)
        if (!hit || hit.shape !== windowShape || hit.cycles !== shapeCycles) {
          hit = { shape: windowShape, cycles: shapeCycles, loops: clayWindow(o.frame, windowShape, (o.phase * shapeCycles) % 1) }
          windows.current.set(o, hit)
        }
        return hit.loops
      }
      if (crop === 'letters') return o.loops
      if (crop === 'blob') return clayFrame(o.frame, o.pad, blob, shapeMove !== 'off' ? { motion: shapeMove, phase: (o.phase * shapeCycles) % 1, rest: shapeRest } : undefined)
      return null
    },
    [crop, blob, windowShape, shapeMove, shapeCycles, shapeRest],
  )
  /** Where the type may show. With a window, the moving layer sits above the type and hides it. */
  const typeClipFor = useCallback(
    (o: Output): TypeClip | null => {
      if (crop !== 'window' && crop !== 'blob') return null
      const loops = cropFor(o)
      // Drifting cover: the type lies on the photo and the patches cover it. Otherwise it lies on the ground and the photo covers it.
      return loops ? { loops, inverse: windowShape.style !== 'cover' } : null
    },
    [crop, windowShape.style, cropFor],
  )

  /** The board without its type for a frame. `bare` gives just the photo, uncropped, for vector exports. */
  // A see-through flat shape is drawn as the colour it makes over the ground, so prints get one flat colour, not transparency.
  const shapeSeen = shapeOpacity < 1 ? mix(shapeFill, background, shapeOpacity) : shapeFill
  // A glowing shape is not part of the backdrop: it is drawn over the text behind it, as vector strokes.
  const glowing = !photo && (crop === 'blob' || crop === 'window') && shapeGlow > 0
  const glowFor = useCallback(
    (o: Output): FlatShape | null => {
      const loops = glowing ? cropFor(o) : null
      return loops ? { loops, fill: shapeFill, glow: shapeGlow * 0.25 * o.frame.w, opacity: shapeOpacity } : null
    },
    [glowing, cropFor, shapeFill, shapeGlow, shapeOpacity],
  )
  // The extra shapes' outlines per frame, remembered like the window's.
  const extraCache = useRef(new WeakMap<Output, Map<ExtraShape, BezierLoop[]>>())
  const underFor = useCallback(
    (o: Output): FlatShape[] => {
      if (!extras.length) return []
      let m = extraCache.current.get(o)
      if (!m) extraCache.current.set(o, (m = new Map()))
      return extras.map((e) => {
        let loops = m!.get(e)
        if (!loops) m!.set(e, (loops = e.blob ? clayFrame(o.frame, o.pad, e.blob) : clayWindow(o.frame, e.form, (o.phase * shapeCycles) % 1)))
        return { loops, fill: (e.opacity ?? 1) < 1 ? mix(e.fill, background, e.opacity!) : e.fill }
      })
    },
    [extras, shapeCycles, background],
  )
  const backdropFor = useCallback(
    (o: Output, density: number, bare = false) => {
      // No photo and no shape: the board is just its ground, which needs no backdrop.
      if (!photo && crop !== 'blob' && crop !== 'window' && !extras.length) return null
      const w = Math.round(o.frame.w * o.frame.scale)
      const h = Math.round(o.frame.h * o.frame.scale)
      const shape = bare ? null : cropFor(o)
      const to = RAMPS.find((r) => r.id === swapTo) ?? RAMPS[0]
      const paint = glowing || (!photo && !shape)
        ? null
        : !photo
        ? (ctx: CanvasRenderingContext2D, cw: number, ch: number) => {
            ctx.fillStyle = shapeSeen
            ctx.fillRect(0, 0, cw, ch)
          }
        : fx
        ? (ctx: CanvasRenderingContext2D, cw: number, ch: number) => {
            // A video hands the renderer whatever frame it is showing right now.
            if (photo.video) fx.setFrame(photo.video)
            return ctx.drawImage(fx.render({ width: cw, height: ch, place, map: gmap, effect: liveEffect, phase: (o.phase * fxCycles) % 1, strength: tune.strength, swapTo: to, seed: fxSeed, cut: look === 'cut' ? cut : null }), 0, 0, cw, ch)
          }
        : treated
          ? coverPainter(treated, place)
          : null
      return composeBackdrop(w * density, h * density, w, background, paint, { clip: shape ? pathData(shape, o.frame) : undefined, bare, opacity: photo ? photoOpacity : 1, under: underFor(o).map((u) => ({ d: pathData(u.loops, o.frame), fill: u.fill })) })
    },
    [underFor, extras.length, glowing, photoOpacity, photo, fx, treated, gmap, look, cut, liveEffect, swapTo, fxSeed, fxCycles, tune.strength, place, background, cropFor, crop, shapeSeen],
  )
  const backdrop = useMemo(() => (out ? backdropFor(out, 1) : null), [out, backdropFor])
  // A hidden top layer is left off the board and out of every export, as in Figma.
  const overlaySrc = overlay && !overlay.hidden ? (/^(data:|https?:)/.test(overlay.src) ? overlay.src : `${import.meta.env.BASE_URL}${overlay.src}`) : null
  const [overlayImg, setOverlayImg] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    setOverlayImg(null)
    if (!overlaySrc) return
    const img = new Image()
    img.onload = () => setOverlayImg(img)
    img.src = overlaySrc
  }, [overlaySrc])
  /** The top layer goes over each exported frame, stretched to the board. */
  const drawOverlay = (ctx: CanvasRenderingContext2D) => {
    if (overlayImg) ctx.drawImage(overlayImg, 0, 0, ctx.canvas.width, ctx.canvas.height)
  }
  const typeHide = useMemo(() => {
    const clip = out ? typeClipFor(out) : null
    return out && clip ? clipData(clip, out.frame) : null
  }, [out, typeClipFor])
  const typeShow = useMemo(() => {
    const clip = out && !photo && (shapeOpacity < 1 || layers.some((l) => l.inside)) ? typeClipFor(out) : null
    return out && clip ? clipData({ ...clip, inverse: !clip.inverse }, out.frame) : null
  }, [out, typeClipFor, photo, shapeOpacity, layers])
  // Inside the letters, the photo is the fill, so the type has no colour of its own.
  const lettersOnly = !!photo && crop === 'letters'
  // Where there is a shape, each text sits in front of it or behind it. Older designs had one switch for the moving window.
  const hasShape = crop === 'window' || crop === 'blob'
  const isBehind = (l: TextLayer) => hasShape && (l.behind ?? (crop === 'window' && hideType))
  const editLayer = editing !== null && fixed.w ? layers.find((l) => l.id === editing) : undefined
  const editEdit: TextEdit | null =
    editLayer && ts
      ? {
          id: editLayer.id,
          text: editLayer.text,
          fontSize: editLayer.fontSize,
          lineHeight: editLayer.style === 'plain' ? editLayer.lineHeight : (editLayer.clayLeading ?? BRAND_TYPE.lineHeight),
          tracking: editLayer.style === 'plain' ? PLAIN_TYPE.tracking : BRAND_TYPE.tracking,
          align: editLayer.align,
          wrap: !!editLayer.box,
          extent: (ts.font.ascender - ts.font.descender) / ts.font.unitsPerEm,
        }
      : null
  const stageExtras = useMemo(() => (out ? underFor(out).map((u, i) => ({ id: extras[i].id, d: pathData(u.loops, out.frame) })) : []), [out, underFor, extras])
  const stageShape = useMemo(() => {
    const loops = out && hasShape ? cropFor(out) : null
    return out && loops ? pathData(loops, out.frame) : null
  }, [out, cropFor, hasShape])
  const textOf = (o: Output) =>
    lettersOnly
      ? []
      : o.paints.map((p) => {
          const l = layers.find((x) => x.id === p.id)
          const glow = l?.style === 'clay' && l.glow ? (l.glow * 0.12 * l.fontSize) / o.frame.scale : undefined
          return { ...paintOf(p), glow }
        })
  const paintOf = (p: Output['paints'][number]) => {
    const behind = isBehind(layers.find((l) => l.id === p.id) ?? layers[0])
    const opacity = layers.find((l) => l.id === p.id)?.opacity ?? 1
    // Seen through the shape, a faded text is first mixed with the ground, then the shape goes over it.
    const inside = hasShape && !photo ? layers.find((l) => l.id === p.id)?.inside : undefined
    // A colour inside the shape wins over arrange: outside the shape the text keeps its colour, inside it turns.
    // Under a glow nothing is hidden or recoloured: the shape is clear in the middle and the glow lies over the text.
    if (glowing) return { ...p, behind: false, under: behind || !!inside, opacity: opacity < 1 ? opacity : undefined }
    if (inside) return { ...p, behind: true, through: inside, opacity: opacity < 1 ? opacity : undefined }
    const through = behind && !photo && shapeOpacity < 1 ? mix(shapeFill, opacity < 1 ? mix(p.fill, background, opacity) : p.fill, shapeOpacity) : undefined
    return { ...p, behind, through, opacity: opacity < 1 ? opacity : undefined }
  }

  // Sketches: layouts saved while exploring, kept side by side so a direction can be picked later.
  // Like templates they carry the design but not the photo; each keeps a small picture of how it looked.
  const [sketches, setSketches] = useState<Sketch<Design>[]>(() => loadList<Sketch<Design>>(SKETCH_KEY))
  // The studio's published sketches, the designs only (no photos, no pictures of them), join the list when they are new to
  // this browser. Each is offered once: one deleted here is remembered and stays gone.
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}sketches.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((f: { sketches?: Sketch<Design>[] } | null) => {
        if (!f?.sketches?.length) return
        const seen = new Set(loadList<string>(SEEN_KEY))
        const fresh = f.sketches.filter((s) => !seen.has(s.id))
        storeList(SEEN_KEY, [...new Set([...seen, ...f.sketches.map((s) => s.id)])])
        if (fresh.length) setSketches((all) => [...all, ...fresh.filter((s) => !all.some((a) => a.id === s.id))])
      })
      .catch(() => {})
  }, [])
  useEffect(() => storeList(SKETCH_KEY, sketches), [sketches])
  const [openSketch, setOpenSketch] = useState<string | null>(null)
  const [compare, setCompare] = useState(false)
  // A sketch opened without a picture (one added from a file) gets one once its board has drawn.
  const [needsThumb, setNeedsThumb] = useState<string | null>(null)
  const thumbOf = (o: Output) => {
    const w = Math.round(o.frame.w * o.frame.scale)
    const h = Math.round(o.frame.h * o.frame.scale)
    const full = document.createElement('canvas')
    full.width = w
    full.height = h
    drawToCanvas(full.getContext('2d')!, textOf(o), o.frame, background, backdrop, typeClipFor(o), glowFor(o))
    const k = 480 / Math.max(w, h)
    const small = document.createElement('canvas')
    small.width = Math.round(w * k)
    small.height = Math.round(h * k)
    const ctx = small.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(full, 0, 0, small.width, small.height)
    return small.toDataURL('image/jpeg', 0.85)
  }
  const saveSketch = () => {
    if (!out) return
    const n = sketches.reduce((m, x) => Math.max(m, Number(x.name.replace(/\D/g, '')) || 0), 0) + 1
    const sketch = { id: `${Date.now()}`, name: `Sketch ${n}`, design: designOf(), thumb: thumbOf(out), media: mediaKey(photo?.file) }
    keepMedia(sketch.id)
    setSketches([...sketches, sketch])
    setOpenSketch(sketch.id)
    flash(`Saved ${sketch.name}`)
  }
  // The open sketch has changes until they are written back to it.
  const current = sketches.find((x) => x.id === openSketch) ?? null
  // A sketch from before photos were kept is measured against the photo that was on the board when it was opened.
  const [openedWith, setOpenedWith] = useState<string | null>(null)
  // Full opacity is stored as unset, so a sketch saved with 1 still counts as unchanged.
  const changed = !!current && (!same(designOf(), { ...current.design, shapeOpacity: solid(current.design.shapeOpacity ?? 1), photoOpacity: solid(current.design.photoOpacity ?? 1) }) || (current.media === undefined ? openedWith : current.media) !== mediaKey(photo?.file))
  /** Stores the board's photo or video against a sketch, or clears it when the board has none. */
  const keepMedia = (id: string) => {
    const job = photo?.file ? putMedia(id, { file: photo.file, trim: photo.video ? trim : undefined }) : dropMedia(id)
    job.catch(() => flash('This browser could not keep the photo with the sketch'))
  }
  const updateSketch = () => {
    if (!out || !current) return
    const design = designOf()
    const thumb = thumbOf(out)
    keepMedia(current.id)
    setSketches((all) => all.map((x) => (x.id === current.id ? { ...x, design, thumb, media: mediaKey(photo?.file) } : x)))
    flash(`Updated ${current.name}`)
  }
  /** Lets go of the open sketch and starts again from the board the app opens with. Undo brings the last board back. */
  const newSketch = () => {
    if (changed && current && !window.confirm(`${current.name} has changes that are not saved. Start a new sketch anyway?`)) return
    photo?.video?.pause()
    apply({ ...snap, ...UNSET, ...startDesign.current!, photo: null })
    setOpenedWith(null)
    clear()
    setOpenSketch(null)
    setCompare(false)
    flash('New sketch. Save it to keep it')
  }
  const showSketch = async (x: Sketch<Design>) => {
    // Each sketch brings back its own photo or video, or clears the board if it had none. Older sketches leave it alone.
    let next = photo
    let nextTrim = trim
    if (x.media === null) next = null
    else if (x.media && x.media !== mediaKey(photo?.file)) {
      const kept = await getMedia(x.id).catch(() => null)
      const read = kept ? await readMedia(kept.file).catch(() => null) : null
      if (read) {
        next = read
        nextTrim = kept?.trim ?? (read.duration ? { start: 0, end: read.duration } : trim)
      } else flash(`The photo for ${x.name} is no longer in this browser`)
    }
    if (next !== photo) {
      photo?.video?.pause()
      if (next?.video) setPlaying(true)
    }
    apply({ ...snap, ...UNSET, ...x.design, photo: next, trim: nextTrim })
    setOpenedWith(mediaKey(next?.file))
    setSelection([])
    setGuides((g) => ({ ...g, safe: g.safe && x.design.type?.board === 'story' }))
    setOpenSketch(x.id)
    setCompare(false)
    if (!x.thumb) setNeedsThumb(x.id)
  }
  /** Opens the next or previous sketch, round the end of the list. */
  const stepSketch = (by: number) => {
    if (!sketches.length) return false
    const at = sketches.findIndex((x) => x.id === openSketch)
    const next = sketches[at < 0 ? (by > 0 ? 0 : sketches.length - 1) : (at + by + sketches.length) % sketches.length]
    void showSketch(next)
    document.querySelector(`[data-sketch="${next.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return true
  }
  // A moving board redraws every frame, so the picture is taken from whatever is showing once it has settled.
  // It is only taken if the board still shows that sketch, so a quick click elsewhere cannot give it the wrong picture.
  const snapThumb = useRef<(id: string) => string | null>(() => null)
  snapThumb.current = (id) => {
    const x = sketches.find((y) => y.id === id)
    return out && x && same(designOf(), x.design) ? thumbOf(out) : null
  }
  // Keeps trying while the open sketch has no picture: once the board has settled and still matches the sketch, it is taken.
  const lacksThumb = !!current && !current.thumb && !changed && !!out
  useEffect(() => {
    const id = needsThumb ?? (lacksThumb ? openSketch : null)
    if (!id) return
    const timer = setTimeout(() => {
      const thumb = snapThumb.current(id)
      if (thumb) {
        setSketches((all) => all.map((x) => (x.id === id ? { ...x, thumb } : x)))
        setNeedsThumb(null)
      }
    }, 800)
    return () => clearTimeout(timer)
  }, [needsThumb, lacksThumb, openSketch])
  const exportSketches = () => {
    download('ac-studio-sketches.json', new Blob([JSON.stringify({ app: 'amsterdam-ceramics-studio', version: 1, sketches: sketches.map(({ thumb: _t, media: _m, ...x }) => x) }, null, 2)], { type: 'application/json' }))
  }
  const importSketches = async (file: File | undefined) => {
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      const list: Sketch<Design>[] = Array.isArray(data?.sketches) ? data.sketches : []
      const fresh = list.filter((x) => x && typeof x.name === 'string' && x.design && Array.isArray(x.design.layers))
      if (!fresh.length) return flash('No sketches in that file')
      setSketches([...sketches, ...fresh.map((x, i) => ({ ...x, id: `${Date.now()}-${i}` }))])
      setCompare(true)
      flash(`Added ${fresh.length} sketch${fresh.length === 1 ? '' : 'es'}`)
    } catch {
      flash('Could not read that file')
    }
  }

  /** Reads a photo or video file into what the board shows, without touching anything else. */
  const readMedia = async (file: File) => {
    if (file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(file.name)) {
      if (!fx) throw new Error('Video needs WebGL, which this browser does not have')
      const { video, still, duration } = await loadVideo(file)
      return { canvas: still, name: file.name, video, file, duration }
    }
    return { canvas: await loadPhoto(file), name: file.name, file }
  }
  const addPhoto = async (file: File | undefined) => {
    if (!file) return
    if (file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(file.name)) {
      if (!fx) return flash('Video needs WebGL, which this browser does not have')
      try {
        photo?.video?.pause()
        const { video, still, duration } = await loadVideo(file)
        fx.setPhoto(still)
        setPhoto({ canvas: still, name: file.name, video, file, duration })
        setTrim({ start: 0, end: duration })
        setPlace({ zoom: 1, x: 0, y: 0 })
        phaseRef.current = 0
        setPhase(0)
        setPlaying(true)
      } catch (e) {
        flash((e as Error).message)
      }
      return
    }
    if (!file.type.startsWith('image/')) return flash('That file is not a photo or a video')
    try {
      photo?.video?.pause()
      const canvas = await loadPhoto(file)
      // Hand the photo to the renderer before the first frame asks for it.
      fx?.setPhoto(canvas)
      setPhoto({ canvas, name: file.name, file })
      setPlace({ zoom: 1, x: 0, y: 0 })
    } catch {
      flash('Could not read that image')
    }
  }

  const exportAs = async (kind: 'svg' | 'png' | 'pdf' | 'copy') => {
    const o = finalFrame()
    if (!o) return
    try {
      // With a photo, vector formats carry it as one embedded picture under the type; crop and type stay vector.
      const shape = cropFor(o) ?? undefined
      const hide = typeClipFor(o) ?? undefined
      // Without a photo the shape is a flat colour, which vector formats carry as a plain filled path.
      const flat = glowFor(o) ?? (!photo && shape && crop !== 'letters' ? { loops: shape, fill: shapeSeen } : undefined)
      const picture = kind === 'png' || !photo ? null : backdropFor(o, 2, true)
      const jpeg = picture ? await canvasBlob(picture, 'image/jpeg', 0.92) : null
      const image = jpeg && (kind === 'svg' || kind === 'copy') ? { href: await dataUrl(jpeg), clip: shape, opacity: photoOpacity } : undefined
      // The top layer goes into vector files as an embedded picture over everything.
      const top = async (doc: string) => {
        if (!overlaySrc) return doc
        const href = overlaySrc.startsWith('data:') ? overlaySrc : await dataUrl(await (await fetch(overlaySrc)).blob())
        const w = Math.round(o.frame.w * o.frame.scale)
        const h = Math.round(o.frame.h * o.frame.scale)
        return doc.replace(/<\/svg>\s*$/, `<image href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none"/></svg>`)
      }
      if (kind === 'svg') download(`${name}.svg`, overlay ? new Blob([await top(svgDocument(textOf(o), o.frame, bg, image, hide, flat, underFor(o)))], { type: 'image/svg+xml' }) : svgBlob(textOf(o), o.frame, bg, image, hide, flat, underFor(o)))
      if (kind === 'pdf') {
        const page = jpeg && picture ? { jpeg: new Uint8Array(await jpeg.arrayBuffer()), width: picture.width, height: picture.height, clip: shape, opacity: photoOpacity } : undefined
        download(`${name}.pdf`, pdfBlob(textOf(o), o.frame, bg, page, hide, flat, underFor(o)))
        if (overlay) return flash('PDF saved without the top layer: print files come from Figma')
      }
      if (kind === 'png') {
        if (overlayImg) {
          const c = document.createElement('canvas')
          c.width = Math.ceil(o.frame.w * o.frame.scale * 2)
          c.height = Math.ceil(o.frame.h * o.frame.scale * 2)
          const ctx = c.getContext('2d')!
          ctx.scale(2, 2)
          drawToCanvas(ctx, textOf(o), o.frame, bg, backdropFor(o, 2), hide, glowFor(o))
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          drawOverlay(ctx)
          download(`${name}.png`, await canvasBlob(c, 'image/png'))
        } else download(`${name}.png`, await pngBlob(textOf(o), o.frame, bg, 2, backdropFor(o, 2), hide, glowFor(o)))
      }
      if (kind === 'copy') {
        await navigator.clipboard.writeText(await top(svgDocument(textOf(o), o.frame, bg, image, hide, flat, underFor(o))))
        flash('SVG copied')
        return
      }
      flash(`${kind.toUpperCase()} saved`)
    } catch (e) {
      flash(`Export failed: ${(e as Error).message}`)
    }
  }

  const audioGraph = useRef<{ audio: AudioContext; dest: MediaStreamAudioDestinationNode; video: HTMLVideoElement } | null>(null)
  const record = async () => {
    if (!ts || !moving || recording) return
    if (canEncode()) return encode()
    const mime = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
    if (!mime) return flash('This browser cannot record video')
    setRecording(true)
    const first = render(ts, type, layers, grid, params, motion, 0, rest, typeCycles)
    const canvas = document.createElement('canvas')
    // One video pixel per board pixel, so a 1080 × 1920 board is a 1080 × 1920 file. Video encoders need even sizes.
    canvas.width = Math.round((first.frame.w * first.frame.scale) / 2) * 2
    canvas.height = Math.round((first.frame.h * first.frame.scale) / 2) * 2
    const ctx = canvas.getContext('2d')!
    const density = canvas.width / Math.round(first.frame.w * first.frame.scale)
    const count = Number(loops)
    const video = photo?.video
    const stream = canvas.captureStream(60)
    if (video && keepSound) {
      // The clip's sound is routed into the recording only, so nothing plays out loud while it records.
      const graph = (audioGraph.current ??= (() => {
        const audio = new AudioContext()
        const dest = audio.createMediaStreamDestination()
        audio.createMediaElementSource(video).connect(dest)
        return { audio, dest, video }
      })())
      if (graph.video === video) {
        void graph.audio.resume()
        video.muted = false
        for (const t of graph.dest.stream.getAudioTracks()) stream.addTrack(t)
      }
    }
    if (video) {
      video.currentTime = trim.start
      await new Promise((r) => video.addEventListener('seeked', r, { once: true }))
      void video.play().catch(() => {})
    }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 })
    const chunks: Blob[] = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.onstop = () => {
      if (video) {
        video.pause()
        video.muted = true
      }
      download(`${name}-${motion !== 'off' ? motion : windowOn ? windowShape.style : shapeMove !== 'off' ? shapeMove : effect}.${mime.includes('mp4') ? 'mp4' : 'webm'}`, new Blob(chunks, { type: mime }))
      setRecording(false)
      flash('Video saved')
    }
    const start = performance.now()
    const step = (now: number) => {
      const t = (now - start) / 1000 / seconds
      let p = t >= count ? 0.9999 : t % 1
      if (video) {
        // The clip keeps the time: wrap it at the trim, and read the phase from where it is.
        if (video.ended || video.currentTime >= trim.start + clip - 0.03) {
          video.currentTime = trim.start
          void video.play().catch(() => {})
        }
        p = t >= count ? 0.9999 : Math.min(0.9999, Math.max(0, (video.currentTime - trim.start) / clip))
      }
      // The last frame sits just short of the seam, so the file itself also repeats cleanly.
      const o = render(ts, type, layers, grid, params, motion, p, rest, typeCycles)
      drawToCanvas(ctx, textOf(o), o.frame, background, backdropFor(o, density), typeClipFor(o), glowFor(o))
      drawOverlay(ctx)
      setOut(o)
      if (t < count) requestAnimationFrame(step)
      else rec.stop()
    }
    drawToCanvas(ctx, textOf(first), first.frame, background, backdropFor(first, density), typeClipFor(first), glowFor(first))
    drawOverlay(ctx)
    rec.start()
    requestAnimationFrame(step)
  }

  /** Renders the loop frame by frame at a steady rate, seeking the clip to each frame's time, and encodes it as MP4. */
  const encode = async () => {
    if (!ts) return
    setRecording(true)
    setProgress(0)
    const first = render(ts, type, layers, grid, params, motion, 0, rest, typeCycles)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round((first.frame.w * first.frame.scale) / 2) * 2
    canvas.height = Math.round((first.frame.h * first.frame.scale) / 2) * 2
    const ctx = canvas.getContext('2d')!
    const density = canvas.width / Math.round(first.frame.w * first.frame.scale)
    const fps = 30
    const total = Number(loops) * seconds
    const frames = Math.round(total * fps)
    const video = photo?.video
    video?.pause()
    const seek = (v: HTMLVideoElement, at: number) =>
      new Promise<void>((done) => {
        if (Math.abs(v.currentTime - at) < 0.001 && v.readyState >= 2) return done()
        v.addEventListener('seeked', () => done(), { once: true })
        v.currentTime = at
      })
    try {
      const sound = video && keepSound && photo?.file ? await loopedSound(photo.file, trim.start, clip, total) : null
      const blob = await encodeMp4({
        canvas,
        fps,
        frames,
        sound,
        onProgress: (f) => setProgress(f),
        draw: async (i) => {
          const p = ((i / fps) / seconds) % 1
          if (video) await seek(video, trim.start + p * clip)
          const o = render(ts, type, layers, grid, params, motion, p, rest, typeCycles)
          drawToCanvas(ctx, textOf(o), o.frame, background, backdropFor(o, density), typeClipFor(o), glowFor(o))
          drawOverlay(ctx)
          // The board follows along every few frames, without slowing the render down.
          if (i % 6 === 0) setOut(o)
        },
      })
      download(`${name}-${motion !== 'off' ? motion : windowOn ? windowShape.style : shapeMove !== 'off' ? shapeMove : effect}.mp4`, blob)
      flash('Video saved')
    } catch (e) {
      flash(`Export failed: ${(e as Error).message}`)
    } finally {
      setRecording(false)
    }
  }

  const placeLayer = (where: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    const box = out?.boxes.find((b) => b.id === layer.id)
    if (!box || !fixed.w) return
    // A turned text is placed by the upright box around it.
    const o = outer(box)
    const x = where === 'left' ? grid.side : where === 'center' ? (fixed.w - o.w) / 2 : where === 'right' ? fixed.w - grid.side - o.w : o.x
    const y = where === 'top' ? grid.top : where === 'middle' ? (fixed.h - o.h) / 2 : where === 'bottom' ? fixed.h - grid.top - o.h : o.y
    moveLayer(layer.id, Math.round(box.x + x - o.x), Math.round(box.y + y - o.y))
  }
  // What the board shows and snaps to while placing text: board edges and middle always, the grid and the reel's safe lines when shown.
  const story = type.board === 'story'
  const lines = useMemo(() => (fixed.w ? gridLines(fixed.w, fixed.h, grid) : null), [fixed.w, fixed.h, grid])
  const snaps = useMemo(() => {
    if (!fixed.w || !lines) return { x: [], y: [] }
    const x = [0, fixed.w / 2, fixed.w]
    const y = [0, fixed.h / 2, fixed.h]
    if (guides.grid) {
      x.push(...lines.cols.flat())
      y.push(...lines.rows.flat())
    }
    if (guides.safe && story) {
      y.push(FEED_CROP.top + FEED_CROP.inset, FEED_CROP.bottom - FEED_CROP.inset)
      for (const f of SAFE_FRAMES) {
        y.push(f.y, f.y + f.h)
        if (f.x + f.w < fixed.w) x.push(f.x + f.w)
      }
    }
    return { x, y }
  }, [fixed.w, fixed.h, lines, guides, story])
  const setP = (key: keyof OrganicParams, v: number) => setParams((p) => ({ ...p, [key]: v }))
  const setT = <K extends keyof Type>(key: K, v: Type[K]) => setType((t) => ({ ...t, [key]: v }))
  const activePreset = PRESETS.find((pr) => ORGANIC.every((o) => Math.abs(pr.params[o.key] - params[o.key]) < 0.005))?.id

  /** Drag a row up or down its group to change the order; a line shows where it will land. */
  const dragProps = (kind: 'text' | 'extra', id: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      setDrag({ kind, id })
    },
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!drag || drag.kind !== kind) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      const after = e.clientY > r.top + r.height / 2
      if (dropMark?.id !== id || dropMark.after !== after) setDropMark({ id, after })
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      if (drag && dropMark) dropAt(kind, drag.id, dropMark.id, dropMark.after)
      setDrag(null)
      setDropMark(null)
    },
    onDragEnd: () => {
      setDrag(null)
      setDropMark(null)
    },
  })
  const markOf = (kind: 'text' | 'extra', id: number) => (drag?.kind === kind && dropMark?.id === id && drag.id !== id ? (dropMark.after ? ' drop-after' : ' drop-before') : '')
  // The layers list, as in Figma: everything on the board, top first. Picking a row opens that layer's card.
  const textRow = (l: TextLayer) => (
    <button key={l.id} type="button" role="option" aria-selected={!picked && isChosen(l.id) && !none} className={`layer ${!picked && isChosen(l.id) && !none ? 'on' : ''}${markOf('text', l.id)}`} onClick={(e) => pick(l.id, e.shiftKey || e.metaKey || e.ctrlKey)} {...dragProps('text', l.id)}>
      <span className="layer-name">{l.text.split('\n')[0].trim() || 'Empty'}</span>
      <span className="layer-kind">
        {l.style === 'clay' ? 'Clay' : 'Plain'}
        {isBehind(l) ? ', behind' : ''}
      </span>
    </button>
  )
  const layerRow = (kind: Exclude<Picked, null>, label: string, note: string, extra?: number) => (
    <button key={kind} type="button" role="option" aria-selected={picked === kind} className={`layer ${picked === kind ? 'on' : ''}${extra !== undefined ? markOf('extra', extra) : ''}`} onClick={() => pickLayer(kind)} {...(extra !== undefined ? dragProps('extra', extra) : {})}>
      <span className="layer-name">{label}</span>
      <span className="layer-kind">{note}</span>
    </button>
  )
  const shown = fixed.w ? [...layers].reverse() : layers.slice(0, 1)
  const layersCard = (
    <Section title="Layers" shown={layersOpen} onToggle={setLayersOpen} summary={`${fixed.w ? layers.length : 1} ${fixed.w && layers.length !== 1 ? 'texts' : 'text'}${(n => (n ? `, ${n} shape${n > 1 ? 's' : ''}` : ''))((hasShape && !photo ? 1 : 0) + extras.length)}${photo ? ', photo' : ''}${overlay ? ', top layer' : ''}`}>
      <div className="layers" role="listbox" aria-multiselectable="true" aria-label="Layers" title="Shift or ⌘ click to select more than one text">
        {/* Grouped by kind, each group front to back. A text behind the shape says so. */}
        {overlay && <div className="layer-group">Top layer</div>}
        {overlay && (
          <div role="option" tabIndex={0} aria-selected={picked === 'overlay'} className={`layer ${picked === 'overlay' ? 'on' : ''}${overlay.hidden ? ' off' : ''}`} title="A finished layout from Figma over everything" onClick={() => pickLayer('overlay')} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), pickLayer('overlay'))}>
            <span className="layer-name">{overlay.name}</span>
            <span className="layer-kind">Figma</span>
            <span onClick={(e) => e.stopPropagation()}>
              <IconButton label={overlay.hidden ? 'Show the top layer' : 'Hide the top layer'} onClick={() => setOverlay({ ...overlay, hidden: !overlay.hidden || undefined })}>
                {overlay.hidden ? <EyeOff /> : <Eye />}
              </IconButton>
            </span>
          </div>
        )}
        {layers.length > 0 && <div className="layer-group">Texts</div>}
        {[...shown.filter((l) => !isBehind(l)), ...shown.filter(isBehind)].map(textRow)}
        {((hasShape && !photo) || extras.length > 0) && <div className="layer-group">Shapes</div>}
        {hasShape && !photo && layerRow('shape', 'Shape', LAYOUTS.find((l) => l.id === crop)?.label ?? '')}
        {[...extras].reverse().map((e) => layerRow(`extra-${e.id}`, `Shape ${extras.indexOf(e) + 2}`, e.blob ? 'Clay shape' : e.form.style === 'roam' ? 'Roaming shape' : (WINDOW_STYLES.find((w) => w.id === e.form.style)?.label ?? ''), e.id))}
        {photo && <div className="layer-group">Photo</div>}
        {photo && layerRow('image', photo.video ? 'Video' : 'Photo', LAYOUTS.find((l) => l.id === crop)?.label ?? '')}
        {fixed.w > 0 && (
          <div className="list-bar">
            <IconButton label="Add text (T)" onClick={addLayer}>
              <Plus />
            </IconButton>
            <IconButton
              label={picked === 'overlay' ? 'Delete the top layer (⌫)' : picked === 'shape' || picked?.startsWith('extra-') ? 'Delete this shape (⌫)' : many ? 'Delete the selected texts (⌫)' : 'Delete this text (⌫)'}
              onClick={() => deleteShape() || deleteLayer()}
              disabled={picked === 'overlay' || picked === 'shape' || picked?.startsWith('extra-') ? false : none || !!picked}
            >
              <Minus />
            </IconButton>
            <IconButton label="Bring forward (⌘])" onClick={() => arrange(1)} disabled={!(typeof picked === 'string' && picked.startsWith('extra-') && extras.length > 1) && (!!picked || none || layers.length < 2)}>
              <Forward />
            </IconButton>
            <IconButton label="Send backward (⌘[)" onClick={() => arrange(-1)} disabled={!(typeof picked === 'string' && picked.startsWith('extra-') && extras.length > 1) && (!!picked || none || layers.length < 2)}>
              <Backward />
            </IconButton>
            <button type="button" className="link" title="⌘A" onClick={() => {
                pick(layers[0].id, false)
                setSelection(layers.map((l) => l.id))
              }} disabled={chosen.length === layers.length}>
              Select All
            </button>
          </div>
        )}
      </div>
    </Section>
  )

  // The colours card: every colour on the board in one place, as Figma's selection colours and Canva's palettes do.
  const shapeShown = !photo && (crop === 'blob' || crop === 'window')
  const textColours = [...new Set((fixed.w ? layers : layers.slice(0, 1)).map((l) => l.fill))]
  const pickCombo = (c: (typeof COMBOS)[number]) => {
    setBackground(c.ground)
    setShapeFill(c.shape)
    setExtras((all) => all.map((e, n) => ({ ...e, fill: moreColour(c, n) })))
    setLayers((all) => all.map((l) => ({ ...l, fill: c.text })))
  }
  const shownPhase = animating ? (out?.phase ?? 0) : phase
  const size = out ? `${Math.round(out.frame.w * out.frame.scale)} × ${Math.round(out.frame.h * out.frame.scale)}` : ''

  return (
    <div className={`app ${panels.left ? '' : 'no-left'} ${panels.right ? '' : 'no-right'}`}>
      <header className="topbar">
        <div className="brand">
          <img className="brand-icon" src={`${import.meta.env.BASE_URL}apple-touch-icon.png`} alt="" width={30} height={30} />
          <span className="brand-name">
            Amsterdam Ceramics <span className="brand-tool">Studio</span>
          </span>
        </div>
        <div className="view-toggles">
          <IconButton label={`${panels.left ? 'Hide' : 'Show'} the left panel (⌘\\ hides both)`} onClick={() => setPanels({ ...panels, left: !panels.left })}>
            <SidebarLeft />
          </IconButton>
          <span className="divider" aria-hidden="true" />
          <IconButton label="Undo (⌘Z)" onClick={undo} disabled={steps.undo === 0}>
            <UndoIcon />
          </IconButton>
          <IconButton label="Redo (⇧⌘Z)" onClick={redo} disabled={steps.redo === 0}>
            <RedoIcon />
          </IconButton>
          <span className="divider" aria-hidden="true" />
          <Toggle on={view.actualSize} onChange={(v) => setView({ ...view, actualSize: v })} title="Show the board at its real pixel size">Actual size</Toggle>
          {fixed.w > 0 && (
            <>
              <span className="divider" aria-hidden="true" />
              <Toggle on={guides.grid} onChange={(v) => setGuides({ ...guides, grid: v })} title="Grid (⇧G)">Grid</Toggle>
              {story && <Toggle on={guides.safe} onChange={(v) => setGuides({ ...guides, safe: v })} title="Safe area (⇧S)">Safe area</Toggle>}
            </>
          )}
          <span className="divider" aria-hidden="true" />
          <IconButton label={`${panels.right ? 'Hide' : 'Show'} the right panel (⌘\\ hides both)`} onClick={() => setPanels({ ...panels, right: !panels.right })}>
            <SidebarRight />
          </IconButton>
        </div>
        <div className="exports">
          {moving && (
            <button type="button" className="btn" onClick={record} disabled={recording}>
              {recording ? `Rendering ${Math.round(progress * 100)}%` : `Video ${secs(Number(loops) * seconds)} s`}
            </button>
          )}
          <button type="button" className="btn" onClick={() => exportAs('copy')}>Copy SVG</button>
          <button type="button" className="btn" onClick={() => exportAs('png')}>PNG</button>
          <button type="button" className="btn" onClick={() => exportAs('pdf')}>PDF</button>
          <button type="button" className="btn primary" onClick={() => exportAs('svg')}>Export SVG</button>
        </div>
      </header>

      {panels.left && (
      <aside className="panel left">
        <Panel open={leftOpen} setOpen={setLeftOpen}>
        <Section title="Templates" summary={saved.length ? `${TEMPLATES.length + saved.length} templates` : TEMPLATES[0].label}>
          <div className="chips">
            {TEMPLATES.map((t) => (
              <button key={t.id} type="button" className="chip" title={t.title} onClick={() => applyTemplate(t)}>
                {t.label}
              </button>
            ))}
            {saved.map((t) => (
              <span key={t.id} className="chip saved">
                <button type="button" className="saved-use" title="Use this template; your photo or video stays" onClick={() => useSaved(t)}>
                  {t.name}
                </button>
                <button type="button" className="saved-remove" aria-label={`Remove ${t.name}`} title="Remove from this browser" onClick={() => setSaved(saved.filter((x) => x.id !== t.id))}>
                  ×
                </button>
              </span>
            ))}
          </div>
          {naming !== null ? (
            <form
              className="name-row"
              onSubmit={(e) => {
                e.preventDefault()
                saveTemplate(naming)
              }}
            >
              <input className="name-input" autoFocus value={naming} placeholder="Name" aria-label="Template name" onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} />
              <button type="submit" className="btn">Save</button>
            </form>
          ) : (
            <button type="button" className="btn" title="Saves the text, colours, layout and motion. The photo or video stays out: whoever uses the template brings their own" onClick={() => setNaming('')}>
              Save as template
            </button>
          )}
          <div className="actions template-files">
            {saved.length > 0 && (
              <button type="button" className="link" onClick={exportTemplates} title="Saved templates live in this browser only. Export them as one file to send to the team">
                Export…
              </button>
            )}
            <label className="link file-link" title="Add templates from a file someone sent you">
              <input type="file" accept="application/json,.json" onChange={(e) => importTemplates(e.target.files?.[0])} />
              Import…
            </label>
          </div>
        </Section>
        <Section
          title="Artboard"
          summary={fixed.w ? `${BOARDS.find((b) => b.id === type.board)?.label} · ${grid.columns} × ${grid.rows} grid` : 'Fit'}
        >
          <BoardPicker value={type.board} onChange={(v) => setT('board', v)} />
          <div className="field" title="A finished layout from Figma, exported as SVG or PNG with the frame's fill off, laid over everything. Where it is clear, the shapes move underneath">
            <span className="field-label">Top layer</span>
            {overlay ? (
              <>
                <span className="photo-name" title={overlay.name}>{overlay.name}</span>
                <IconButton label="Remove the top layer" onClick={() => setOverlay(null)}>
                  <Minus />
                </IconButton>
              </>
            ) : (
              <label className="btn">
                Place SVG or PNG
                <input
                  type="file"
                  accept="image/svg+xml,image/png"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) setOverlay({ src: await dataUrl(f), name: f.name })
                  }}
                />
              </label>
            )}
          </div>
          {fixed.w > 0 && (
            <>
              <div className="subhead">
                <h3>Grid</h3>
                <Reset onClick={() => setGrid(DEFAULT_GRID)} />
              </div>
              <label className="check" title="⇧G">
                <input type="checkbox" checked={guides.grid} onChange={(e) => setGuides({ ...guides, grid: e.target.checked })} />
                Show on the board
              </label>
              <Slider label="Columns" value={grid.columns} min={1} max={12} step={1} reset={DEFAULT_GRID.columns} format={(v) => `${v}`} onChange={(v) => setGrid({ ...grid, columns: v })} />
              <Slider label="Side margin" value={grid.side} min={0} max={240} step={1} reset={DEFAULT_GRID.side} format={(v) => `${v} px`} onChange={(v) => setGrid({ ...grid, side: v })} />
              <Slider label="Rows" value={grid.rows} min={1} max={16} step={1} reset={DEFAULT_GRID.rows} format={(v) => `${v}`} onChange={(v) => setGrid({ ...grid, rows: v })} />
              <Slider label="Top and bottom margin" value={grid.top} min={0} max={400} step={1} reset={DEFAULT_GRID.top} format={(v) => `${v} px`} onChange={(v) => setGrid({ ...grid, top: v })} />
              <Slider label="Gutter" value={grid.gutter} min={0} max={80} step={1} reset={DEFAULT_GRID.gutter} format={(v) => `${v} px`} onChange={(v) => setGrid({ ...grid, gutter: v })} />
            </>
          )}
        </Section>

        <Section title="Colours" summary={<ColourSummary colours={[background, ...(shapeShown ? [shapeFill] : []), ...extras.map((e) => e.fill), ...textColours]} />}>
          <div className="combos" role="group" aria-label="Brand colour pairs">
            {COMBOS.map((c) => (
              <button key={c.id} type="button" className={`combo ${background === c.ground && shapeFill === c.shape && textColours.every((t) => t === c.text) && extras.every((e, n) => e.fill === moreColour(c, n)) ? 'on' : ''}`} title={c.title} onClick={() => pickCombo(c)}>
                <span className="combo-art" style={{ background: c.ground }}>
                  <span className="combo-shape" style={{ background: c.shape }} />
                  <span className="combo-text" style={{ color: c.text }}>Aa</span>
                </span>
                <span className="combo-label">{c.label}</span>
              </button>
            ))}
          </div>
          <div className="field">
            <span className="field-label">Ground</span>
            <Swatches value={background} onChange={setBackground} label="Ground colour" />
          </div>
          {shapeShown && (
            <div className="field">
              <span className="field-label with-action">
                Shape
                <IconButton label="Swap ground and shape colours" onClick={() => {
                  setBackground(shapeFill)
                  setShapeFill(background)
                }}>
                  <SwapIcon />
                </IconButton>
              </span>
              <Swatches value={shapeFill} onChange={setShapeFill} label="Shape colour" />
            </div>
          )}
          {shapeShown && <Slider label="Shape opacity" hint="Lets the ground and any text behind the shape show through" value={shapeOpacity} min={0.1} max={1} step={0.05} reset={1} format={(v) => `${Math.round(v * 100)}%`} onChange={setShapeOpacity} />}
          {shapeShown && <Slider label="Edge glow" hint="The shape's colour fades from its outline to clear inside, over any text behind it" value={shapeGlow} min={0} max={1} step={0.05} reset={0} format={(v) => (v ? `${Math.round(v * 100)}%` : 'Off')} onChange={setShapeGlow} />}
          {/* One row per extra shape, in Layers order (topmost first); they come and go with the shapes. */}
          {[...extras].reverse().map((e) => {
            const name = `Shape ${extras.indexOf(e) + 2}`
            const set = (next: Partial<ExtraShape>) => setExtras((all) => all.map((x) => (x.id === e.id ? { ...x, ...next } : x)))
            return (
              <div key={e.id} className="colour-group">
                <div className="field">
                  <span className="field-label">{name}</span>
                  <Swatches value={e.fill} onChange={(v) => set({ fill: v })} label={`${name} colour`} />
                </div>
                <Slider label={`${name} opacity`} value={e.opacity ?? 1} min={0.1} max={1} step={0.05} reset={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ opacity: solid(v) })} />
              </div>
            )
          })}
          {!lettersOnly && (
            <div className="field">
              <span className="field-label" title="Sets every text. A single text's colour is in the Text card">All text</span>
              <Swatches value={textColours.length === 1 ? textColours[0] : ''} onChange={(v) => setLayers((all) => all.map((l) => ({ ...l, fill: v })))} label="Colour of every text" />
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} />
            Export without background
          </label>
        </Section>


        <Section
          title="Text"
          summary={fixed.w ? `${layers.length} ${layers.length === 1 ? 'text' : 'texts'}` : (layers[0] ?? FIRST_LAYER).text.split('\n')[0]}
        >
          {!fixed.w && layers.length > 1 && <p className="motion-hint">Fit shows only the first text. Pick an artboard shape to see all {layers.length}.</p>}
          {none ? (
            <p className="motion-hint">{layers.length ? 'Pick a text in Layers or on the board to edit it' : 'No texts on this board. Press T or + in Layers to add one'}</p>
          ) : many ? (
            <p className="motion-hint">{chosen.length} texts selected. Style, size, alignment and colour change for all of them.</p>
          ) : (
          <textarea
            className="text-input"
            value={layer.text}
            spellCheck={false}
            rows={3}
            aria-label="Text"
            onChange={(e) => setL('text', e.target.value)}
          />
          )}
          {!fixed.w && <p className="motion-hint">Pick an artboard shape to add more text</p>}
          {!none && (
          <>
          <div className="field">
            <span className="field-label">Style</span>
            <Segmented
              label="Type style"
              value={layer.style}
              onChange={(v) => setL('style', v)}
              options={[
                { id: 'clay', label: 'Clay' },
                { id: 'plain', label: 'Plain' },
              ]}
            />
          </div>
          <Slider label="Size" hint="In steps of 8 px. Type a size, or drag a corner on the board, to go past the slider" value={layer.fontSize} min={8} max={600} step={8} reset={160} format={(v) => `${v} px`} entry={{ max: 4000, unit: 'px' }} onChange={(v) => setL('fontSize', v)} />
          {layer.style === 'clay' && (
            <Slider
              label="Line height"
              hint="Tighter lines let the clay of one line merge into the next; looser keeps them apart"
              value={layer.clayLeading ?? BRAND_TYPE.lineHeight}
              min={0.6}
              max={1.3}
              step={0.05}
              reset={BRAND_TYPE.lineHeight}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setL('clayLeading', Math.abs(v - BRAND_TYPE.lineHeight) < 0.001 ? undefined : v)}
            />
          )}
          {layer.style === 'plain' && (
            <Slider label="Line height" hint="Open it up for longer text" value={layer.lineHeight} min={0.8} max={1.2} step={0.05} reset={PLAIN_TYPE.lineHeight} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setL('lineHeight', v)} />
          )}
          <div className="field">
            <span className="field-label">Align</span>
            <Segmented
              label="Alignment"
              value={layer.align}
              onChange={(v) => setL('align', v)}
              options={[
                { id: 'left', label: 'Left' },
                { id: 'center', label: 'Center' },
                { id: 'right', label: 'Right' },
              ]}
            />
          </div>
          {fixed.w > 0 && !many && (
            <div className="field">
              <span className="field-label" title="Auto width grows with the longest line; a fixed width wraps long lines onto the next one">Text box</span>
              <Segmented
                label="Text box"
                value={layer.box ? 'fixed' : 'auto'}
                onChange={(v) => {
                  // A fixed box starts as wide as the text is now, so nothing jumps.
                  const now = out?.boxes.find((b) => b.id === layer.id)?.w ?? 480
                  setL('box', v === 'fixed' ? Math.max(8, Math.round(now / 8) * 8) : undefined)
                }}
                options={[
                  { id: 'auto', label: 'Auto width' },
                  { id: 'fixed', label: 'Fixed width' },
                ]}
              />
            </div>
          )}
          {fixed.w > 0 && !many && layer.box && (
            <Slider label="Box width" hint="Long lines wrap to fit. Double-click the text on the board to type" value={layer.box} min={64} max={fixed.w} step={8} reset={layer.box} format={(v) => `${v} px`} entry={{ max: 4000, unit: 'px' }} onChange={(v) => setL('box', v)} />
          )}
          {fixed.w > 0 && !many && (
            <div className="field">
              <span className="field-label">Place</span>
              <div className="place-groups">
                <div className="segmented" role="group" aria-label="Place across the board">
                  <button type="button" title="Left margin" aria-label="Left margin" onClick={() => placeLayer('left')}><AlignLeft /></button>
                  <button type="button" title="Middle" aria-label="Middle, across" onClick={() => placeLayer('center')}><AlignCentre /></button>
                  <button type="button" title="Right margin" aria-label="Right margin" onClick={() => placeLayer('right')}><AlignRight /></button>
                </div>
                <div className="segmented" role="group" aria-label="Place up and down the board">
                  <button type="button" title="Top margin" aria-label="Top margin" onClick={() => placeLayer('top')}><AlignTop /></button>
                  <button type="button" title="Middle" aria-label="Middle, up and down" onClick={() => placeLayer('middle')}><AlignMiddle /></button>
                  <button type="button" title="Bottom margin" aria-label="Bottom margin" onClick={() => placeLayer('bottom')}><AlignBottom /></button>
                </div>
              </div>
            </div>
          )}
          {hasShape && (
            <div className="field">
              <span className="field-label">Arrange</span>
              <Segmented
                label="In front of or behind the shape"
                value={isBehind(layer) ? 'behind' : 'front'}
                onChange={(v) => setL('behind', v === 'behind')}
                options={[
                  { id: 'front', label: 'In front', title: 'Over the shape' },
                  { id: 'behind', label: 'Behind shape', title: 'The shape covers it' },
                ]}
              />
            </div>
          )}
          {fixed.w > 0 && (
            <>
              <div className="field">
                <span className="field-label">Rotate</span>
                <Segmented
                  label="Quick turn"
                  value={String(layer.rotate ?? 0)}
                  onChange={(v) => setL('rotate', Number(v))}
                  options={[
                    { id: '-90', label: '−90°', title: 'Reads upwards' },
                    { id: '0', label: '0°', title: 'Upright' },
                    { id: '90', label: '90°', title: 'Reads downwards' },
                  ]}
                />
              </div>
              <Slider label="Angle" hint="Turns around the text's centre" value={layer.rotate ?? 0} min={-180} max={180} step={1} reset={0} format={(v) => `${v}°`} onChange={(v) => setL('rotate', v)} />
            </>
          )}
          <div className="field">
            <span className="field-label">Colour</span>
            <Swatches value={layer.fill} onChange={(v) => setL('fill', v)} label="Type colour" />
          </div>
          {hasShape && !photo && !glowing && (
            <div className="field stacked">
              <span className="field-label" title="The colour the text turns where the shape covers it">Colour inside the shape</span>
              <Swatches value={layer.inside ?? ''} onChange={(v) => setL('inside', v || undefined)} label="Text colour inside the shape" none="Same colour" />
            </div>
          )}
          {!lettersOnly && (
            <Slider label="Opacity" value={layer.opacity ?? 1} min={0.1} max={1} step={0.05} reset={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setL('opacity', solid(v))} />
          )}
          {layer.style === 'clay' && (
            <Slider label="Edge glow" hint="The text colour is solid at the outline of each letter and fades to clear inside it" value={layer.glow ?? 0} min={0} max={1} step={0.05} reset={0} format={(v) => (v ? `${Math.round(v * 100)}%` : 'Off')} onChange={(v) => setL('glow', v || undefined)} />
          )}
          </>
          )}
        </Section>

            {(
              <Section
                title="Shapes"
                summary={LAYOUTS.find((l) => l.id === crop)?.label}
                action={
                  <Reset
                    onClick={() => {
                      setCrop('full')
                      setBlob({ seed: 1, size: 0.9 })
                      setWindowShape({ style: 'roam', size: 0.5, seed: 1, round: 0.5 })
                      setHideType(true)
                      setShapeMotion('follow')
                      setShapeSpeed(1)
                      setShapeGlow(0)
                      setExtras([])
                    }}
                  />
                }
              >
                <div className="options" role="radiogroup" aria-label="Layout">
                  {LAYOUTS.filter((l) => photo || l.id !== 'letters').map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      role="radio"
                      aria-checked={crop === l.id}
                      className={`option ${crop === l.id ? 'on' : ''}`}
                      onClick={() => {
                        setCrop(l.id)
                        if (l.id === 'window') setPlaying(true)
                      }}
                    >
                      <b>{photo ? l.label : l.plain}</b>
                      <span>{photo ? l.photo : l.colour}</span>
                    </button>
                  ))}
                </div>
                {extras.length > 0 && (crop === 'window' || crop === 'blob') && <div className="group-head">Shape 1</div>}
                {crop === 'window' && (
                  <>
                    <select className="select" aria-label="Window style" value={windowShape.style} onChange={(e) => setWindowShape({ ...windowShape, style: e.target.value as WindowStyle })}>
                      {WINDOW_STYLES.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                    <p className="motion-hint">{WINDOW_STYLES.find((w) => w.id === windowShape.style)?.hint}</p>
                    <Slider label="Roundness" hint="From lively tips and droplets to a few smooth pebbles" value={windowShape.round} reset={0.5} onChange={(v) => setWindowShape({ ...windowShape, round: v })} />
                    {windowShape.style === 'islands' && (
                      <Slider label="Spread" hint="1 scatters the islands over the board; lower gathers them into one group that drifts around together" value={windowShape.spread ?? 1} reset={1} onChange={(v) => setWindowShape({ ...windowShape, spread: v })} />
                    )}
                    <Slider label="Amount" hint={photo ? 'How much of the photo shows' : 'How much of the board the shape covers'} value={windowShape.size} reset={0.5} onChange={(v) => setWindowShape({ ...windowShape, size: v })} />
                    <Slider
                      label="Speed"
                      note={
                        Math.abs(timing.speed - shapeSpeed) > 0.005
                          ? `Runs at ${timing.speed.toFixed(2)}× the type's pace so the loop closes`
                          : `One loop is ${seconds.toFixed(1)} s`
                      }
                      value={shapeSpeed}
                      min={0.25}
                      max={3}
                      step={0.05}
                      reset={1}
                      format={(v) => `${v.toFixed(2)}×`}
                      onChange={setShapeSpeed}
                    />
                    <div className="field">
                      <span className="field-label">Variation {windowShape.seed}</span>
                      <button type="button" className="btn" title="Gives this shape a different outline; nothing is added" onClick={() => setWindowShape({ ...windowShape, seed: windowShape.seed + 1 })}>Reshape</button>
                    </div>
                  </>
                )}
                {crop === 'blob' && (
                  <>
                    <Slider label="Size" value={blob.size} min={0.3} max={2.5} step={0.01} reset={0.9} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setBlob({ ...blob, size: v })} />
                    <Slider label="Left to right" value={blob.x ?? 0} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setBlob({ ...blob, x: v || undefined })} />
                    <Slider label="Top to bottom" value={blob.y ?? 0} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setBlob({ ...blob, y: v || undefined })} />
                    <div className="field">
                      <span className="field-label">Variation {blob.seed}</span>
                      <button type="button" className="btn" title="Gives this shape a different outline; nothing is added" onClick={() => setBlob({ ...blob, seed: blob.seed + 1 })}>Reshape</button>
                    </div>
                    <div className="field-label">Shape motion</div>
                    <div className="chips">
                      <button type="button" className={`chip ${shapeMotion === 'follow' ? 'on' : ''}`} onClick={() => setShapeMotion('follow')}>With type</button>
                      {MOTIONS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`chip ${shapeMotion === m.id ? 'on' : ''}`}
                          onClick={() => {
                            setShapeMotion(m.id)
                            setPlaying(true)
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    {shapeMove !== 'off' && (
                      <Slider
                        label="Speed"
                        note={
                          Math.abs(timing.speed - shapeSpeed) > 0.005
                            ? `Runs at ${timing.speed.toFixed(2)}× the type's pace so the loop closes`
                            : motion !== 'off'
                              ? `Measured against the type's pace. One loop is ${seconds.toFixed(1)} s`
                              : `One loop is ${seconds.toFixed(1)} s`
                        }
                        value={shapeSpeed}
                        min={0.25}
                        max={3}
                        step={0.05}
                        reset={1}
                        format={(v) => `${v.toFixed(2)}×`}
                        onChange={setShapeSpeed}
                      />
                    )}
                    <p className="motion-hint">
                      {shapeMotion === 'follow'
                        ? motion === 'off'
                          ? 'The shape does whatever the type does. The type is still, so it is too'
                          : `Moving with the type: ${MOTIONS.find((m) => m.id === motion)?.label}`
                        : 'The shape moves on its own; the photo inside stays still'}
                    </p>
                  </>
                )}
                {crop === 'letters' && <p className="motion-hint">The photo shows through the type. Use big, heavy type so it reads.</p>}
                {extras.map((e, n) => {
                  const set = (next: Partial<ExtraShape>) => setExtras((all) => all.map((x) => (x.id === e.id ? { ...x, ...next } : x)))
                  const form = (next: Partial<WindowShape>) => set({ form: { ...e.form, ...next } })
                  return (
                    <div key={e.id} className={`extra-shape ${picked === `extra-${e.id}` ? 'on' : ''}`} data-extra={`extra-${e.id}`} onPointerDown={() => picked !== `extra-${e.id}` && setPicked(`extra-${e.id}`)}>
                      <div className="group-head">
                        <span>Shape {n + 2}</span>
                        <IconButton label={`Delete shape ${n + 2} (or pick it and press ⌫)`} onClick={() => setExtras((all) => all.filter((x) => x.id !== e.id))}>
                          <Minus />
                        </IconButton>
                      </div>
                      <select
                        className="select"
                        aria-label={`Shape ${n + 2} type`}
                        value={e.blob ? 'blob' : e.form.style}
                        onChange={(ev) => (ev.target.value === 'blob' ? set({ blob: e.blob ?? { seed: e.id + 3, size: 0.9 } }) : set({ blob: undefined, form: { ...e.form, style: ev.target.value as WindowStyle } }))}
                      >
                        <option value="blob">Clay shape</option>
                        {WINDOW_STYLES.filter((w) => w.id !== 'cover').map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.id === 'roam' ? 'Roaming shape' : w.label}
                          </option>
                        ))}
                      </select>
                      {e.blob ? (
                        <>
                          <Slider label="Size" value={e.blob.size} min={0.3} max={2.5} step={0.01} reset={0.9} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ blob: { ...e.blob!, size: v } })} />
                          <Slider label="Left to right" value={e.blob.x ?? 0} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ blob: { ...e.blob!, x: v || undefined } })} />
                          <Slider label="Top to bottom" value={e.blob.y ?? 0} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ blob: { ...e.blob!, y: v || undefined } })} />
                        </>
                      ) : (
                        <>
                          <Slider label="Amount" value={e.form.size} reset={0.5} onChange={(v) => form({ size: v })} />
                          <Slider label="Roundness" value={e.form.round} reset={0.5} onChange={(v) => form({ round: v })} />
                        </>
                      )}
                      <div className="field">
                        <span className="field-label">Variation {e.blob ? e.blob.seed : e.form.seed}</span>
                        <button type="button" className="btn" title="Gives this shape a different outline; nothing is added" onClick={() => (e.blob ? set({ blob: { ...e.blob, seed: e.blob.seed + 1 } }) : form({ seed: e.form.seed + 1 }))}>
                          Reshape
                        </button>
                      </div>
                    </div>
                  )
                })}
                <button
                  type="button"
                  className="btn add-shape"
                  title="A flat-colour shape under the main shape and the type"
                  onClick={() => {
                    const id = Math.max(0, ...extras.map((x) => x.id)) + 1
                    const pair = COMBOS.find((c) => c.ground === background && c.shape === shapeFill)
                    const fill = pair ? moreColour(pair, extras.length) : (COLORS.map((c) => c.hex).find((h) => h !== background && h !== shapeFill && h !== '#000000' && h !== '#FFFFFF') ?? shapeFill)
                    setExtras([...extras, { id, fill, form: { style: 'islands', size: 0.4, seed: id + 6, round: 0.5 } }])
                  }}
                >
                  <Plus /> Add shape
                </button>
              </Section>
            )}

            <Section title="Photo" summary={photo ? (photo.video ? `Video · ${secs(trim.end - trim.start)} s` : 'Photo') : 'None'}>
              {photo ? (
                <div className="photo-row">
                  <span className="photo-name" title={photo.name}>
                    {photo.name}
                    {photo.video && <small className="photo-kind">Video · {secs(photo.duration ?? 0)} s</small>}
                  </span>
                  <button type="button" className="btn" onClick={() => setPhoto(null)}>Remove</button>
                </div>
              ) : null}
              {photo && (
                <>
                  <Slider label="Opacity" hint="Lets the ground show through the photo" value={photoOpacity} min={0.1} max={1} step={0.05} reset={1} format={(v) => `${Math.round(v * 100)}%`} onChange={setPhotoOpacity} />
                  <Slider label="Zoom" value={place.zoom} min={1} max={3} step={0.01} reset={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setPlace({ ...place, zoom: v })} />
                  <Slider label="Left to right" value={place.x} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setPlace({ ...place, x: v })} />
                  <Slider label="Top to bottom" value={place.y} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setPlace({ ...place, y: v })} />
                </>
              )}
              <label
                className={`drop ${dropping ? 'over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDropping(true)
                }}
                onDragLeave={() => setDropping(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDropping(false)
                  addPhoto(e.dataTransfer.files[0])
                }}
              >
                <input
                  type="file"
                  accept="image/*,video/*,.mov,.mp4,.m4v,.webm"
                  onChange={(e) => {
                    addPhoto(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <span>{photo ? 'Replace photo or video' : 'Choose a photo or video, or drop one here'}</span>
                <small>It stays in this browser and is not uploaded</small>
              </label>
              {photo?.video && (
                <>
                  <Slider
                    label="Start"
                    value={trim.start}
                    min={0}
                    max={photo.duration ?? 0}
                    step={0.1}
                    reset={0}
                    format={(v) => `${v.toFixed(1)} s`}
                    onChange={(v) => setTrim({ start: Math.min(v, trim.end - 0.5), end: trim.end })}
                  />
                  <Slider
                    label="End"
                    note={`The loop is ${secs(clip)} s`}
                    value={trim.end}
                    min={0}
                    max={photo.duration ?? 0}
                    step={0.1}
                    reset={photo.duration ?? 0}
                    format={(v) => `${v.toFixed(1)} s`}
                    onChange={(v) => setTrim({ start: trim.start, end: Math.max(v, trim.start + 0.5) })}
                  />
                  <label className="check">
                    <input type="checkbox" checked={keepSound} onChange={(e) => setKeepSound(e.target.checked)} />
                    Keep the sound in exported video
                  </label>
                </>
              )}
            </Section>

            {photo && (
              <Section
                title="Photo colour"
                summary={look === 'cut' ? 'Clay cut' : gmap.enabled ? (RAMPS.find((r) => r.shadow === gmap.shadow && r.highlight === gmap.highlight)?.label ?? 'Custom') : 'Off'}
                action={
                  <span className="actions">
                    {look === 'map' && (
                      <button type="button" className="link" onClick={() => setGmap({ ...gmap, enabled: !gmap.enabled })}>
                        {gmap.enabled ? 'On' : 'Off'}
                      </button>
                    )}
                    <Reset
                      onClick={() => {
                        setGmap({ enabled: true, shadow: RAMPS[0].shadow, highlight: RAMPS[0].highlight, contrast: 0, brightness: 0 })
                        setCut(CLAY_CUT)
                      }}
                    />
                  </span>
                }
              >
                {fx && (
                  <Segmented
                    label="Look"
                    value={look}
                    onChange={setLook}
                    options={[
                      { id: 'map', label: 'Gradient map', title: 'The photo in two colours, with every tone between them' },
                      { id: 'cut', label: 'Clay cut', title: 'The photo cut into two flat colours with soft clay edges' },
                    ]}
                  />
                )}
                <div className="chips">
                  {RAMPS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`chip ${gmap.shadow === r.shadow && gmap.highlight === r.highlight ? 'on' : ''}`}
                      onClick={() => setGmap({ ...gmap, enabled: true, shadow: r.shadow, highlight: r.highlight })}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                {look === 'map' ? (
                  <>
                    <div className="ramp" style={{ background: `linear-gradient(to right, ${gmap.shadow}, ${gmap.highlight})` }} aria-hidden="true" />
                    <div className="field">
                      <span className="field-label">Shadows</span>
                      <Swatches value={gmap.shadow} onChange={(v) => setGmap({ ...gmap, enabled: true, shadow: v })} label="Shadow colour" />
                    </div>
                    <div className="field">
                      <span className="field-label">Highlights</span>
                      <Swatches value={gmap.highlight} onChange={(v) => setGmap({ ...gmap, enabled: true, highlight: v })} label="Highlight colour" />
                    </div>
                    <Slider label="Contrast" value={gmap.contrast} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setGmap({ ...gmap, contrast: v })} />
                    <Slider label="Brightness" value={gmap.brightness} min={-1} max={1} step={0.01} reset={0} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => setGmap({ ...gmap, brightness: v })} />
                  </>
                ) : (
                  <>
                    <div className="field">
                      <span className="field-label">Ink</span>
                      <Swatches value={gmap.shadow} onChange={(v) => setGmap({ ...gmap, shadow: v })} label="Ink colour" />
                    </div>
                    <div className="field">
                      <span className="field-label">Ground</span>
                      <Swatches value={gmap.highlight} onChange={(v) => setGmap({ ...gmap, highlight: v })} label="Ground colour" />
                    </div>
                    <div className="field">
                      <span className="field-label">Ink on</span>
                      <Segmented
                        label="Ink on"
                        value={cut.light ? 'light' : 'dark'}
                        onChange={(v) => setCut({ ...cut, light: v === 'light' })}
                        options={[
                          { id: 'dark', label: 'Darks' },
                          { id: 'light', label: 'Lights' },
                        ]}
                      />
                    </div>
                    <Slider label="Softness" hint="How rounded the shapes are" value={cut.softness} reset={CLAY_CUT.softness} onChange={(v) => setCut({ ...cut, softness: v })} />
                    <Slider label="Cut" hint="Higher leaves less ink" value={cut.level} min={0.15} max={0.85} reset={CLAY_CUT.level} onChange={(v) => setCut({ ...cut, level: v })} />
                    <Slider label="Detail" hint="0 is one abstract mass; higher keeps faces and features recognisable" value={cut.detail} reset={CLAY_CUT.detail} onChange={(v) => setCut({ ...cut, detail: v })} />
                    <button
                      type="button"
                      className="btn"
                      title={photo.video ? 'Picks the settings for the frame showing now' : 'Picks the settings for this photo'}
                      onClick={() => {
                        const v = photo.video
                        setCut(v ? autoClayCut(v, v.videoWidth, v.videoHeight) : autoClayCut(photo.canvas, photo.canvas.width, photo.canvas.height))
                      }}
                    >
                      Auto
                    </button>
                  </>
                )}
              </Section>
            )}

            {photo && fx && crop === 'full' && look === 'map' && (
              <Section
                title="Photo effect"
                summary={PHOTO_EFFECTS.find((e) => e.id === effect)?.label}
                action={
                  <Reset
                    onClick={() => {
                      setEffect('off')
                      setFxTune({})
                      setFxSeed(1)
                      setSwapTo(RAMPS[1].id)
                    }}
                  />
                }
              >
                <select
                  className="select"
                  aria-label="Photo effect"
                  value={effect}
                  onChange={(e) => {
                    setEffect(e.target.value as PhotoEffect)
                    setPlaying(true)
                  }}
                >
                  {PHOTO_EFFECTS.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.label}
                    </option>
                  ))}
                </select>
                <p className="motion-hint">{PHOTO_EFFECTS.find((e) => e.id === effect)?.hint}</p>
                {effect !== 'off' && (
                  <>
                    <Slider
                      label="Speed"
                      note={
                        Math.abs(fxActual - tune.speed) > 0.02
                          ? `Runs at ${fxActual.toFixed(2)}× so it closes the loop with the ${motion !== 'off' ? 'type' : 'shape'}`
                          : `One pass takes ${(FX_SECONDS / fxActual).toFixed(1)} s`
                      }
                      value={tune.speed}
                      min={0.25}
                      max={3}
                      step={0.05}
                      reset={1}
                      format={(v) => `${v.toFixed(2)}×`}
                      onChange={(v) => setTune({ speed: v })}
                    />
                    <Slider label="Strength" hint="How far the effect goes at its peak" value={tune.strength} reset={1} onChange={(v) => setTune({ strength: v })} />
                  </>
                )}
                {effect === 'rampSwap' && (
                  <div className="field">
                    <span className="field-label">Swap to</span>
                    <Segmented label="Second ramp" value={swapTo} onChange={setSwapTo} options={RAMPS.map((r) => ({ id: r.id, label: r.label }))} />
                  </div>
                )}
                {(effect === 'blurBleed' || effect === 'clayBleed') && (
                  <div className="field">
                    <span className="field-label">Spots {fxSeed}</span>
                    <button type="button" className="btn" onClick={() => setFxSeed(fxSeed + 1)}>New spots</button>
                  </div>
                )}
              </Section>
            )}

        {layersCard}
        </Panel>
      </aside>
      )}

      <main className="center">
        {error ? (
          <div className="empty">Could not load the brand font. {error}</div>
        ) : compare && sketches.length ? (
          <div className="compare" aria-label="All sketches">
            {sketches.map((x) => (
              <button key={x.id} type="button" className={`compare-item ${x.id === openSketch ? 'on' : ''}`} onClick={() => showSketch(x)} title={`Open ${x.name} (← →)`}>
                {x.thumb ? <img src={x.thumb} alt="" /> : <span className="sketch-blank" style={{ background: x.design.background, aspectRatio: boardRatio(x.design.type?.board) }} />}
                <span className="compare-name">{x.name}</span>
              </button>
            ))}
          </div>
        ) : out ? (
          <Stage
            paints={textOf(out)}
            textShown={!lettersOnly}
            loops={out.loops}
            source={out.source}
            frame={out.frame}
            background={background}
            backdrop={backdrop}
            overlay={overlaySrc}
            typeClip={typeHide}
            typeShow={typeShow}
            glow={out && glowFor(out)}
            view={view}
            boxes={out.boxes}
            selected={fixed.w ? chosen.map((l) => l.id) : []}
            editable={fixed.w > 0 && !recording}
            onSelect={pick}
            onClear={clear}
            shape={stageShape}
            extras={stageExtras}
            editing={editEdit}
            onEdit={(id) => {
              setSelection([id])
              setPicked(null)
              setLeftOpen('Text')
              setEditing(id)
            }}
            onEditText={(t) => editing !== null && setLayers((all) => all.map((l) => (l.id === editing ? { ...l, text: t } : l)))}
            onEditDone={() => setEditing(null)}
            hasPhoto={!!photo}
            picked={picked}
            onPick={pickLayer}
            onMove={moveLayer}
            onSelectMany={(ids) => {
              setSelection(ids)
              setPicked(null)
              if (ids.length) setLeftOpen('Text')
            }}
            onResize={(id, box, x, y) => setLayers((all) => all.map((l) => (l.id === id ? { ...l, box, x, y } : l)))}
            onScale={(id, fontSize, x, y) => setLayers((all) => all.map((l) => (l.id === id ? { ...l, fontSize, box: l.box ? Math.max(32, Math.round((l.box * fontSize) / l.fontSize / 8) * 8) : undefined, x, y } : l)))}
            onRotate={(id, rotate) => setLayers((all) => all.map((l) => (l.id === id ? { ...l, rotate } : l)))}
            snaps={snaps}
            grid={guides.grid ? lines : null}
            safe={guides.safe && story ? SAFE_FRAMES : null}
          />
        ) : (
          <div className="empty">Loading Instrument Sans</div>
        )}
        <section className="sketches" aria-label="Sketches">
          <div className="sketches-bar">
            <h2>Sketches</h2>
            {current ? (
              <>
                <button type="button" className="btn" onClick={newSketch} title={`Start a fresh board. ${current.name} stays as it is`}>
                  New sketch
                </button>
                <button type="button" className={`btn ${changed ? 'primary' : ''}`} onClick={updateSketch} disabled={!changed} title={changed ? `Write these changes into ${current.name} (⌘S)` : `${current.name} has no changes`}>
                  Update {current.name}
                </button>
                <button type="button" className="btn" onClick={saveSketch} title={`Keep ${current.name} as it was and save this as a new sketch (⇧⌘S)`}>
                  Save as new
                </button>
              </>
            ) : (
              <button type="button" className="btn" onClick={saveSketch} disabled={!out} title="Keep this layout, with its photo or video, to compare later (⇧⌘S)">
                Save sketch
              </button>
            )}
            {sketches.length > 1 && (
              <Toggle on={compare} onChange={setCompare} title="See every sketch side by side">Compare</Toggle>
            )}
            <span className="sketches-files">
              {sketches.length > 0 && (
                <button type="button" className="link" onClick={exportSketches} title="Sketches live in this browser only. Export them as one file to keep or send">
                  Export…
                </button>
              )}
              <label className="link file-link" title="Add sketches from a file">
                <input type="file" accept="application/json,.json" onChange={(e) => importSketches(e.target.files?.[0])} />
                Import…
              </label>
            </span>
          </div>
          {sketches.length > 0 ? (
            <div className="sketch-strip">
              {sketches.map((x) => (
                <span key={x.id} className={`sketch ${x.id === openSketch ? 'on' : ''}`}>
                  <button type="button" className="sketch-open" data-sketch={x.id} onClick={() => showSketch(x)} title={`Open ${x.name} (← →)`}>
                    {x.thumb ? <img src={x.thumb} alt="" /> : <span className="sketch-blank" style={{ background: x.design.background, aspectRatio: boardRatio(x.design.type?.board) }} />}
                    <span className="sketch-name">{x.name.replace(/^Sketch /, '')}</span>
                  </button>
                  <button type="button" className="sketch-remove" aria-label={`Remove ${x.name}`} title="Remove" onClick={() => {
                    setSketches(sketches.filter((y) => y.id !== x.id))
                    dropMedia(x.id).catch(() => {})
                    if (openSketch === x.id) setOpenSketch(null)
                  }}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="sketches-empty">Save layouts as you go (⌘S), compare them, and export the one you pick</p>
          )}
        </section>
        <footer className="status">
          <span>{size} px</span>
          {out?.overflow && <span className="warn">Some text runs past the board</span>}
          {note && <span className="note" role="status">{note}</span>}
        </footer>
      </main>

      {panels.right && (
      <aside className="panel right">
        <Panel open={rightOpen} setOpen={setRightOpen}>
        {!hasClay && <p className="panel-note">Plain type is set as the font draws it, so the clay controls and type motion are off. Set a text's Style to Clay to use them.</p>}
        <div className={!hasClay ? 'muted' : undefined}>
        <Section
          title="Clay"
          summary={PRESETS.find((pr) => pr.id === activePreset)?.label ?? 'Custom'}
          action={
            // The seed only picks which noise pattern is used, so it is only offered while noise is on.
            <span className="actions">
              {params.noise > 0 && (
                <button type="button" className="link" onClick={() => setP('seed', params.seed + 1)}>
                  Noise pattern {params.seed} · New
                </button>
              )}
              <Reset onClick={() => setParams({ ...PRESETS[0].params, seed: 1 })} />
            </span>
          }
        >
          <div className="chips">
            {PRESETS.map((pr) => (
              <button key={pr.id} type="button" className={`chip ${activePreset === pr.id ? 'on' : ''}`} onClick={() => setParams((p) => ({ ...pr.params, seed: p.seed }))}>
                {pr.label}
              </button>
            ))}
          </div>
          {ORGANIC.map((o) => (
            <Slider key={o.key} label={o.label} hint={o.hint} value={params[o.key]} reset={PRESETS[0].params[o.key]} onChange={(v) => setP(o.key, v)} />
          ))}
        </Section>

        <Section
          title="Motion"
          summary={MOTIONS.find((m) => m.id === motion)?.label}
          action={
            <Reset
              onClick={() => {
                setMotion('off')
                setTypeSpeed(1)
                setRestBy({})
              }}
            />
          }
        >
          <div className="chips">
            {MOTIONS.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`chip ${motion === m.id ? 'on' : ''}`}
                onClick={() => {
                  phaseRef.current = 0
                  setPhase(0)
                  setMotion(m.id)
                  setPlaying(true)
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="motion-hint">{MOTIONS.find((m) => m.id === motion)?.hint}</p>
          {motion !== 'off' && (
            <Slider
              label="Speed"
              note={`One ${MOTIONS.find((m) => m.id === motion)?.label.toLowerCase()} takes ${(base / typeSpeed).toFixed(1)} s`}
              value={typeSpeed}
              min={0.25}
              max={3}
              step={0.05}
              reset={1}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={setTypeSpeed}
            />
          )}
          {motion !== 'off' && (
            <Slider label="Resting effect" hint={REST[motion].hint} value={rest} reset={REST[motion].start} onChange={(v) => setRestBy((all) => ({ ...all, [motion]: v }))} />
          )}
        </Section>
        </div>
        {moving && (
          <Section title="Playback" pinned>
          {moving && (
            <div className="transport">
              <button type="button" className="btn" title="Space" onClick={() => setPlaying(!playing)}>
                {playing ? 'Pause' : 'Play'}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={shownPhase}
                aria-label="Scrub"
                style={{ '--fill': `${shownPhase * 100}%` } as CSSProperties}
                onChange={(e) => {
                  setPlaying(false)
                  phaseRef.current = Number(e.target.value)
                  setPhase(phaseRef.current)
                }}
              />
            </div>
          )}
          {moving && (
            <div className="field">
              <span className="field-label">Video length</span>
              <Segmented
                label="Loops in the exported video"
                value={loops}
                onChange={setLoops}
                options={(['1', '2', '3'] as const).map((n) => ({ id: n, label: `${secs(Number(n) * seconds)} s`, title: `${n} loop${n === '1' ? '' : 's'}` }))}
              />
            </div>
          )}
          </Section>
        )}
        </Panel>
      </aside>
      )}
    </div>
  )
}

interface SavedTemplate<D> {
  id: string
  name: string
  design: D
}
const TEMPLATE_KEY = 'ac-studio-templates'
function loadTemplates<D>(): SavedTemplate<D>[] {
  try {
    const raw = localStorage.getItem(TEMPLATE_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
interface Sketch<D> {
  id: string
  name: string
  design: D
  /** A small JPEG of the board as it was saved. */
  thumb?: string
  /** Which photo or video the sketch keeps (its file is in IndexedDB), or null for none. Unset on sketches from before. */
  media?: string | null
}
const SKETCH_KEY = 'ac-studio-sketches'
/** Ids of published sketches this browser has already been given, so a deleted one is not offered again. */
const SEEN_KEY = 'ac-studio-published-seen'
function loadList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function storeList(key: string, list: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // Full or refused storage: the list lasts until the page closes.
  }
}
/** Deep equality for saved designs, where key order and a missing optional key do not count as a change. */
/** Full opacity is stored as nothing, so designs saved before opacity existed still match. */
const solid = (v: number) => (v < 1 ? v : undefined)

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    const x = (a as Record<string, unknown>)[k]
    const y = (b as Record<string, unknown>)[k]
    if (x === undefined && y === undefined) continue
    if (!same(x, y)) return false
  }
  return true
}
const boardRatio = (id: string | undefined) => {
  const b = BOARDS.find((x) => x.id === id)
  return b && b.w ? `${b.w} / ${b.h}` : '1 / 1'
}
function storeTemplates(list: SavedTemplate<unknown>[]) {
  try {
    localStorage.setItem(TEMPLATE_KEY, JSON.stringify(list))
  } catch {
    // Private windows can refuse storage; the templates then last until the page closes.
  }
}

/** Brand colour pairs: ground, the shape on it, and the type. Clay and acid, both ways round, come first. */
/** Optional design fields a sketch may leave out: cleared first, so an older sketch does not keep the last one's. */
const UNSET = { shapeOpacity: undefined, shapeGlow: undefined, extras: undefined, overlay: undefined, photoOpacity: undefined }

const COMBOS = [
  { id: 'acid-clay', label: 'Acid, clay', title: 'Acid ground, clay shapes, black type', ground: '#C7FF00', shape: '#B4A48A', more: '#968FC1', text: '#000000' },
  { id: 'clay-acid', label: 'Clay, acid', title: 'Clay ground, acid shapes, black type', ground: '#B4A48A', shape: '#C7FF00', more: '#968FC1', text: '#000000' },
  { id: 'black-acid', label: 'Black, acid', title: 'Black ground, clay shapes, acid type', ground: '#000000', shape: '#B4A48A', more: '#968FC1', text: '#C7FF00' },
  { id: 'violet-acid', label: 'Violet, acid', title: 'Violet ground, acid shapes, black type', ground: '#968FC1', shape: '#C7FF00', more: '#B4A48A', text: '#000000' },
] as const

/** The colour a pair gives the nth extra shape: its third colour, then the main shape's, taking turns so neighbours differ. */
const moreColour = (c: (typeof COMBOS)[number], n: number) => (n % 2 === 0 ? c.more : c.shape)

/** `a` laid over `b` at `amount` opacity, as one flat colour. */
function mix(a: string, b: string, amount: number) {
  const c = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2].map((i) => Math.round(c(a, i) * amount + c(b, i) * (1 - amount)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

/** The board's colours as a row of small dots, for a closed card. */
function ColourSummary({ colours }: { colours: string[] }) {
  return (
    <span className="colour-summary" aria-hidden="true">
      {[...new Set(colours)].map((c) => (
        <span key={c} className="colour-dot" style={{ background: c }} />
      ))}
    </span>
  )
}

/** Board shapes as small proportional tiles, grouped by use, as in KREA's aspect-ratio picker. */
function BoardPicker({ value, onChange }: { value: BoardId; onChange: (v: BoardId) => void }) {
  const groups = [...new Set(BOARDS.map((b) => b.group))]
  return (
    <div className="boards" role="radiogroup" aria-label="Artboard shape">
      {groups.map((g) => (
        <div key={g} className="board-group">
          <span className="board-group-label">{g}</span>
          <div className="board-row">
            {BOARDS.filter((b) => b.group === g).map((b) => {
              // The tile is drawn at the board's proportions inside a 40 px box; Fit is a dashed square.
              const k = b.w ? 40 / Math.max(b.w, b.h) : 0
              return (
                <button key={b.id} type="button" role="radio" aria-checked={b.id === value} title={b.title} className={`board-tile ${b.id === value ? 'on' : ''}`} onClick={() => onChange(b.id)}>
                  <span className={`board-shape ${b.w ? '' : 'fit'}`} style={b.w ? { width: Math.round(b.w * k), height: Math.round(b.h * k) } : undefined} />
                  <span className="board-label">{b.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Seconds for a label: whole when it is whole, one decimal otherwise. */
const secs = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1))

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** `none` adds a first choice for no colour of its own, named by that label; picking it sends an empty value. */
function Swatches({ value, onChange, label, none }: { value: string; onChange: (v: string) => void; label: string; none?: string }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {none && <button type="button" role="radio" aria-checked={!value} aria-label={none} title={none} className={`swatch none ${!value ? 'on' : ''}`} onClick={() => onChange('')} />}
      {COLORS.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={value === c.hex}
          aria-label={c.label}
          title={c.label}
          className={`swatch ${value === c.hex ? 'on' : ''}`}
          style={{ background: c.hex }}
          onClick={() => onChange(c.hex)}
        />
      ))}
      <label className="swatch custom" title="Custom colour">
        <input type="color" value={value} aria-label={`${label}, custom`} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </label>
    </div>
  )
}
