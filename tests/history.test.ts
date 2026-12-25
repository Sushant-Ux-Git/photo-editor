import { describe, expect, it } from "vitest";
import { History } from "../src/core/history";

describe("History.seedPast", () => {
  it("adds an undo target without changing the present", () => {
    const history = new History({ edits: 2 });
    history.seedPast({ edits: 1 });
    expect(history.current).toEqual({ edits: 2 });
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toEqual({ edits: 1 });
    expect(history.current).toEqual({ edits: 1 });
    expect(history.redo()).toEqual({ edits: 2 });
  });

  it("clones the seeded state so later mutation cannot leak in", () => {
    const history = new History({ edits: 1, tags: ["a"] });
    const previous = { edits: 0, tags: ["old"] };
    history.seedPast(previous);
    previous.tags.push("mutated");
    expect(history.undo()).toEqual({ edits: 0, tags: ["old"] });
  });

  it("clears redo and respects the snapshot limit", () => {
    const history = new History(0, 2);
    history.push(1);
    history.push(2);
    history.push(3); // past: [1, 2], present: 3
    history.undo(); // present: 2, future: [3]
    history.push(9); // past: [1, 2], present: 9
    history.undo(); // present: 2, future: [9]
    history.seedPast(0);
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toEqual(0);
  });
});
