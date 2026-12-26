// plain logic: guess what a blade click was from each fencer's arm around that moment
export interface ArmSample {
  time: number;
  wrist: { x: number; y: number } | null; // from the shoulder, in torso lengths
  angle: number | null; // elbow, degrees
  advancing: boolean;
}

const SNAP_WINDOW = 0.12; // seconds either side of the click
const MIN_SNAP = 1.5; // torso lengths per second; tune this on your footage
const CLEARLY = 1.4; // the faster wrist must beat the other by this factor
const EXTENDED = 150;

// fastest wrist movement around the click, or null if the wrist wasn't seen enough
export function snap(samples: ArmSample[], time: number): number | null {
  const near = samples.filter((s) => Math.abs(s.time - time) <= SNAP_WINDOW);
  let fastest: number | null = null;
  for (let i = 1; i < near.length; i++) {
    const a = near[i - 1].wrist;
    const b = near[i].wrist;
    const gap = near[i].time - near[i - 1].time;
    if (!a || !b || gap <= 0 || gap > 0.1) continue;
    fastest = Math.max(fastest ?? 0, Math.hypot(b.x - a.x, b.y - a.y) / gap);
  }
  return fastest;
}

// extended arm while moving forward, at some point in this stretch of time
const attacking = (samples: ArmSample[], from: number, to: number) =>
  samples.some((s) => s.time >= from && s.time <= to && s.advancing && (s.angle ?? 0) >= EXTENDED);

export function judge(arms: [ArmSample[], ArmSample[]], time: number): string {
  const [left, right] = arms.map((a) => snap(a, time));
  if (left === null || right === null) return "unclear: a wrist wasn't tracked";
  const mover = left > right ? 0 : 1;
  const fast = Math.max(left, right);
  if (fast < MIN_SNAP || fast < Math.min(left, right) * CLEARLY) return "unclear: no one wrist stood out";
  const name = mover === 0 ? "left" : "right";
  const opponentAttacking = attacking(arms[1 - mover], time - 0.4, time);
  const moverAttacking = attacking(arms[mover], time - 0.4, time);
  if (opponentAttacking && !moverAttacking) return `likely parry by ${name}`;
  if (!opponentAttacking && attacking(arms[mover], time, time + 0.5)) return `likely beat attack by ${name}`;
  return `unclear: ${name} moved the blade`;
}

export type Side = "left" | "right";
export type Call = { action: "parry" | "beat"; side: Side } | { action: "ignore" };

export const CALLS: { label: string; call: Call }[] = [
  { label: "Parry left", call: { action: "parry", side: "left" } },
  { label: "Parry right", call: { action: "parry", side: "right" } },
  { label: "Beat left", call: { action: "beat", side: "left" } },
  { label: "Beat right", call: { action: "beat", side: "right" } },
  { label: "Ignore", call: { action: "ignore" } },
];

// the latest blade contact decides right of way
export function afterContacts(calls: Record<number, Call>): { side: Side; reason: string } | null {
  let latest: { time: number; action: string; side: Side } | null = null;
  for (const [key, call] of Object.entries(calls)) {
    const time = Number(key);
    if (call.action !== "ignore" && (!latest || time > latest.time)) latest = { time, ...call };
  }
  if (!latest) return null;
  const what = `${latest.action === "parry" ? "parry" : "beat attack"} by ${latest.side} at ${latest.time.toFixed(2)}s`;
  return { side: latest.side, reason: `Latest blade contact: ${what}.` };
}

// the automatic call, or null when unsure and the person has to say
export function autoCall(arms: [ArmSample[], ArmSample[]], time: number): Call | null {
  const found = judge(arms, time).match(/^likely (parry|beat attack) by (left|right)$/);
  if (!found) return null;
  return { action: found[1] === "parry" ? "parry" : "beat", side: found[2] as Side };
}

const CARRY = 1; // seconds an earlier call can carry over to an unsure contact

// unsure what it was, but the same fencer clearly moved the blade: repeat their last call
export function carryOver(
  arms: [ArmSample[], ArmSample[]],
  time: number,
  previous: { time: number; call: Call } | null,
): Call | null {
  if (!previous || previous.call.action === "ignore" || time - previous.time > CARRY) return null;
  return judge(arms, time) === `unclear: ${previous.call.side} moved the blade` ? previous.call : null;
}