// Movement measurements in torso lengths.
// Positive displacement/velocity means advancing toward the opponent.
// Negative displacement/velocity means retreating.

export interface Position {
  x: number;
  size: number;
}

export interface MovementSample {
  time: number;
  left: Position | null;
  right: Position | null;
}

export interface FencerMovement {
  displacement: number | null; // signed movement over the previous 2 seconds
  velocity: number | null; // signed torso lengths per second
}

export interface MovementSnapshot {
  left: FencerMovement;
  right: FencerMovement;
  distanceChange: number | null; // negative = closing, positive = separating
}

export interface MovementTracker {
  samples: MovementSample[];
  forward: [number | null, number | null];
}

const HISTORY_SECONDS = 4;
const DISPLACEMENT_SECONDS = 2;
const VELOCITY_SECONDS = 0.6;
const MIN_VELOCITY_SAMPLES = 3;
const MIN_VELOCITY_SPAN = 0.25;

export function newMovementTracker(): MovementTracker {
  return {
    samples: [],
    forward: [null, null],
  };
}

export function recordMovement(
  tracker: MovementTracker,
  time: number,
  positions: [Position | null, Position | null],
) {
  if (!Number.isFinite(time)) return;

  // A seek backwards should not mix two different sections of the video.
  const last = tracker.samples[tracker.samples.length - 1];
  if (last && time < last.time) {
    tracker.samples = [];
    tracker.forward = [null, null];
  }

  const sample: MovementSample = {
    time,
    left: positions[0] ? { ...positions[0] } : null,
    right: positions[1] ? { ...positions[1] } : null,
  };

  const currentLast = tracker.samples[tracker.samples.length - 1];
  if (currentLast && Math.abs(currentLast.time - time) < 0.0001) {
    tracker.samples[tracker.samples.length - 1] = sample;
  } else {
    tracker.samples.push(sample);
  }

  // Establish each fencer's forward direction once, from the initial layout.
  if (
    tracker.forward[0] === null &&
    sample.left &&
    sample.right &&
    Math.abs(sample.right.x - sample.left.x) > 1
  ) {
    const leftForward = Math.sign(sample.right.x - sample.left.x);
    tracker.forward = [leftForward, -leftForward];
  }

  tracker.samples = tracker.samples.filter(
    (entry) => time - entry.time <= HISTORY_SECONDS,
  );
}

function latestValidSample(
  samples: MovementSample[],
  side: 0 | 1,
  time: number,
): { sample: MovementSample; position: Position } | null {
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    if (sample.time > time) continue;
    const position = side === 0 ? sample.left : sample.right;
    if (position) return { sample, position };
  }
  return null;
}

function averageSize(a: Position, b: Position): number {
  return (a.size + b.size) / 2;
}

function displacementFor(
  tracker: MovementTracker,
  side: 0 | 1,
  time: number,
): number | null {
  const forward = tracker.forward[side];
  if (forward === null) return null;

  const current = latestValidSample(tracker.samples, side, time);
  const baseline = latestValidSample(
    tracker.samples,
    side,
    time - DISPLACEMENT_SECONDS,
  );

  if (!current || !baseline) return null;
  if (time - current.sample.time > 0.2) return null;
  if (current.sample.time - baseline.sample.time < 1.5) return null;

  const size = averageSize(current.position, baseline.position);
  if (!Number.isFinite(size) || size <= 0) return null;

  return ((current.position.x - baseline.position.x) * forward) / size;
}

function velocityFor(
  tracker: MovementTracker,
  side: 0 | 1,
  time: number,
): number | null {
  const forward = tracker.forward[side];
  if (forward === null) return null;

  const points = tracker.samples
    .filter((sample) => {
      const position = side === 0 ? sample.left : sample.right;
      return position !== null &&
        sample.time >= time - VELOCITY_SECONDS &&
        sample.time <= time;
    })
    .map((sample) => ({
      time: sample.time,
      x: (side === 0 ? sample.left : sample.right)!.x,
      size: (side === 0 ? sample.left : sample.right)!.size,
    }));

  if (points.length < MIN_VELOCITY_SAMPLES) return null;

  const firstTime = points[0].time;
  const lastTime = points[points.length - 1].time;
  if (lastTime - firstTime < MIN_VELOCITY_SPAN) return null;

  // Linear regression is less sensitive to frame-to-frame pose jitter
  // than calculating velocity from just two adjacent frames.
  const meanTime = points.reduce((sum, point) => sum + point.time, 0) / points.length;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;

  let numerator = 0;
  let denominator = 0;
  for (const point of points) {
    numerator += (point.time - meanTime) * (point.x - meanX);
    denominator += (point.time - meanTime) ** 2;
  }

  if (denominator === 0) return null;

  const pixelsPerSecond = numerator / denominator;
  const meanSize = points.reduce((sum, point) => sum + point.size, 0) / points.length;
  if (!Number.isFinite(meanSize) || meanSize <= 0) return null;

  return (pixelsPerSecond * forward) / meanSize;
}

function distanceChangeFor(
  tracker: MovementTracker,
  time: number,
): number | null {
  const currentLeft = latestValidSample(tracker.samples, 0, time);
  const currentRight = latestValidSample(tracker.samples, 1, time);
  const oldLeft = latestValidSample(
    tracker.samples,
    0,
    time - DISPLACEMENT_SECONDS,
  );
  const oldRight = latestValidSample(
    tracker.samples,
    1,
    time - DISPLACEMENT_SECONDS,
  );

  if (!currentLeft || !currentRight || !oldLeft || !oldRight) return null;

  const currentGap = Math.abs(currentRight.position.x - currentLeft.position.x);
  const oldGap = Math.abs(oldRight.position.x - oldLeft.position.x);
  const size = (
    currentLeft.position.size +
    currentRight.position.size +
    oldLeft.position.size +
    oldRight.position.size
  ) / 4;

  if (!Number.isFinite(size) || size <= 0) return null;

  return (currentGap - oldGap) / size;
}

export function getMovementSnapshot(
  tracker: MovementTracker,
  time: number,
): MovementSnapshot {
  return {
    left: {
      displacement: displacementFor(tracker, 0, time),
      velocity: velocityFor(tracker, 0, time),
    },
    right: {
      displacement: displacementFor(tracker, 1, time),
      velocity: velocityFor(tracker, 1, time),
    },
    distanceChange: distanceChangeFor(tracker, time),
  };
}
