import { massForRadius, type Body } from "./body";
import { FIXED_DT, MAX_FRAME_DT, MAX_SUBSTEPS } from "./constants";
import { computeAccelerations } from "./gravity";
import { resolveMerges } from "./merge";
import type { Vec2 } from "./vec2";

/** What the caller provides to spawn a planet; the World fills in id and derived mass. */
export type BodySpec = {
  pos: Vec2;
  vel: Vec2;
  radius: number;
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
  /** Leftover time (s) not yet consumed by a fixed step; carried into the next frame. */
  private accumulator = 0;
  /** Multiplier on gravity strength: 1 = realistic, >1 = arcade. */
  gravityScale = 1;

  /** Adds a body from a spec, deriving mass from its radius. Returns the created body. */
  addBody(spec: BodySpec): Body {
    const body: Body = {
      id: this.nextId++,
      pos: { ...spec.pos },
      vel: { ...spec.vel },
      radius: spec.radius,
      mass: massForRadius(spec.radius),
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
    const acc = computeAccelerations(this.bodies, this.gravityScale);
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
   * Frame entry point. Accumulates elapsed time and drains it in fixed-size steps so
   * physics is deterministic regardless of frame rate. `frameDt` is first clamped (guards
   * against long real-time stalls, e.g. a backgrounded tab) and then multiplied by
   * `timeScale` to speed up or slow down the simulation — `timeScale` of 0 pauses, 1 is
   * real time, 2 runs at double speed, etc.
   *
   * The per-frame sub-step budget scales with `timeScale` so accelerated time can actually
   * advance the extra steps; the budget still caps runaway work so the accumulator can
   * never grow without bound.
   */
  update(frameDt: number, timeScale = 1): void {
    const simDt = Math.min(frameDt, MAX_FRAME_DT) * timeScale;
    if (simDt <= 0) return; // paused (or going backwards, which we don't support)

    this.accumulator += simDt;
    const budget = MAX_SUBSTEPS * Math.max(1, Math.ceil(timeScale));
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < budget) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    // Hit the budget (a genuine stall, not normal acceleration): drop the backlog so the
    // accumulator can't snowball into an ever-growing catch-up.
    if (steps >= budget) this.accumulator = 0;
  }
}
