import { DENSITY } from "./constants";
import type { Vec2 } from "./vec2";

/** A single planet/body in the simulation. */
export type Body = {
  /** Stable unique id, assigned by the World. */
  id: number;
  /** Position in world (= screen) pixels. */
  pos: Vec2;
  /** Velocity in px/s. */
  vel: Vec2;
  /**
   * Mass in MASS_UNIT units (1 = 1e15 kg) — the authoritative physical quantity, stored
   * independently of `radius`. Gravity reads this directly. It is set once at creation (for
   * hand-placed bodies, derived from the drawn radius) and never recomputed from `radius`.
   */
  mass: number;
  /** Visual + collision radius in px — derived from mass as a sphere (see below). */
  radius: number;
  /** Fill color (0xRRGGBB). Purely cosmetic. */
  color: number;
};

/** radius → mass, treating the body as a sphere: mass = DENSITY · r³ (see DENSITY in constants). */
export const massForRadius = (radius: number): number =>
  DENSITY * radius * radius * radius;

/** mass → radius (px), the inverse of {@link massForRadius}: radius = ∛(mass / DENSITY). */
export const radiusForMass = (mass: number): number => Math.cbrt(mass / DENSITY);
