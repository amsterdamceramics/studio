import type { BezierLoop } from './types'

export interface Frame {
  /** Engine-space box to map onto the output. */
  x: number
  y: number
  w: number
  h: number
  /** Output pixels per engine unit. */
  scale: number
}

const f = (n: number) => {
  const s = n.toFixed(2)
  return s.indexOf('.') < 0 ? s : s.replace(/\.?0+$/, '')
}

/** One compound path, absolute cubics only: the form every vector tool reads without surprises. */
export function pathData(loops: BezierLoop[], frame: Frame): string {
  const X = (v: number) => f((v - frame.x) * frame.scale)
  const Y = (v: number) => f((v - frame.y) * frame.scale)
  let d = ''
  for (const l of loops) {
    d += `M${X(l.start.x)} ${Y(l.start.y)}`
    for (const s of l.segs) d += `C${X(s.c1.x)} ${Y(s.c1.y)} ${X(s.c2.x)} ${Y(s.c2.y)} ${X(s.p.x)} ${Y(s.p.y)}`
    d += 'Z'
  }
  return d
}

/** Where the type is allowed to show: inside these outlines, or everywhere except inside them. */
export interface TypeClip {
  loops: BezierLoop[]
  inverse: boolean
}

/** Path data for a type clip, to be filled with the even-odd rule. An inverse clip is the board with the outlines cut out. */
export function clipData(clip: TypeClip, frame: Frame): string {
  const board = clip.inverse ? `M0 0H${f(frame.w * frame.scale)}V${f(frame.h * frame.scale)}H0Z` : ''
  return board + pathData(clip.loops, frame)
}

/** One block of type and its colour. A board can carry several. */
export interface TextPaint {
  loops: BezierLoop[]
  fill: string
  /** Behind the shape: only shows where the type clip lets it. Type in front ignores the clip. */
  behind?: boolean
  /** Behind a see-through shape: the colour it shows through the shape, already mixed, so the file stays flat colour. */
  through?: string
  /** 0..1, unset is solid. */
  opacity?: number
  /** Drawn before a glowing shape, so the glow lies over it. */
  under?: boolean
  /** Edge glow, in engine units: the letters are drawn as rings fading inward from their outline instead of a flat fill. */
  glow?: number
}

/** A shape filled with a flat colour, used in place of a photo. */
export interface FlatShape {
  loops: BezierLoop[]
  fill: string
  /** Edge glow: the colour is solid at the outline and fades to clear this far inside it, in engine units. Unset is a flat fill. */
  glow?: number
  /** 0..1, how solid the glow is at the outline. */
  opacity?: number
}

/**
 * A glow is many strokes of the outline, clipped to the shape, each wider and fainter than the last.
 * Stacked, they are nearly solid at the edge and fade inward, in plain vector paint every format can hold.
 */
export function glowRings(glow: number, opacity = 1, count = 40) {
  const alpha = 1 - Math.pow(1 - 0.98 * opacity, 1 / count)
  return Array.from({ length: count }, (_, i) => ({ width: (2 * glow * (i + 1)) / count, alpha: +alpha.toFixed(4) }))
}

export interface SvgImage {
  /** A full-board picture (the treated photo) placed under the type. */
  href: string
  /** Shape the picture is cropped to, in engine space. */
  clip?: BezierLoop[]
  /** 0..1, unset is solid. */
  opacity?: number
}

/** An empty `text` leaves the type out, for when the type is only the photo's crop. */
export function svgDocument(text: TextPaint[], frame: Frame, background: string | null, image?: SvgImage, typeClip?: TypeClip, flat?: FlatShape, under: FlatShape[] = []): string {
  const w = f(frame.w * frame.scale)
  const h = f(frame.h * frame.scale)
  let body = ''
  // An unclipped photo covers the board, so the ground under it would never show.
  const faded = !!image && (image.opacity ?? 1) < 1
  if (background && !(image && !image.clip && !faded)) body += `\n  <rect width="${w}" height="${h}" fill="${background}"/>`
  for (const u of under) body += `\n  <path fill="${u.fill}" d="${pathData(u.loops, frame)}"/>`
  if (image) {
    const clip = image.clip ? `\n  <clipPath id="crop"><path d="${pathData(image.clip, frame)}"/></clipPath>` : ''
    body += `${clip}\n  <image width="${w}" height="${h}" preserveAspectRatio="none"${image.clip ? ' clip-path="url(#crop)"' : ''}${faded ? ` opacity="${image.opacity}"` : ''} href="${image.href}"/>`
  }
  const glowing = !!flat?.glow
  if (flat && !glowing) body += `\n  <path fill="${flat.fill}" d="${pathData(flat.loops, frame)}"/>`
  const hidden = !!typeClip && text.some((t) => t.behind)
  if (hidden) body += `\n  <clipPath id="hide"><path clip-rule="evenodd" d="${clipData(typeClip!, frame)}"/></clipPath>`
  const seen = hidden && text.some((t) => t.behind && t.through)
  if (seen) body += `\n  <clipPath id="show"><path clip-rule="evenodd" d="${clipData({ ...typeClip!, inverse: !typeClip!.inverse }, frame)}"/></clipPath>`
  let glows = 0
  const paint = (t: TextPaint) => {
    const d = pathData(t.loops, frame)
    if (t.glow) {
      const id = `type-glow-${glows++}`
      body += `\n  <defs><path id="${id}" d="${d}"/><clipPath id="${id}-in"><use href="#${id}"/></clipPath></defs>`
      body += `\n  <g clip-path="url(#${id}-in)" fill="none" stroke="${t.fill}" stroke-linejoin="round">`
      for (const r of glowRings(t.glow * frame.scale, t.opacity)) body += `\n    <use href="#${id}" stroke-width="${f(r.width)}" stroke-opacity="${r.alpha}"/>`
      body += `\n  </g>`
      return
    }
    const alpha = (t.opacity ?? 1) < 1 ? ` fill-opacity="${t.opacity}"` : ''
    body += `\n  <path fill="${t.fill}"${alpha}${hidden && t.behind ? ' clip-path="url(#hide)"' : ''} d="${d}"/>`
    if (seen && t.behind && t.through) body += `\n  <path fill="${t.through}" clip-path="url(#show)" d="${d}"/>`
  }
  if (glowing) {
    text.filter((t) => t.under).forEach(paint)
    body += `\n  <defs><path id="edge" d="${pathData(flat!.loops, frame)}"/><clipPath id="inside"><use href="#edge"/></clipPath></defs>`
    body += `\n  <g clip-path="url(#inside)" fill="none" stroke="${flat!.fill}" stroke-linejoin="round">`
    for (const r of glowRings(flat!.glow! * frame.scale, flat!.opacity)) body += `\n    <use href="#edge" stroke-width="${f(r.width)}" stroke-opacity="${r.alpha}"/>`
    body += `\n  </g>`
    text.filter((t) => !t.under).forEach(paint)
  } else text.forEach(paint)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}
</svg>
`
}
