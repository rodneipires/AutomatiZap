/**
 * Ordering for the personal task board.
 *
 * Tasks store a fractional `position`. Dropping a task between two others
 * gives it the midpoint of its neighbours, so a move writes one row only.
 * When a gap gets too small, the whole stage is renumbered on the server
 * (public.renumber_task_stage), which also covers tasks not loaded yet.
 *
 * Columns are loaded in pages, from the top. So the loaded part of a
 * column is always its true beginning; what may be missing is the tail.
 */

export const POSITION_STEP = 1024;
/** Below this gap, ask the server to renumber the stage. */
export const MIN_GAP = 1e-6;

/** Position for an item placed between `before` and `after` (either may be absent). */
export function positionBetween(
  before?: number | null,
  after?: number | null
): number {
  const hasBefore = before !== undefined && before !== null;
  const hasAfter = after !== undefined && after !== null;
  if (!hasBefore && !hasAfter) return POSITION_STEP;
  if (!hasBefore) return after! - POSITION_STEP;
  if (!hasAfter) return before! + POSITION_STEP;
  return (before! + after!) / 2;
}

export interface Positioned {
  id: string;
  position: number;
}

export interface DropResult {
  position: number;
  /** The new gap is too small: renumber the stage after saving. */
  needsRenumber: boolean;
}

/**
 * Where an item lands when dropped at `index` of a column.
 * `column` = the LOADED part of the target column, sorted by position,
 * without the moved item. `nextHidden` = position of the first task of
 * that column that isn't loaded yet (null when the column is complete),
 * so a drop at the bottom of a partial column still lands before it.
 */
export function positionForDrop(
  column: Positioned[],
  index: number,
  nextHidden: number | null = null
): DropResult {
  const i = Math.max(0, Math.min(index, column.length));
  const before = i > 0 ? column[i - 1].position : null;
  const after = i < column.length ? column[i].position : nextHidden;
  const position = positionBetween(before, after);
  const needsRenumber =
    (before !== null && Math.abs(position - before) < MIN_GAP) ||
    (after !== null && Math.abs(after - position) < MIN_GAP);
  return { position, needsRenumber };
}

/**
 * Position for a task placed at the TOP of a column. The loaded part of a
 * column always starts at its true first task, so this is correct even
 * when the column is only partly loaded.
 */
export function positionForTop(column: Positioned[]): number {
  const first = column.reduce<number | null>(
    (min, c) => (min === null || c.position < min ? c.position : min),
    null
  );
  return positionBetween(null, first);
}
