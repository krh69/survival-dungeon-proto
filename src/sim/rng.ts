export class Rng {
  state: number
  /** Values in 0..1 consumed by hit, encounter, flee, and ambush rolls only. */
  queue: number[] = []

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1
  }

  /** Unqueued noise (movement, maze-independent wander). */
  next(): number {
    let a = this.state | 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    this.state = a >>> 0
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Combat / encounter roll. A queued value wins over the seed stream. */
  nextRoll(): number {
    if (this.queue.length) return this.queue.shift() as number
    return this.next()
  }
}
