import { describe, expect, it } from 'vitest';
import { CARD_LARGE, CARD_SMALL, GRID_UNIT, deskGrid } from './deskGrid';

const desk = (total: number, visible = total, available = 1344) => deskGrid({ available, total, visible, compact: false });

describe('deskGrid', () => {
  it('lays a few notes out large, as a centred group as wide as they are', () => {
    expect(desk(1)).toMatchObject({ columns: 1, card: CARD_LARGE, size: 'large', width: 288 });
    expect(desk(4)).toMatchObject({ columns: 4, card: CARD_LARGE, width: 4 * 288 + 3 * 24 });
  });

  it('steps down to the small size from the fifth note, spanning about what four large cards did', () => {
    const four = desk(4);
    const five = desk(5);
    expect(five).toMatchObject({ columns: 5, card: CARD_SMALL, size: 'small' });
    expect(Math.abs(five.width - four.width)).toBeLessThanOrEqual(2 * GRID_UNIT);
  });

  it('keeps every column and gutter on the dot grid', () => {
    for (const grid of [desk(2), desk(30)]) {
      expect((grid.card + grid.gap) % GRID_UNIT).toBe(0);
      expect(((grid.card * 4) / 3) % GRID_UNIT).toBe(0);
    }
  });

  it('sizes cards by every note held, so a filter never resizes them', () => {
    expect(desk(30, 2)).toMatchObject({ card: CARD_SMALL, columns: 5 });
    expect(desk(3, 1)).toMatchObject({ card: CARD_LARGE, columns: 1 });
  });

  it('never exceeds six columns, nor fewer than one', () => {
    expect(desk(30, 30, 3000).columns).toBe(6);
    expect(desk(30, 30, 100).columns).toBe(1);
  });

  it('fills a phone with two fluid columns', () => {
    expect(deskGrid({ available: 358, total: 30, visible: 30, compact: true })).toMatchObject({ columns: 2, card: 173, gap: 12 });
    expect(deskGrid({ available: 358, total: 1, visible: 1, compact: true })).toMatchObject({ columns: 1, card: 173 });
  });
});
