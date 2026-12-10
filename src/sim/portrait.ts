export interface PortraitBox {
  id: string
  name: string
  width: number
  height: number
}

export function containSprite(naturalW: number, naturalH: number, boxW: number, boxH: number): { width: number; height: number } {
  if (naturalW <= 0 || naturalH <= 0) return { width: boxW, height: boxH }
  if (naturalW <= boxW && naturalH <= boxH) return { width: naturalW, height: naturalH }
  const scale = Math.min(boxW / naturalW, boxH / naturalH)
  return { width: naturalW * scale, height: naturalH * scale }
}

export function uniformPortraitScale(boxes: { width: number; height: number }[], viewW: number, viewH: number): number {
  const needW = boxes.reduce((sum, box) => sum + box.width, 0)
  const needH = boxes.reduce((max, box) => Math.max(max, box.height), 0)
  if (needW <= 0 || needH <= 0 || viewW <= 0 || viewH <= 0) return 1
  return Math.min(1, viewW / needW, viewH / needH)
}
