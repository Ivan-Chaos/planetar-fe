import type { Body } from "./body";
import { G, SOFTENING } from "./constants";
import type { Vec2 } from "./vec2";

/**
 * Computes the gravitational acceleration on every body from every other body.
 *
 * Direct O(n²) pairwise summation with Plummer softening — fine for the handful of
 * hand-placed bodies in this POC (no quadtree / Barnes-Hut needed).
 *
 * Writes accelerations (px/s²) into `acc`, index-aligned with `bodies`, and returns it.
 * Does not mutate the bodies. `gravityScale` multiplies the effective gravitational
 * constant (1 = realistic, >1 = arcade).
 *
 * `acc` may be a reused buffer (its first `n` entries are zeroed before filling), so the
 * hot loop allocates nothing per call. It defaults to a fresh array for ad-hoc callers.
 */
export function computeAccelerations(
  bodies: Body[],
  gravityScale = 1,
  acc: Vec2[] = bodies.map(() => ({ x: 0, y: 0 })),
): Vec2[] {
  const n = bodies.length;
  for (let i = 0; i < n; i++) {
    acc[i].x = 0;
    acc[i].y = 0;
  }
  const eps2 = SOFTENING * SOFTENING;
  const g = G * gravityScale;

  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    // Start j at i+1 and apply Newton's third law to halve the pair count.
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      const dx = bj.pos.x - bi.pos.x;
      const dy = bj.pos.y - bi.pos.y;
      const r2 = dx * dx + dy * dy + eps2;
      const invDist3 = 1 / (r2 * Math.sqrt(r2));

      // a_i += g * m_j * (r_j - r_i) / |r|³  ;  a_j gets the equal-and-opposite pull.
      const fi = g * bj.mass * invDist3;
      acc[i].x += fi * dx;
      acc[i].y += fi * dy;

      const fj = g * bi.mass * invDist3;
      acc[j].x -= fj * dx;
      acc[j].y -= fj * dy;
    }
  }

  return acc;
}
