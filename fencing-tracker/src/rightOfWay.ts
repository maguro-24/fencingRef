import type { MovementSnapshot } from "./movement";

export type FencerSide = "left" | "right";

export interface RightOfWaySnapshot {
  attacker: FencerSide | null;
  prediction: FencerSide | null;
  status: string;
  reason: string;
}

export interface RightOfWayTracker {
  wasBent: [boolean, boolean];
  extended: [boolean, boolean];
  attackTime: [number | null, number | null];
  attacker: FencerSide | null;
  prediction: FencerSide | null;
  status: string;
  reason: string;
  resolved: boolean;
  retreatTransferred: boolean;
  lungeActive: [boolean, boolean];
}

const EXTENDED_ANGLE = 150;
const BENT_ANGLE = 140;
const MIN_ADVANCE_VELOCITY = 0.04;
const LUNGE_VELOCITY = 0.65;
const LUNGE_RESET_VELOCITY = 0.25;
const TIE_SECONDS = 0.12;

const sideName = (side: FencerSide) => side === "left" ? "Left" : "Right";
const otherSide = (side: FencerSide): FencerSide => side === "left" ? "right" : "left";

export function newRightOfWayTracker(): RightOfWayTracker {
  return {
    wasBent: [false, false],
    extended: [false, false],
    attackTime: [null, null],
    attacker: null,
    prediction: null,
    status: "Waiting for a detected attack",
    reason: "Waiting for a clear arm extension with forward movement.",
    resolved: false,
    retreatTransferred: false,
    lungeActive: [false, false],
  };
}

export function recordRightOfWay(
  tracker: RightOfWayTracker,
  time: number,
  movement: MovementSnapshot,
  angles: (number | null)[],
): RightOfWaySnapshot {
  if (tracker.resolved) return getRightOfWaySnapshot(tracker);

  const velocities = [movement.left.velocity, movement.right.velocity];

  for (let side = 0; side < 2; side++) {
    const angle = angles[side];
    if (angle === null) continue;

    // A return from extension to a bent arm is treated as a completed/missed
    // attack only when that fencer currently owns the prediction.
    if (angle <= BENT_ANGLE) {
      if (tracker.extended[side]) {
        tracker.extended[side] = false;
        tracker.wasBent[side] = true;
        const fencer = side === 0 ? "left" : "right";
        if (tracker.attacker === fencer && tracker.prediction === fencer) {
          const opponent = otherSide(fencer);
          tracker.attacker = opponent;
          tracker.prediction = opponent;
          tracker.attackTime[side] = null;
          tracker.status = `${sideName(fencer)} attack retracted — ${sideName(opponent)} now predicted`;
          tracker.reason = "The detected attacker retracted their weapon arm; this is treated as a missed attack and transfers the prediction. A video-only estimate cannot confirm contact.";
        }
      } else {
        tracker.wasBent[side] = true;
      }
      continue;
    }

    if (
      angle >= EXTENDED_ANGLE &&
      tracker.wasBent[side] &&
      velocities[side] !== null &&
      velocities[side]! > MIN_ADVANCE_VELOCITY
    ) {
      tracker.attackTime[side] = time;
      tracker.extended[side] = true;
      tracker.retreatTransferred = false;
      tracker.wasBent[side] = false;

      const fencer = side === 0 ? "left" : "right";
      const opponent = otherSide(fencer);
      const [leftTime, rightTime] = tracker.attackTime;
      if (
        leftTime !== null && rightTime !== null &&
        Math.abs(leftTime - rightTime) <= TIE_SECONDS
      ) {
        tracker.attacker = null;
        tracker.prediction = null;
        tracker.status = "Simultaneous attacks detected — no side assigned";
        tracker.reason = "Both fencers appear to extend while advancing within the tie window.";
      } else if (tracker.attacker === null || tracker.prediction === null) {
        tracker.attacker = fencer;
        tracker.prediction = fencer;
        tracker.status = `${sideName(fencer)} fencer attacking — prediction live`;
        tracker.reason = "First detected bent-to-extended weapon-arm movement while advancing.";
      } else if (tracker.attacker === fencer) {
        tracker.prediction = fencer;
        tracker.status = `${sideName(fencer)} fencer attacking — prediction live`;
        tracker.reason = "The current predicted attacker is still extending while advancing.";
      } else if (tracker.prediction === opponent) {
        tracker.status = `${sideName(opponent)} has right of way — opponent counterattacking`;
        tracker.reason = "The earlier attack was retracted; the opponent's advancing extension supports the transferred prediction.";
      }
    }
  }

  // A sudden, fast forward movement is treated as a lunge attack even if
  // MoveNet does not capture a clean bent-to-extended arm transition.
  // The latch prevents the same lunge from being recorded on every video frame.
  for (let side = 0; side < 2; side++) {
    const velocity = velocities[side];
    if (velocity === null) continue;

    if (velocity < LUNGE_RESET_VELOCITY) {
      tracker.lungeActive[side] = false;
    }

    if (velocity < LUNGE_VELOCITY || tracker.lungeActive[side]) continue;

    tracker.lungeActive[side] = true;
    tracker.retreatTransferred = false;

    const fencer: FencerSide = side === 0 ? "left" : "right";
    const opponent = otherSide(fencer);
    tracker.attackTime[side] = time;

    const opponentTime = tracker.attackTime[side === 0 ? 1 : 0];
    if (opponentTime !== null && Math.abs(time - opponentTime) <= TIE_SECONDS) {
      tracker.attacker = null;
      tracker.prediction = null;
      tracker.status = "Simultaneous attacks detected — no side assigned";
      tracker.reason = "Both fencers initiated an attack within the tie window; one or both were detected as lunges.";
    } else {
      tracker.attacker = fencer;
      tracker.prediction = fencer;
      tracker.status = `${sideName(fencer)} fencer lunging — attack detected; ${sideName(fencer)} has right of way`;
      tracker.reason = `${sideName(fencer)} showed a sudden forward velocity of ${velocity.toFixed(2)} torso lengths per second, above the lunge threshold. The lunge is recorded as an attack and the prediction transfers to ${sideName(fencer)}. This is a video-based heuristic, not an official referee call.`;
    }
  }

  // A retreat by the currently predicted fencer transfers ROW to the opponent.
  // Latch the transfer until a fresh detected attack so two retreating fencers
  // cannot make the prediction flip back and forth on consecutive frames.
  if (tracker.prediction !== null && !tracker.resolved && !tracker.retreatTransferred) {
    const predictedSide = tracker.prediction;
    const sideIndex = predictedSide === "left" ? 0 : 1;
    const velocity = velocities[sideIndex];
    if (velocity !== null && velocity < -MIN_ADVANCE_VELOCITY) {
      const opponent = otherSide(predictedSide);
      tracker.prediction = opponent;
      tracker.retreatTransferred = true;
      tracker.status = `${sideName(opponent)} fencer has right of way — ${sideName(predictedSide)} is retreating`;
      tracker.reason = `${sideName(predictedSide)} was the predicted attacker, but their measured movement is now retreating. Right of way is transferred to ${sideName(opponent)}. This is a movement-based heuristic, not an official referee call.`;
    }
  }

  return getRightOfWaySnapshot(tracker);
}

/**
 * Manual exchange controls resolve an exchange. Parries are deliberately a no-op:
 * they neither change the prediction nor freeze live tracking.
 */
export function resolveRightOfWay(
  tracker: RightOfWayTracker,
  result: string,
): RightOfWaySnapshot {
  if (result === "Exchange recorded") {
    tracker.resolved = true;
  }

  return getRightOfWaySnapshot(tracker);
}

export function getRightOfWaySnapshot(
  tracker: RightOfWayTracker,
): RightOfWaySnapshot {
  return {
    attacker: tracker.attacker,
    prediction: tracker.prediction,
    status: tracker.status,
    reason: tracker.reason,
  };
}
