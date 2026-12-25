/**
 * Snapshot-based undo/redo. States are cloned on the way in and out so callers
 * can never mutate history by accident.
 */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private present: T;

  constructor(initial: T, private readonly limit = 30) {
    this.present = structuredClone(initial);
  }

  /** Records a new state. The previous present becomes undoable. */
  push(next: T): void {
    this.past.push(structuredClone(this.present));
    if (this.past.length > this.limit) this.past.shift();
    this.present = structuredClone(next);
    this.future = [];
  }

  /**
   * Seeds an earlier state as the undo target without changing the present.
   * Used when a batch edit is first applied to a photo that is not open, so
   * switching to it later still offers one-step undo.
   */
  seedPast(previous: T): void {
    this.past.push(structuredClone(previous));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(structuredClone(this.present));
    this.present = prev;
    return structuredClone(prev);
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(structuredClone(this.present));
    this.present = next;
    return structuredClone(next);
  }

  get current(): T {
    return structuredClone(this.present);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get depth(): number {
    return this.past.length;
  }
}
