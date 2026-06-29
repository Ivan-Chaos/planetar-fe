/**
 * 2D vector math. Plain functions over a {x, y} record — no class, so values are
 * cheap to allocate and trivial to test. All functions are pure (no mutation).
 */
export type Vec2 = { x: number; y: number };

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });

export const ZERO: Vec2 = { x: 0, y: 0 };

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });

export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });

export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

export const lenSq = (a: Vec2): number => a.x * a.x + a.y * a.y;

export const len = (a: Vec2): number => Math.sqrt(lenSq(a));

export const distSq = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
};

export const dist = (a: Vec2, b: Vec2): number => Math.sqrt(distSq(a, b));

/** Returns a unit-length copy of `a`. The zero vector is returned unchanged. */
export const normalize = (a: Vec2): Vec2 => {
  const l = len(a);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
