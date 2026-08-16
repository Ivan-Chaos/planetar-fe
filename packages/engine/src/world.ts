import { type Body } from "./body";
import {
  FIXED_DT,
  MAX_FRAME_DT,
  MAX_STEPS_PER_FRAME,
  MIN_MASS,
} from "./constants";
import { computeAccelerations } from "./gravity";
import { resolveMerges } from "./merge";
import type { Vec2 } from "./vec2";

/**
 * What the caller provides to spawn a planet; the World only fills in the id. `mass` (kg) is
 * the physical quantity and is stored as-is; `radius` (px) is its visual/collision size.
 * The two are independent fields — callers derive one from the other at creation (via
 * massForRadius / radiusForMass) so that a future variable density can set them apart.
 */
export type BodySpec = {
  pos: Vec2;
  vel: Vec2;
  radius: number;
  mass: number;
  color: number;
};

/**
 * The simulation world: a flat list of bodies advanced under mutual gravity with
 * merge-on-overlap. Pure logic — no DOM, no rendering. The renderer reads `bodies` after
 * each `update()`.
 */
export class World {
  bodies: Body[] = [];
  private nextId = 0;
  /** Reused acceleration scratch buffer (grown to body count) so `step` allocates nothing. */
  private accel: Vec2[] = [];
  /** Multiplier on gravity strength: 1 = realistic, >1 = arcade. */
  gravityScale = 1;

  /**
   * Adds a body from a spec. `mass` is stored directly (clamped to MIN_MASS); `radius` is
   * kept as its visual size. Returns the created body.
   */
  addBody(spec: BodySpec): Body {
    const body: Body = {
      id: this.nextId++,
      pos: { ...spec.pos },
      vel: { ...spec.vel },
      radius: spec.radius,
      mass: Math.max(MIN_MASS, spec.mass),
      color: spec.color,
    };
    this.bodies.push(body);
    return body;
  }

  /** Removes every body. */
  clear(): void {
    this.bodies = [];
  }

  /**
   * Advances the simulation by exactly `dt` seconds using semi-implicit (symplectic)
   * Euler: integrate velocity from the current acceleration, then position from the NEW
   * velocity. This conserves orbital energy far better than explicit Euler (which spirals
   * outward), at one extra line of cost. Merges are resolved after the step.
   */
  step(dt: number): void {
    // Grow the reused acceleration buffer to match the current body count (never shrinks —
    // stale trailing entries are ignored), then fill it in place: no per-step allocation.
    while (this.accel.length < this.bodies.length) this.accel.push({ x: 0, y: 0 });
    const acc = computeAccelerations(this.bodies, this.gravityScale, this.accel);
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      b.vel.x += acc[i].x * dt;
      b.vel.y += acc[i].y * dt;
      b.pos.x += b.vel.x * dt;
      b.pos.y += b.vel.y * dt;
    }
    this.bodies = resolveMerges(this.bodies);
  }

  /**
   * Frame entry point. `frameDt` (real seconds since the last frame) is first clamped
   * (guards against long real-time stalls, e.g. a backgrounded tab) and multiplied by
   * `timeScale` to speed up or slow down the simulation — 0 pauses, 1 is real time, 2 runs
   * at double speed, etc. — giving the simulated time to advance this frame (`simDt`).
   *
   * That time is advanced in `steps` equal sub-steps. The step COUNT is capped at
   * `MAX_STEPS_PER_FRAME` regardless of `timeScale`, so the per-frame cost is bounded and
   * the frame rate stays stable at any warp. Under the cap the step size is `FIXED_DT`
   * (full fidelity); once `simDt` needs more steps than the cap, the step grows instead —
   * coarser at extreme warp, but smooth. This replaces the old accumulator whose budget
   * scaled with `timeScale` (hundreds of steps/frame at high warp → the stutter).
   *
   * `onStep`, if given, is invoked after every sub-step — used by the renderer to sample
   * motion trails at physics resolution so they stay smooth at high warp.
   */
  update(frameDt: number, timeScale = 1, onStep?: () => void): void {
    const simDt = Math.min(frameDt, MAX_FRAME_DT) * timeScale;
    if (simDt <= 0) return; // paused (or going backwards, which we don't support)

    const steps = Math.min(
      MAX_STEPS_PER_FRAME,
      Math.max(1, Math.ceil(simDt / FIXED_DT)),
    );
    const dt = simDt / steps;
    for (let i = 0; i < steps; i++) {
      this.step(dt);
      onStep?.();
    }
  }
}
