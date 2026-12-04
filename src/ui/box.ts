/** A text's box before turning, in board pixels, and how far it is turned. */
export interface TextBox {
  id: number
  x: number
  y: number
  w: number
  h: number
  rotate?: number
  /** The text's size, for scaling it from a corner. */
  fontSize?: number
}
/** The upright box that holds a turned text box: what it snaps, places and overflows by. */
export function outer(b: TextBox) {
  const a = ((b.rotate ?? 0) * Math.PI) / 180
  const w = Math.abs(b.w * Math.cos(a)) + Math.abs(b.h * Math.sin(a))
  const h = Math.abs(b.w * Math.sin(a)) + Math.abs(b.h * Math.cos(a))
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }
}
