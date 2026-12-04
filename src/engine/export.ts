import { clipData, glowRings, pathData, svgDocument, type FlatShape, type Frame, type SvgImage, type TextPaint, type TypeClip } from './svg'
import type { BezierLoop } from './types'

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const svgBlob = (text: TextPaint[], frame: Frame, bg: string | null, image?: SvgImage, typeClip?: TypeClip, flat?: FlatShape, under: FlatShape[] = []) =>
  new Blob([svgDocument(text, frame, bg, image, typeClip, flat, under)], { type: 'image/svg+xml' })

/** `backdrop` is the board without its type (ground plus photo); when given it replaces the flat ground. An empty `text` leaves the type out. */
export function drawToCanvas(
  ctx: CanvasRenderingContext2D,
  text: TextPaint[],
  frame: Frame,
  bg: string | null,
  backdrop?: HTMLCanvasElement | null,
  typeClip?: TypeClip | null,
  glow?: FlatShape | null,
) {
  const w = frame.w * frame.scale
  const h = frame.h * frame.scale
  if (backdrop) {
    ctx.drawImage(backdrop, 0, 0, w, h)
  } else if (bg) {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, w, h)
  } else {
    ctx.clearRect(0, 0, w, h)
  }
  if (!text.length && !glow?.glow) return
  const hide = typeClip ? new Path2D(clipData(typeClip, frame)) : null
  const show = typeClip ? new Path2D(clipData({ ...typeClip, inverse: !typeClip.inverse }, frame)) : null
  const paint = (t: TextPaint) => {
    if (t.glow) return drawGlow(ctx, { loops: t.loops, fill: t.fill, glow: t.glow, opacity: t.opacity }, frame)
    const d = new Path2D(pathData(t.loops, frame))
    ctx.save()
    if (hide && t.behind) ctx.clip(hide, 'evenodd')
    ctx.globalAlpha = t.opacity ?? 1
    ctx.fillStyle = t.fill
    ctx.fill(d)
    ctx.restore()
    if (show && t.behind && t.through) {
      ctx.save()
      ctx.clip(show, 'evenodd')
      ctx.fillStyle = t.through
      ctx.fill(d)
      ctx.restore()
    }
  }
  if (!glow?.glow) return text.forEach(paint)
  text.filter((t) => t.under).forEach(paint)
  drawGlow(ctx, glow, frame)
  text.filter((t) => !t.under).forEach(paint)
}

/** A glowing shape onto a canvas, in output pixels. */
export function drawGlow(ctx: CanvasRenderingContext2D, glow: FlatShape, frame: Frame) {
  const edge = new Path2D(pathData(glow.loops, frame))
  ctx.save()
  ctx.clip(edge)
  ctx.strokeStyle = glow.fill
  ctx.lineJoin = 'round'
  for (const r of glowRings((glow.glow ?? 0) * frame.scale, glow.opacity)) {
    ctx.globalAlpha = r.alpha
    ctx.lineWidth = r.width
    ctx.stroke(edge)
  }
  ctx.restore()
}

export function pngBlob(
  text: TextPaint[],
  frame: Frame,
  bg: string | null,
  density = 2,
  backdrop?: HTMLCanvasElement | null,
  typeClip?: TypeClip | null,
  glow?: FlatShape | null,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(frame.w * frame.scale * density)
  canvas.height = Math.ceil(frame.h * frame.scale * density)
  const ctx = canvas.getContext('2d')!
  ctx.scale(density, density)
  drawToCanvas(ctx, text, frame, bg, backdrop, typeClip, glow)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png'))
}

const rgb = (hex: string) => {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(' ')
}

export interface PdfImage {
  /** JPEG file bytes; PDF stores them as they are. */
  jpeg: Uint8Array
  width: number
  height: number
  /** Shape the picture is cropped to, in engine space. */
  clip?: BezierLoop[]
  /** 0..1, unset is solid. */
  opacity?: number
}

/**
 * A one-page PDF written by hand: the type is the same cubics as the SVG, as native path operators.
 * A photo, when there is one, goes in as a full-page JPEG underneath; the type stays vector on top.
 */
export function pdfBlob(text: TextPaint[], frame: Frame, bg: string | null, image?: PdfImage, typeClip?: TypeClip, flat?: FlatShape, under: FlatShape[] = []): Blob {
  const w = frame.w * frame.scale
  const h = frame.h * frame.scale
  const n = (v: number) => v.toFixed(2)
  const X = (v: number) => n((v - frame.x) * frame.scale)
  const Y = (v: number) => n(h - (v - frame.y) * frame.scale)
  const path = (ls: BezierLoop[]) => {
    let p = ''
    for (const l of ls) {
      p += `${X(l.start.x)} ${Y(l.start.y)} m\n`
      for (const s of l.segs) p += `${X(s.c1.x)} ${Y(s.c1.y)} ${X(s.c2.x)} ${Y(s.c2.y)} ${X(s.p.x)} ${Y(s.p.y)} c\n`
      p += 'h\n'
    }
    return p
  }
  // See-through paint needs a graphics state per opacity; solid paint needs none.
  const states = new Map<number, string>()
  const gs = (a: number | undefined) => {
    if (a === undefined || a >= 1) return ''
    if (!states.has(a)) states.set(a, `G${states.size}`)
    return `/${states.get(a)} gs\n`
  }
  let c = ''
  const faded = !!image && (image.opacity ?? 1) < 1
  if (bg && !(image && !image.clip && !faded)) c += `${rgb(bg)} rg\n0 0 ${n(w)} ${n(h)} re\nf\n`
  for (const u of under) c += `${rgb(u.fill)} rg\n${path(u.loops)}f\n`
  if (image) c += `q\n${gs(image.opacity)}${image.clip ? `${path(image.clip)}W n\n` : ''}${n(w)} 0 0 ${n(h)} 0 0 cm\n/Im0 Do\nQ\n`
  const glowing = !!flat?.glow
  if (flat && !glowing) c += `${rgb(flat.fill)} rg\n${path(flat.loops)}f\n`
  // Even-odd clip: for an inverse clip the board rectangle goes in first, so the outlines become holes.
  const clipOf = (inverse: boolean) => (typeClip ? `${inverse ? `0 0 ${n(w)} ${n(h)} re\n` : ''}${path(typeClip.loops)}W* n\n` : '')
  const hide = clipOf(!!typeClip?.inverse)
  const show = clipOf(!typeClip?.inverse)
  const rings = (loops: BezierLoop[], fill: string, glow: number, opacity?: number) => {
    const edge = path(loops)
    c += `q\n${edge}W n\n${rgb(fill)} RG\n1 j\n`
    for (const r of glowRings(glow * frame.scale, opacity)) c += `${gs(r.alpha)}${n(r.width)} w\n${edge}S\n`
    c += 'Q\n'
  }
  const paint = (t: TextPaint) => {
    if (t.glow) return rings(t.loops, t.fill, t.glow, t.opacity)
    const fill = `${rgb(t.fill)} rg\n${path(t.loops)}f\n`
    const a = gs(t.opacity)
    c += hide && t.behind ? `q\n${hide}${a}${fill}Q\n` : a ? `q\n${a}${fill}Q\n` : fill
    if (hide && t.behind && t.through) c += `q\n${show}${rgb(t.through)} rg\n${path(t.loops)}f\nQ\n`
  }
  if (glowing) {
    text.filter((t) => t.under).forEach(paint)
    rings(flat!.loops, flat!.fill, flat!.glow!, flat!.opacity)
    text.filter((t) => !t.under).forEach(paint)
  } else text.forEach(paint)

  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  let length = 0
  const push = (data: string | Uint8Array) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data
    parts.push(bytes)
    length += bytes.length
  }
  const offsets: number[] = []
  const object = (body: (string | Uint8Array)[]) => {
    offsets.push(length)
    push(`${offsets.length} 0 obj\n`)
    body.forEach(push)
    push('\nendobj\n')
  }

  push('%PDF-1.4\n')
  object(['<< /Type /Catalog /Pages 2 0 R >>'])
  object(['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'])
  object([`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(w)} ${n(h)}] /Contents 4 0 R /Resources << ${image ? '/XObject << /Im0 5 0 R >> ' : ''}${states.size ? `/ExtGState << ${[...states].map(([a, name]) => `/${name} << /ca ${a} /CA ${a} >>`).join(' ')} >> ` : ''}>> >>`])
  object([`<< /Length ${enc.encode(c).length} >>\nstream\n${c}endstream`])
  if (image) {
    object([
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>\nstream\n`,
      image.jpeg,
      '\nendstream',
    ])
  }
  const xref = length
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`)
  for (const o of offsets) push(`${String(o).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
