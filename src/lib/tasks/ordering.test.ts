import { describe, expect, it } from 'vitest';
import {
  MIN_GAP,
  POSITION_STEP,
  positionBetween,
  positionForDrop,
  positionForTop,
} from './ordering';

const col = (...positions: number[]) =>
  positions.map((position, i) => ({ id: `t${i}`, position }));

describe('positionBetween', () => {
  it('handles empty, start, end and middle', () => {
    expect(positionBetween()).toBe(POSITION_STEP);
    expect(positionBetween(null, 100)).toBe(100 - POSITION_STEP);
    expect(positionBetween(100, null)).toBe(100 + POSITION_STEP);
    expect(positionBetween(100, 200)).toBe(150);
  });
});

describe('positionForDrop', () => {
  it('drops into an empty column', () => {
    expect(positionForDrop([], 0)).toEqual({
      position: POSITION_STEP,
      needsRenumber: false,
    });
  });

  it('drops at the top, middle and bottom', () => {
    const c = col(1000, 2000, 3000);
    expect(positionForDrop(c, 0).position).toBeLessThan(1000);
    expect(positionForDrop(c, 1).position).toBe(1500);
    expect(positionForDrop(c, 3).position).toBeGreaterThan(3000);
  });

  it('clamps out-of-range indexes', () => {
    const c = col(1000, 2000);
    expect(positionForDrop(c, 99).position).toBeGreaterThan(2000);
    expect(positionForDrop(c, -5).position).toBeLessThan(1000);
  });

  it('lands before the first hidden task when dropped at the bottom of a partial column', () => {
    // Loaded: 1000, 2000. Not loaded yet: 2500, 9000...
    const r = positionForDrop(col(1000, 2000), 2, 2500);
    expect(r.position).toBeGreaterThan(2000);
    expect(r.position).toBeLessThan(2500);
  });

  it('asks for a renumber once the gap gets too small, and never reorders before that', () => {
    let column = col(1000, 2000);
    let asked = false;
    for (let n = 0; n < 80 && !asked; n++) {
      const r = positionForDrop(column, 1);
      asked = r.needsRenumber;
      // Even the last midpoint still sits strictly between its neighbours.
      expect(r.position).toBeGreaterThan(column[0].position);
      expect(r.position).toBeLessThan(column[1].position);
      column = [
        column[0],
        { id: `n${n}`, position: r.position },
        ...column.slice(1),
      ];
    }
    expect(asked).toBe(true);
    expect(column[1].position - column[0].position).toBeLessThan(MIN_GAP * 2);
  });
});

describe('positionForTop', () => {
  it('goes before the lowest position', () => {
    expect(positionForTop([])).toBe(POSITION_STEP);
    expect(positionForTop(col(500, 30, 900))).toBe(30 - POSITION_STEP);
  });
});
