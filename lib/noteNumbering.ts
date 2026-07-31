import type { Note } from "./types";

/**
 * Calculate sequential numbers for numbered notes at each indent level.
 * Resets when a note at the same or shallower level uses a different type.
 *
 * Shared by the book editor, the markdown export, and the Smart Import
 * preview: a preview that numbers notes differently from the editor that
 * eventually renders them is a preview the reader can't trust.
 */
export function buildNumberMap(notes: Note[]): Map<string, number> {
  const counters = [0, 0, 0];
  const map = new Map<string, number>();
  for (const note of notes) {
    const lvl = Math.min(note.indent ?? 0, 2);
    if ((note.type ?? "bullet") === "numbered") {
      counters[lvl]++;
      // Reset deeper levels when this level increments
      for (let i = lvl + 1; i <= 2; i++) counters[i] = 0;
      map.set(note.id, counters[lvl]);
    } else {
      // A bullet at this level resets the numbered counter at this level
      counters[lvl] = 0;
      for (let i = lvl + 1; i <= 2; i++) counters[i] = 0;
    }
  }
  return map;
}
