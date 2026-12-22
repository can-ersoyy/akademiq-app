/**
 * Decides when a hard press turns the pen into the eraser. A single spike is ignored: the
 * pressure has to stay above the level for a moment. Lifting the pen returns to writing.
 */
export class PressWatch {
  private since = -1
  private calm = 0
  private start = -1
  erasing = false
  constructor(private level: number, private hold = 35) {}
  /** Feeds one sample. Returns true at the moment the eraser takes over. */
  feed(pressure: number, time: number, index: number): boolean {
    if (this.start < 0) this.start = time
    if (this.erasing) return false
    if (pressure < this.level * 0.85) this.calm = index
    if (pressure >= this.level) {
      if (this.since < 0) this.since = time
      if (time - this.since >= this.hold) { this.erasing = true; return true }
    } else this.since = -1
    return false
  }
  /** Number of points that were normal writing before the press, or 0 if the press came right away. */
  keep(time: number): number { return time - this.start > 220 && this.calm >= 4 ? this.calm + 1 : 0 }
}
