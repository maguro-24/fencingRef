// plain logic: how straight the weapon arm is, in degrees (180 = fully straight)
export type Hand = "left" | "right";
type Keypoint = { x: number; y: number; score?: number };

const ARM = { left: [5, 7, 9], right: [6, 8, 10] }; // shoulder, elbow, wrist

export function elbowAngle(keypoints: Keypoint[], hand: Hand): number | null {
  const [s, e, w] = ARM[hand].map((i) => keypoints[i]);
  if ([s, e, w].some((k) => (k.score ?? 0) < 0.2)) return null;
  const a = Math.atan2(s.y - e.y, s.x - e.x);
  const b = Math.atan2(w.y - e.y, w.x - e.x);
  const degrees = (Math.abs(a - b) * 180) / Math.PI;
  return degrees > 180 ? 360 - degrees : degrees;
}