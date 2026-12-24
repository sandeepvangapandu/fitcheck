import { describe, expect, it } from 'vitest';
import { averageLuma, checkFrame, TurnTracker, type Landmark } from './scan-coach';

function pose(change: (points: Landmark[]) => void): Landmark[] {
  const points = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  points[0] = { x: 0.5, y: 0.16, visibility: 1 };
  points[2] = { x: 0.46, y: 0.18, visibility: 1 };
  points[5] = { x: 0.54, y: 0.18, visibility: 1 };
  points[11] = { x: 0.35, y: 0.3, visibility: 1 };
  points[12] = { x: 0.65, y: 0.3, visibility: 1 };
  points[15] = { x: 0.22, y: 0.38, visibility: 1 };
  points[16] = { x: 0.78, y: 0.38, visibility: 1 };
  points[23] = { x: 0.43, y: 0.58, visibility: 1 };
  points[24] = { x: 0.57, y: 0.58, visibility: 1 };
  for (const index of [27, 28, 29, 30, 31, 32]) points[index] = { x: index % 2 ? 0.56 : 0.44, y: 0.9, visibility: 1 };
  change(points);
  return points;
}

describe('scan coach', () => {
  it('accepts one person with arms out and the whole body visible', () => {
    expect(checkFrame([pose(() => undefined)], 400, 700, 120).issue).toBeNull();
  });

  it('rejects darkness, a second person, cut-off feet, and arms down', () => {
    const standing = pose(() => undefined);
    expect(checkFrame([standing], 400, 700, 20).issue).toBe('dark');
    expect(checkFrame([standing, standing], 400, 700, 120).issue).toBe('two');
    const cropped = pose((points) => { points[27].y = 0.99; points[28].y = 0.99; });
    expect(checkFrame([cropped], 400, 700, 120).issue).toBe('feet');
    const armsDown = pose((points) => {
      points[15] = { x: 0.43, y: 0.5, visibility: 1 };
      points[16] = { x: 0.57, y: 0.5, visibility: 1 };
    });
    expect(checkFrame([armsDown], 400, 700, 120).issue).toBe('arms');
  });

  it('reads a dark frame as dark and a lit frame as lit', () => {
    const dark = new Uint8ClampedArray(16);
    dark.fill(10);
    const lit = new Uint8ClampedArray(16);
    lit.fill(180);
    expect(averageLuma(dark)).toBeLessThan(40);
    expect(averageLuma(lit)).toBeGreaterThan(40);
    expect(averageLuma(new Uint8ClampedArray(0))).toBe(0);
  });

  it('completes a turn only after front, side, back, side, and front', () => {
    const turn = new TurnTracker();
    const wide = { issue: null, width: 0.4, faceVisible: true, facing: true };
    for (let i = 0; i < 6; i += 1) turn.learn(0.4);
    const feed = (check: Parameters<TurnTracker['update']>[0], count: number) => {
      let stage = 0;
      for (let frame = 0; frame < count; frame += 1) stage = turn.update(check);
      return stage;
    };
    expect(feed({ ...wide, width: 0.25, faceVisible: false }, 8)).toBe(1);
    expect(feed(wide, 8)).toBe(2);
    expect(feed({ ...wide, width: 0.25, faceVisible: false }, 8)).toBe(3);
    expect(feed({ ...wide, faceVisible: false }, 8)).toBe(3);
    expect(feed(wide, 8)).toBe(4);
  });
});
