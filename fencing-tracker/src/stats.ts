
// forward and backward movement, measured in torso lengths
export interface Advance {
  total: number;
  back: number;
  anchor: number | null;
  direction: number | null;
}

type Position = { x: number; size: number } | null;

// Ignore very small tracking noise
const JITTER = 0.04;

export const newStats = (): Advance[] => [
  { total: 0, back: 0, anchor: null, direction: null },
  { total: 0, back: 0, anchor: null, direction: null },
];

export function update(stats: Advance[], fencers: Position[]) {
  stats.forEach((stat, side) => {
    const me = fencers[side];
    const other = fencers[1 - side];

    if (!me || !other || !me.size || !Number.isFinite(me.size)) {
      stat.anchor = null;
      return;
    }

    // Establish forward direction at the beginning of the exchange.
    // Keep this direction fixed until the exchange is reset.
    if (stat.direction === null) {
      const separation = other.x - me.x;

      if (Math.abs(separation) < 1) {
        stat.anchor = me.x;
        return;
      }

      stat.direction = Math.sign(separation);
      stat.anchor = me.x;
      return;
    }

    if (stat.anchor === null) {
      stat.anchor = me.x;
      return;
    }

    // Positive = advancing, negative = retreating
    const movement =
      ((me.x - stat.anchor) * stat.direction) / me.size;

    if (Math.abs(movement) >= JITTER) {
      if (movement > 0) {
        stat.total += movement;
      } else {
        stat.back -= movement;
      }

      stat.anchor = me.x;
    }
  });
}
