// plain logic: how far the background moved sideways between two grayscale frames
export interface Box { left: number; top: number; right: number; bottom: number }

const BLOCK = 16;
const RANGE = 32; // largest shift searched, in pixels of the small frame

export function backgroundShift(
  prev: Uint8Array, cur: Uint8Array, width: number, height: number, people: Box[],
): number {
  const shifts: number[] = [];
  for (let y = 0; y + BLOCK <= height; y += BLOCK) {
    for (let x = RANGE; x + BLOCK <= width - RANGE; x += BLOCK) {
      if (people.some((p) => x < p.right && x + BLOCK > p.left && y < p.bottom && y + BLOCK > p.top)) continue;

      // skip flat areas like blank wall, which match anywhere
      let detail = 0;
      for (let j = y; j < y + BLOCK; j++)
        for (let i = x + 1; i < x + BLOCK; i++) detail += Math.abs(cur[j * width + i] - cur[j * width + i - 1]);
      if (detail < BLOCK * BLOCK * 4) continue;

      let best = 0;
      let bestError = Infinity;
      for (let dx = -RANGE; dx <= RANGE; dx++) {
        let error = 0;
        for (let j = y; j < y + BLOCK; j++)
          for (let i = x; i < x + BLOCK; i++) error += Math.abs(cur[j * width + i] - prev[j * width + i - dx]);
        if (error < bestError || (error === bestError && Math.abs(dx) < Math.abs(best))) {
          best = dx;
          bestError = error;
        }
      }
      shifts.push(best);
    }
  }
  // the middle value ignores the odd block that matched something moving
  if (shifts.length < 5) return 0;
  return shifts.sort((a, b) => a - b)[Math.floor(shifts.length / 2)];
}