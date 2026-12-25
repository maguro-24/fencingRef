// plain logic: no React, no model library
// size is the shoulder-to-hip length; 0 means it couldn't be measured
export interface Point { x: number; y: number; size: number }
export interface Track { at: Point; missed: number }

// middle of the torso, or null if the shoulders and hips aren't visible
export function center(keypoints: { x: number; y: number; score?: number }[]): Point | null {
  const mean = (ids: number[]) => {
    const seen = ids.map((i) => keypoints[i]).filter((k) => (k.score ?? 0) >= 0.2);
    if (!seen.length) return null;
    return {
      x: seen.reduce((sum, k) => sum + k.x, 0) / seen.length,
      y: seen.reduce((sum, k) => sum + k.y, 0) / seen.length,
    };
  };
  const shoulders = mean([5, 6]);
  const hips = mean([11, 12]);
  const all = mean([5, 6, 11, 12]);
  if (!all) return null;
  const size = shoulders && hips ? Math.hypot(shoulders.x - hips.x, shoulders.y - hips.y) : 0;
  return { ...all, size };
}

// background people look much smaller than the fencers
const similar = (a: number, b: number) => !b || (a > b * 0.7 && a < b * 1.4);

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

// gives each track the closest unused person; returns that person's index, or -1
export function follow(tracks: Track[], centers: (Point | null)[], reach: number): number[] {
  const used = new Set<number>();
  return tracks.map((track) => {
    let best = -1;
    let bestDistance = reach * Math.min(1 + track.missed * 0.1, 1.5); // search wider after a gap
    centers.forEach((c, i) => {
      if (c && !used.has(i) && similar(c.size, track.at.size) && distance(c, track.at) < bestDistance) {
        best = i;
        bestDistance = distance(c, track.at);
      }
    });
    if (best < 0) {
      track.missed += 1;
    } else {
      used.add(best);
      const c = centers[best]!;
      // change the remembered size slowly, so one bad frame can't throw it off
      const size = !c.size ? track.at.size : track.at.size ? track.at.size * 0.9 + c.size * 0.1 : c.size;
      track.at = { ...c, size };
      track.missed = 0;
    }
    return best;
  });
}