import { describe, expect, it } from 'vitest';
import { FREE_IMAGE_LIMITS } from '../core/model';
import {
  chooseAnchor,
  clampFreeX,
  clampRotate,
  clampRotationAt,
  clampY,
  clampZ,
  cleanPlacementAttrs,
  fitFreeWidth,
  fitsPaper,
  FLOW_PLACEMENT,
  frontZ,
  maxFreeWidthAt,
  nearestAnchor,
  normaliseAngle,
  readPlacement,
  REANCHOR_DISTANCE,
  restack,
  settleRotation,
} from './placement';

const O = FREE_IMAGE_LIMITS.overhang;

describe('readPlacement', () => {
  it('treats a missing or unknown placement as the flow, whatever else is set', () => {
    expect(readPlacement(undefined)).toEqual(FLOW_PLACEMENT);
    expect(readPlacement({ hash: 'a', width: 0.5 })).toEqual(FLOW_PLACEMENT);
    expect(readPlacement({ placement: 'flow', x: 0.4, y: 1, rotate: 9, z: 3 })).toEqual(FLOW_PLACEMENT);
    expect(readPlacement({ placement: 'floating', x: 0.4 })).toEqual(FLOW_PLACEMENT);
  });

  it('reads a free placement and fills missing values with zero', () => {
    expect(readPlacement({ placement: 'free', x: 0.3, y: -0.5, rotate: -4, z: 2 })).toEqual({
      placement: 'free',
      x: 0.3,
      y: -0.5,
      rotate: -4,
      z: 2,
    });
    expect(readPlacement({ placement: 'free' })).toEqual({ placement: 'free', x: 0, y: 0, rotate: 0, z: 0 });
  });

  it('clamps out-of-range and malformed values', () => {
    expect(readPlacement({ placement: 'free', x: 9, y: -99, rotate: 300, z: 1e9 })).toEqual({
      placement: 'free',
      x: 1 + O,
      y: -FREE_IMAGE_LIMITS.y,
      rotate: FREE_IMAGE_LIMITS.rotate,
      z: FREE_IMAGE_LIMITS.z,
    });
    expect(readPlacement({ placement: 'free', x: 'left', y: Number.NaN, rotate: null, z: -3 })).toEqual({
      placement: 'free',
      x: 0,
      y: 0,
      rotate: 0,
      z: 0,
    });
  });
});

describe('cleanPlacementAttrs', () => {
  it('leaves attributes that are absent absent, so older letters load unchanged', () => {
    const attrs = { hash: 'h', alt: '', width: 0.65 };
    expect(cleanPlacementAttrs(attrs)).toEqual(attrs);
  });

  it('coerces present attributes into range', () => {
    expect(cleanPlacementAttrs({ placement: 'x', x: -5, y: 10, rotate: -45.04, z: 2.6 })).toEqual({
      placement: 'flow',
      x: -O,
      y: FREE_IMAGE_LIMITS.y,
      rotate: -FREE_IMAGE_LIMITS.rotate,
      z: 3,
    });
  });
});

describe('clamps', () => {
  it('rounds and bounds y, rotation and z', () => {
    expect(clampY(0.123456)).toBe(0.1235);
    expect(clampRotate(7.26)).toBe(7.3);
    expect(clampRotate(-21)).toBe(-20);
    expect(clampZ(4.4)).toBe(4);
  });
});

describe('free geometry', () => {
  it('lets an upright photo hang into the margin by the overhang and no further', () => {
    expect(clampFreeX(-1, 0.4, 1, 0)).toBeCloseTo(-O);
    expect(clampFreeX(5, 0.4, 1, 0)).toBeCloseTo(1 + O - 0.4);
    expect(clampFreeX(0.3, 0.4, 1, 0)).toBe(0.3);
  });

  it('keeps a turned photo’s corners on the paper too', () => {
    const x = clampFreeX(5, 0.4, 1.5, 20);
    expect(fitsPaper(x, 0.4, 1.5, 20)).toBe(true);
    expect(x).toBeLessThan(1 + O - 0.4);
  });

  it('narrows a turned photo that would otherwise be wider than the paper', () => {
    expect(fitFreeWidth(1, 0.66, 0)).toBe(1);
    const w = fitFreeWidth(1, 1.5, 20);
    expect(w).toBeLessThan(1);
    expect(fitsPaper(clampFreeX(0, w, 1.5, 20), w, 1.5, 20)).toBe(true);
  });

  it('centres a photo whose drawn box is as wide as the paper', () => {
    const w = fitFreeWidth(1, 1.5, 20);
    expect(clampFreeX(0, w, 1.5, 20) + w / 2).toBeCloseTo(0.5);
  });

  it('stops a corner resize at the paper’s edge', () => {
    expect(maxFreeWidthAt(0.6, 1, 0)).toBeCloseTo(1 + O - 0.6);
    expect(maxFreeWidthAt(0, 1, 0)).toBe(1);
    const w = maxFreeWidthAt(0.1, 1, 15);
    expect(fitsPaper(0.1, w, 1, 15)).toBe(true);
    expect(fitsPaper(0.1, w + 0.02, 1, 15)).toBe(false);
  });

  it('turns no further than the paper allows where the photo stands', () => {
    expect(clampRotationAt(15, 0.3, 0.4, 1)).toBe(15);
    const r = clampRotationAt(20, 1 + O - 0.5, 0.5, 1);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThan(20);
    expect(fitsPaper(1 + O - 0.5, 0.5, 1, r)).toBe(true);
    expect(clampRotationAt(-30, 0.3, 0.4, 1)).toBe(-20);
  });

  it('settles rotation upright when close, and to 5° steps when asked', () => {
    expect(normaliseAngle(350)).toBe(-10);
    expect(normaliseAngle(-190)).toBe(170);
    expect(settleRotation(1.2, false)).toBe(0);
    expect(settleRotation(7.34, false)).toBe(7.3);
    expect(settleRotation(7.4, true)).toBe(5);
    expect(settleRotation(-28, false)).toBe(-20);
  });
});

describe('re-anchoring', () => {
  const column = 600;
  const candidates = [
    { pos: 0, top: 0 },
    { pos: 10, top: 100 },
    { pos: 20, top: 400 },
    { pos: 30, top: 900 },
  ];

  it('keeps a photo at its anchor while no other place is nearer its top', () => {
    expect(chooseAnchor({ photoTop: 140, currentTop: 100, column, candidates })).toBeNull();
    expect(chooseAnchor({ photoTop: 20, currentTop: 0, column, candidates })).toBeNull();
    // Midway between two places, within the margin, it stays where it is.
    expect(chooseAnchor({ photoTop: 250 + REANCHOR_DISTANCE * column * 0.4, currentTop: 100, column, candidates })).toBeNull();
  });

  it('moves a photo to the place nearest its top, however short the move', () => {
    expect(chooseAnchor({ photoTop: 850, currentTop: 100, column, candidates })).toEqual({ pos: 30, top: 900 });
    expect(chooseAnchor({ photoTop: 380, currentTop: 900, column, candidates })).toEqual({ pos: 20, top: 400 });
    // Past one short block: nearer the place after it than its anchor before it.
    expect(chooseAnchor({ photoTop: 20, currentTop: 100, column, candidates })).toEqual({ pos: 0, top: 0 });
  });

  it('stays when no other place is closer than the current anchor', () => {
    const sparse = [
      { pos: 0, top: 0 },
      { pos: 10, top: 100 },
    ];
    expect(chooseAnchor({ photoTop: 1200, currentTop: 100, column, candidates: sparse })).toBeNull();
  });

  it('finds the nearest place for a drop, preferring the earlier on a tie', () => {
    expect(nearestAnchor(candidates, 260)).toEqual({ pos: 20, top: 400 });
    expect(nearestAnchor(candidates, 50)).toEqual({ pos: 0, top: 0 });
    expect(nearestAnchor([], 50)).toBeNull();
  });
});

describe('restack', () => {
  const items = [
    { pos: 1, z: 0 },
    { pos: 5, z: 1 },
    { pos: 9, z: 2 },
  ];
  const all = () => true;

  it('brings a photo above the next one it overlaps', () => {
    expect(restack(items, 1, 'forward', all)).toEqual(
      new Map([
        [5, 0],
        [1, 1],
      ]),
    );
  });

  it('skips photos it does not overlap', () => {
    const touches = (a: number, b: number) => (a === 9 && b === 1) || (a === 1 && b === 9);
    expect(restack(items, 1, 'forward', touches)).toEqual(
      new Map([
        [5, 0],
        [9, 1],
        [1, 2],
      ]),
    );
  });

  it('sends a photo back below the next one it overlaps', () => {
    expect(restack(items, 9, 'back', all)).toEqual(
      new Map([
        [9, 1],
        [5, 2],
      ]),
    );
  });

  it('does nothing at the front or the back', () => {
    expect(restack(items, 9, 'forward', all)).toBeNull();
    expect(restack(items, 1, 'back', all)).toBeNull();
    expect(restack(items, 4, 'back', all)).toBeNull();
  });

  it('orders equal z by document position and renumbers from zero', () => {
    const tied = [
      { pos: 3, z: 7 },
      { pos: 8, z: 7 },
    ];
    expect(restack(tied, 3, 'forward', all)).toEqual(
      new Map([
        [8, 0],
        [3, 1],
      ]),
    );
  });

  it('puts a newly freed photo on top', () => {
    expect(frontZ([])).toBe(0);
    expect(frontZ(items)).toBe(3);
  });
});
