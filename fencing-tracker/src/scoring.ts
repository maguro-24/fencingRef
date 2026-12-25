export type Side = "left" | "right";

export interface Bout {
  names: Record<Side, string>;
  touches: Side[]; // one entry per point, oldest first
}

export const newBout = (names = { left: "Left", right: "Right" }): Bout => ({
  names,
  touches: [],
});

export const score = (bout: Bout, side: Side): number =>
  bout.touches.filter((s) => s === side).length;

export const addTouch = (bout: Bout, side: Side): Bout => ({
  ...bout,
  touches: [...bout.touches, side],
});

export const undo = (bout: Bout): Bout => ({
  ...bout,
  touches: bout.touches.slice(0, -1),
});

export const rename = (bout: Bout, side: Side, name: string): Bout => ({
  ...bout,
  names: { ...bout.names, [side]: name },
});