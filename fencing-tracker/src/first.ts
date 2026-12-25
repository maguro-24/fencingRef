// plain logic: when each fencer first stepped forward and first extended (video seconds)
const STEP = 0.15; // torso lengths forward
const EXTENDED = 150; // elbow angle in degrees; tune this on your footage
const TIE = 0.1; // seconds: closer than this is too close to call

export const newFirsts = () => ({
  step: [null, null] as (number | null)[],
  arm: [null, null] as (number | null)[],
  wasBent: [false, false],
  seenAngle: [false, false],
});

export function record(
  f: ReturnType<typeof newFirsts>,
  time: number,
  advanced: number[],
  angles: (number | null)[]
) {
  [0, 1].forEach((side) => {
    if (advanced[side] >= STEP) {
      f.step[side] ??= time;
    }

    const angle = angles[side];

    if (angle === null) return;

    if (!f.seenAngle[side]) {
      f.seenAngle[side] = true;

      if (angle >= EXTENDED) {
        f.arm[side] ??= time;
      } else {
        f.wasBent[side] = true;
      }

      return;
    }

    if (angle < EXTENDED) {
      f.wasBent[side] = true;
    } else if (f.wasBent[side]) {
      f.arm[side] ??= time;
      f.wasBent[side] = false;
    }
  });
}

export function who([left, right]: (number | null)[]): string {
  if (left === null && right === null) return "neither yet";
  if (right === null) return "left (right not detected)";
  if (left === null) return "right (left not detected)";
  if (Math.abs(left - right) < TIE) return "too close to call";
  return `${left < right ? "left" : "right"} by ${Math.abs(left - right).toFixed(2)} s`;
}

const CLOSE = 0.2; // seconds: too close to trust

// parries and broken attacks are not considered yet
export function suggest(f: ReturnType<typeof newFirsts>): string {
  // -1 = can't tell, 0 = left, 1 = right
  const leader = ([l, r]: (number | null)[]) => {
    if (l === null) return r === null ? -1 : 1;
    if (r === null) return 0;
    return Math.abs(l - r) < CLOSE ? -1 : l < r ? 0 : 1;
  };
  const arm = leader(f.arm);
  if (arm < 0 || arm !== leader(f.step)) return "unclear, your call";
  return arm === 0 ? "likely left" : "likely right";
}