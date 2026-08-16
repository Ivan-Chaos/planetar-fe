import {
  dist,
  massForRadius,
  scale,
  sub,
  type BodySpec,
  type Vec2,
} from "@engine";
import { LAUNCH_SCALE, MIN_RADIUS } from "@engine/constants";

/**
 * The three phases of placing a planet:
 *  - `idle`   : waiting for the first click to choose where the planet goes.
 *  - `sizing` : center is fixed; the cursor distance sets the radius (live preview).
 *  - `aiming` : size is locked; the cursor sets the launch-velocity arrow (live preview).
 */
export type AddPhase = "idle" | "sizing" | "aiming";

/**
 * Pure-ish state machine for the click → size → aim → launch gesture. It holds only its
 * own draft state and produces a {@link BodySpec} when a planet is completed; it does no
 * rendering and touches no engine state, so it can be unit-tested in isolation.
 *
 * Gesture: click places the center (→ sizing); move grows the radius; click locks the
 * size (→ aiming); move aims the velocity; click launches and returns the spec (→ idle).
 */
export class AddPlanetMachine {
  phase: AddPhase = "idle";
  /** Center of the planet being placed (valid while sizing/aiming). */
  center: Vec2 = { x: 0, y: 0 };
  /** Current radius being previewed (valid while sizing/aiming). */
  radius = MIN_RADIUS;
  /** Current cursor position used for the velocity arrow (valid while aiming). */
  aim: Vec2 = { x: 0, y: 0 };
  /** Color chosen when placement began; reused for the preview and the final body. */
  color = 0xffffff;

  /**
   * Handle a click at world point `p`. `color` is only used when starting a new planet.
   * Returns a {@link BodySpec} on the launch click (phase `aiming`), otherwise `null`.
   */
  click(p: Vec2, color: number): BodySpec | null {
    switch (this.phase) {
      case "idle":
        this.center = { ...p };
        this.radius = MIN_RADIUS;
        this.aim = { ...p };
        this.color = color;
        this.phase = "sizing";
        return null;
      case "sizing":
        this.radius = Math.max(MIN_RADIUS, dist(this.center, p));
        this.aim = { ...p };
        this.phase = "aiming";
        return null;
      case "aiming": {
        const spec: BodySpec = {
          pos: { ...this.center },
          vel: scale(sub(p, this.center), LAUNCH_SCALE),
          radius: this.radius,
          // Mass is derived from the drawn radius now, then stored on the body.
          mass: massForRadius(this.radius),
          color: this.color,
        };
        this.reset();
        return spec;
      }
    }
  }

  /** Update the live preview as the cursor moves. No-op while idle. */
  move(p: Vec2): void {
    if (this.phase === "sizing") {
      this.radius = Math.max(MIN_RADIUS, dist(this.center, p));
    } else if (this.phase === "aiming") {
      this.aim = { ...p };
    }
  }

  /** Abandon the in-progress planet and return to idle. */
  reset(): void {
    this.phase = "idle";
    this.radius = MIN_RADIUS;
  }
}
