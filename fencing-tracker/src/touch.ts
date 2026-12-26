// plain logic: foil. who gets the touch, from the lights and right of way
type Side = "left" | "right";

export function awardTouch(lights: string[], priority: Side | null): { side: Side | null; why: string } {
  const left = lights.includes("Left red");
  const right = lights.includes("Right green");
  if (!left && !right) return { side: null, why: "No on-target light." };
  const bothHit =
    (left || lights.includes("Left white")) && (right || lights.includes("Right white"));
  if (!bothHit) return { side: left ? "left" : "right", why: "Only one fencer hit, on target." };
  if (!priority) return { side: null, why: "Both fencers hit and right of way is unclear: your call." };
  const onTarget = priority === "left" ? left : right;
  return onTarget
    ? { side: priority, why: `Both fencers hit; ${priority} had right of way.` }
    : { side: null, why: `The ${priority} fencer had right of way but hit off target.` };
}