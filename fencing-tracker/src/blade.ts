// plain logic: a rough guess at the blade, continuing the forearm past the wrist
import type { Hand } from "./arm";

type Keypoint = { x: number; y: number; score?: number };

const ARM = { left: [7, 9], right: [8, 10] }; // elbow, wrist
const LENGTH = 2; // wrist to tip in torso lengths; tune this on your footage

export function estimateBlade(keypoints: Keypoint[], hand: Hand, torso: number) {
  const [elbow, wrist] = ARM[hand].map((i) => keypoints[i]);
  if (!torso || [elbow, wrist].some((k) => (k.score ?? 0) < 0.2)) return null;
  const dx = wrist.x - elbow.x;
  const dy = wrist.y - elbow.y;
  const forearm = Math.hypot(dx, dy);
  if (!forearm) return null;
  const reach = (LENGTH * torso) / forearm;
  return { from: { x: wrist.x, y: wrist.y }, to: { x: wrist.x + dx * reach, y: wrist.y + dy * reach } };
}