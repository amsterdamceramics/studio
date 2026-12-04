import { contour, gaussian, type Field } from './field'
import { fitClosed } from './fit'
import { resample, taubin } from './smooth'
import type { Frame } from './svg'
import type { BezierLoop } from './types'

/**
 * Clay windows: where the photo shows on a board that is otherwise flat ground.
 *
 * A smooth field drifts across the board and is cut at a level, which is how the type gets its
 * outline too, so the shape splits, merges and wanders as one soft material. The result is a set
 * of vector outlines per frame, used as a clip for the photo and (inverted) for the type, so the
 * moving shape hides the type as it passes and every export keeps it as clean vectors.
 */

export type WindowStyle = 'roam' | 'open' | 'cover' | 'islands' | 'clouds'

export const WINDOW_STYLES: { id: WindowStyle; label: string; hint: string }[] = [
  { id: 'roam', label: 'Roaming window', hint: 'The photo shows through one opening that wanders over the board, changing shape as it goes' },
  { id: 'open', label: 'Opening and closing', hint: 'An opening grows from the middle to show the photo, breaks up at its edge, and closes again' },
  { id: 'cover', label: 'Drifting cover', hint: 'The photo fills the board and flat patches of the ground colour drift across it' },
  { id: 'islands', label: 'Islands', hint: 'Several small openings, each showing a different part of the photo' },
  { id: 'clouds', label: 'Clouds', hint: 'Scalloped clouds of overlapping circles that swell and drift' },
]

export interface WindowShape {
  style: WindowStyle
  /** 0..1: how much of the photo shows. 0.5 is the designed amount. */
  size: number
  /** Picks which drifting pattern is used. */
  seed: number
  /** 0..1: 0 keeps every tip, neck and droplet; 1 leaves a few smooth pebbles. */
  round: number
  /** Islands only, 0..1: 1 scatters them over the whole board; lower gathers them into one group that drifts around together. */
  spread?: number
}

const TAU = Math.PI * 2

function makeNoise(seed: number) {
  const lattice = (x: number, y: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + seed * 53.3) * 43758.5453
    return v - Math.floor(v)
  }
  return (x: number, y: number) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const fx = x - xi
    const fy = y - yi
    const u = fx * fx * (3 - 2 * fx)
    const v = fy * fy * (3 - 2 * fy)
    return (lattice(xi, yi) * (1 - u) + lattice(xi + 1, yi) * u) * (1 - v) + (lattice(xi, yi + 1) * (1 - u) + lattice(xi + 1, yi + 1) * u) * v
  }
}

/** The region of the board where the photo shows, at a loop phase, as outlines in the frame's engine space. */
export function clayWindow(frame: Frame, shape: WindowShape, phase: number): BezierLoop[] {
  if (shape.style === 'clouds') return clouds(frame, shape, phase)
  // The field is smooth, so a coarse grid is enough: the outline is found between samples.
  const cell = frame.w / 96
  const round = Math.min(1, Math.max(0, shape.round))
  // Rounding is the type's own recipe applied to the window: blur the shape, cut it again. Nothing
  // can then curve tighter than the blur allows, which is what makes the type read as clay.
  const sigma = round * 4.2
  // The field has to carry on past the board by the blur's reach, or shapes would round off at the edge.
  const pad = 2 + Math.ceil(sigma * 3)
  const gw = Math.ceil(frame.w / cell) + 1 + pad * 2
  const gh = Math.ceil(frame.h / cell) + 1 + pad * 2
  const data = new Float32Array(gw * gh)
  const noise = makeNoise(shape.seed)
  const a = phase * TAU
  // Everything drifts along closed paths, so phase 0 and 1 are the same frame.
  const ca = 0.55 * Math.cos(a)
  const sa = 0.55 * Math.sin(a)
  // The shape keeps changing because the field is two large layers moving against each other:
  // where they reinforce each other moves around, so lumps swell, meet and part instead of gliding
  // along as one fixed pattern. That is true at every roundness. The third, finer layer only draws
  // tips and droplets, so it is the one roundness fades out.
  const detail = 0.38 * (1 - round)
  const drift = (u: number, v: number, scale: number) => {
    const one = noise(u * scale + ca, v * scale + sa)
    // Exactly opposite the first layer, so the two cancel as a slide and what is left is change of form.
    const two = noise(u * scale * 1.27 + 11.3 - ca * 1.27, v * scale * 1.27 + 5.7 - sa * 1.27)
    // Two layers averaged would be flatter than one, so the sum is scaled to keep the same contrast.
    const large = 0.5 + (one + two - 1) * 0.7071
    return large * (1 - detail) + noise(u * scale * 2.1 + 7 - 1.25 * sa, v * scale * 2.1 + 3 + 1.25 * ca) * detail
  }

  const H = frame.h / frame.w
  const bias = (shape.size - 0.5) * 0.5
  const swell = 0.5 - 0.5 * Math.cos(a)
  const cx = 0.5 + 0.26 * Math.cos(a)
  const cy = H * (0.45 + 0.24 * Math.sin(a * 2))
  // Where gathered islands sit: a group that tours the board on its own closed path, so the loop still closes.
  const gather = 1 - Math.min(1, Math.max(0, shape.spread ?? 1))
  const groupX = 0.5 + 0.22 * Math.sin(a)
  const groupY = H * (0.5 + 0.2 * Math.sin(a * 2 + 0.6))
  // The group's reach shrinks as it gathers, but never so far that it is a single blob.
  const reach = 0.62 - 0.3 * gather

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const k = gy * gw + gx
      // A rim outside the board is forced empty so every outline closes; the board clips it off anyway.
      if (gx === 0 || gy === 0 || gx === gw - 1 || gy === gh - 1) {
        data[k] = -1
        continue
      }
      // Board coordinates in units of its width.
      const u = ((gx - pad) * cell) / frame.w
      const v = ((gy - pad) * cell) / frame.w
      let f: number
      if (shape.style === 'roam') {
        const near = 1 - Math.hypot(u - cx, v - cy) / 0.62
        f = near * 0.75 + (drift(u, v, 3.2) - 0.5) * 0.9 - 0.42
      } else if (shape.style === 'open') {
        const near = 1 - Math.hypot(u - 0.5, (v - H * 0.48) * 0.85) / 0.8
        f = near + (drift(u, v, 3.6) - 0.5) * 0.7 - (0.95 - 0.6 * swell)
      } else if (shape.style === 'cover') {
        f = 0.52 - drift(u, v, 4.2)
      } else {
        const scattered = drift(u, v, 5.5) - 0.6
        if (gather > 0) {
          // The same islands, but raised near the group's centre and sunk away from it, so they cluster
          // and travel together, leaving open ground for the photo and the type.
          const d = Math.hypot(u - groupX, (v - groupY) * 0.8) / reach
          const near = Math.exp(-d * d * 1.6)
          f = scattered + gather * (near * 0.8 - 0.4)
        } else {
          f = scattered
        }
      }
      data[k] = f + bias
    }
  }

  let field: Field = { data, w: gw, h: gh, x0: frame.x - pad * cell, y0: frame.y - pad * cell, cell }
  let level = 0
  if (sigma > 0.05) {
    // Turn the field into "inside or outside" with a soft edge, blur that, and cut it at half.
    for (let k = 0; k < data.length; k++) {
      const t = Math.min(1, Math.max(0, data[k] / 0.06 + 0.5))
      data[k] = t * t * (3 - 2 * t)
    }
    field = gaussian(field, sigma)
    level = 0.5
  }
  const step = frame.w / 220
  const loops: BezierLoop[] = []
  for (const poly of contour(field, level)) {
    if (poly.length < 8) continue
    loops.push(fitClosed(taubin(resample(poly, step), 3), frame.w * 0.0012))
  }
  return loops
}

/**
 * Clouds: circles on a loose grid, each sized by a slow noise field, merged into one outline. Where the
 * field is high they reach full size and overlap into scalloped clouds; where it is low they shrink away.
 * The noise drifts round a closed path, so clouds swell and part and the loop still closes.
 */
function clouds(frame: Frame, shape: WindowShape, phase: number): BezierLoop[] {
  const H = frame.h / frame.w
  const noise = makeNoise(shape.seed)
  const a = phase * TAU
  // Roundness sets the circle size: low gives many small scallops, high a few big puffs.
  const round = Math.min(1, Math.max(0, shape.round))
  const s = 0.07 + 0.1 * round
  const R = s * 0.68
  const bias = (shape.size - 0.5) * 0.6
  const ca = 0.45 * Math.cos(a)
  const sa = 0.45 * Math.sin(a)
  const region = (u: number, v: number) => noise(u * 2.4 + ca, v * 2.4 + sa) - 0.5 + bias
  const circles: { x: number; y: number; r: number }[] = []
  for (let j = -1; j * s < H + s; j++) {
    for (let i = -1; i * s < 1 + s; i++) {
      // Every other row shifted half a step, and a little jitter, so the scallops do not line up.
      const jx = (noise(i * 7.13 + 1.7, j * 3.31) - 0.5) * 0.5 * s
      const jy = (noise(i * 2.71, j * 5.17 + 9.1) - 0.5) * 0.5 * s
      const x = (i + (j & 1) * 0.5) * s + jx
      const y = j * s * 0.87 + jy
      const t = Math.min(1, Math.max(0, region(x, y) / 0.05 + 0.5))
      const r = R * t * t * (3 - 2 * t)
      if (r > R * 0.35) circles.push({ x, y, r })
    }
  }
  const cell = frame.w / 220
  const pad = 2
  const gw = Math.ceil(frame.w / cell) + 1 + pad * 2
  const gh = Math.ceil(frame.h / cell) + 1 + pad * 2
  const data = new Float32Array(gw * gh).fill(-R)
  // Each circle raises the field around it; the outline is where the highest circle meets zero.
  for (const c of circles) {
    const cx = (c.x * frame.w) / cell + pad
    const cy = (c.y * frame.w) / cell + pad
    const rc = (c.r * frame.w) / cell + 2
    for (let gy = Math.max(1, Math.floor(cy - rc)); gy <= Math.min(gh - 2, Math.ceil(cy + rc)); gy++) {
      for (let gx = Math.max(1, Math.floor(cx - rc)); gx <= Math.min(gw - 2, Math.ceil(cx + rc)); gx++) {
        const k = gy * gw + gx
        const f = c.r - (Math.hypot(gx - cx, gy - cy) * cell) / frame.w
        if (f > data[k]) data[k] = f
      }
    }
  }
  const field: Field = { data, w: gw, h: gh, x0: frame.x - pad * cell, y0: frame.y - pad * cell, cell }
  const step = frame.w / 300
  const loops: BezierLoop[] = []
  for (const poly of contour(field, 0)) {
    if (poly.length < 6) continue
    loops.push(fitClosed(resample(poly, step), frame.w * 0.0008))
  }
  return loops
}
