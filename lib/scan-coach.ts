/** Live turn checks. Landmarks are normalised 0–1 in the camera frame. */

export type Landmark = { x: number; y: number; visibility?: number };
export type Issue = 'dark' | 'none' | 'back_up' | 'feet' | 'head' | 'closer' | 'move_left' | 'move_right' | 'two' | 'arms';
export type FrameCheck = {
  issue: Issue | null;
  width: number | null;
  faceVisible: boolean;
  facing: boolean;
};

export const ISSUE_TEXT: Record<Issue, string> = {
  dark: 'Turn on a light',
  none: 'Step into the frame',
  back_up: 'Step back so your head and feet show',
  feet: 'Step back. Your feet are cut off',
  head: 'Step back. Your head is cut off',
  closer: 'Come one step closer',
  move_left: 'Move a little to your left',
  move_right: 'Move a little to your right',
  two: 'Only one person in the frame',
  arms: 'Hold your arms out a little, like an A',
};

const ARMS_OUT_DEG = 30;
const vis = (point: Landmark | undefined) => point?.visibility ?? 0;

/** Mean Rec. 709 luma of an RGBA buffer, 0–255. */
export function averageLuma(pixels: Uint8ClampedArray): number {
  const count = pixels.length / 4;
  if (count === 0) return 0;
  let sum = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    sum += 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
  }
  return sum / count;
}

export function checkFrame(poses: Landmark[][], width: number, height: number, luma: number | null): FrameCheck {
  const empty: FrameCheck = { issue: null, width: null, faceVisible: false, facing: false };
  if (luma !== null && luma < 40) return { ...empty, issue: 'dark' };
  if (!poses.length || poses[0].length < 33) return { ...empty, issue: 'none' };
  const sized = poses.map((pose) => {
    const ys = pose.filter((point) => vis(point) > 0.5).map((point) => point.y);
    return { pose, size: ys.length ? Math.max(...ys) - Math.min(...ys) : 0 };
  }).sort((a, b) => b.size - a.size);
  if (sized.length > 1 && sized[1].size > sized[0].size * 0.6) return { ...empty, issue: 'two' };
  const lm = sized[0].pose;
  const shoulderY = (lm[11].y + lm[12].y) / 2;
  const hipY = (lm[23].y + lm[24].y) / 2;
  const torso = Math.max(0.02, hipY - shoulderY);
  const headTop = shoulderY - torso * 0.65;
  const feet = [27, 28, 29, 30, 31, 32].map((index) => lm[index]);
  const feetBottom = Math.max(...feet.map((point) => point.y));
  const feetSeen = [lm[27], lm[28]].some((point) => vis(point) > 0.5) && feetBottom < 0.985;
  const headSeen = headTop > 0.005 && (vis(lm[11]) > 0.5 || vis(lm[12]) > 0.5);
  const span = feetBottom - headTop;
  const center = (lm[11].x + lm[12].x + lm[23].x + lm[24].x) / 4;
  const distance = (a: Landmark, b: Landmark) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
  const bodyWidth = Math.max(distance(lm[11], lm[12]), distance(lm[23], lm[24])) / Math.max(1, span * height);
  const torsoLength = Math.max(1, distance({ x: (lm[11].x + lm[12].x) / 2, y: shoulderY }, { x: (lm[23].x + lm[24].x) / 2, y: hipY }));
  const facing = distance(lm[11], lm[12]) / torsoLength > 0.55;
  const faceVisible = [lm[0], lm[2], lm[5]].filter((point) => vis(point) > 0.6).length >= 2;
  let armsOut: boolean | null = null;
  if (facing) {
    const angle = (shoulder: number, wrist: number, hip: number) => {
      const end = vis(lm[wrist]) > 0.5 ? lm[wrist] : null;
      if (!end || vis(lm[shoulder]) < 0.5 || vis(lm[hip]) < 0.5) return null;
      const ax = (end.x - lm[shoulder].x) * width;
      const ay = (end.y - lm[shoulder].y) * height;
      const bx = (lm[hip].x - lm[shoulder].x) * width;
      const by = (lm[hip].y - lm[shoulder].y) * height;
      const cos = (ax * bx + ay * by) / Math.max(1e-6, Math.hypot(ax, ay) * Math.hypot(bx, by));
      return Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI;
    };
    const angles = [angle(11, 15, 23), angle(12, 16, 24)].filter((value): value is number => value !== null);
    if (angles.length) armsOut = Math.min(...angles) >= ARMS_OUT_DEG;
  }
  let issue: Issue | null = null;
  if (!feetSeen && !headSeen) issue = 'back_up';
  else if (!feetSeen) issue = 'feet';
  else if (!headSeen) issue = 'head';
  else if (span < 0.55) issue = 'closer';
  else if (center > 0.66) issue = 'move_right';
  else if (center < 0.34) issue = 'move_left';
  else if (armsOut === false) issue = 'arms';
  return { issue, width: feetSeen && headSeen ? bodyWidth : null, faceVisible, facing };
}

/** Front, side, back, side, front. Stage 4 means the turn is complete. */
export class TurnTracker {
  private reference: number[] = [];
  private smooth: number | null = null;
  stage = 0;

  learn(width: number) {
    this.reference.push(width);
  }

  get ready() {
    return this.reference.length >= 6;
  }

  update(check: FrameCheck): number {
    if (check.width === null || !this.ready) return this.stage;
    this.smooth = this.smooth === null ? check.width : this.smooth * 0.6 + check.width * 0.4;
    const front = [...this.reference].sort((a, b) => a - b)[Math.floor(this.reference.length / 2)];
    const ratio = this.smooth / front;
    const narrow = ratio < 0.72;
    const wide = ratio > 0.84;
    if (this.stage === 0 && narrow) this.stage += 1;
    else if (this.stage === 1 && wide) this.stage += 1;
    else if (this.stage === 2 && narrow) this.stage += 1;
    else if (this.stage === 3 && wide && check.faceVisible) this.stage += 1;
    return this.stage;
  }
}
