/** Screen-space label anchors. Floor and furniture must not share one point or their glyphs overlap into an unreadable word. */
export function labelOffset(shape: string): { x: number; y: number } {
  if (shape === 'floor') return { x: -0.62, y: 0.28 }
  if (shape === 'wall') return { x: 0, y: 1.55 }
  return { x: 0, y: 1.95 }
}

export function anchorsOverlap(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 0.25
}

export interface LabelNode {
  element?: { parentNode: unknown; remove: () => void }
  children?: LabelNode[]
}

/** Drop CSS2D DOM nodes for this object and its children. Removing a parent group does not notify CSS2D children, so their elements would stay on screen. */
export function detachLabels(node: LabelNode): void {
  if (node.element && node.element.parentNode) node.element.remove()
  for (const child of node.children ?? []) detachLabels(child)
}

/** The log panel must follow a monotonic id. Length stops changing once the buffer is capped, so a length check freezes the view. */
export function shouldRedrawLog(shownSeq: number, latestSeq: number): boolean {
  return shownSeq !== latestSeq
}
