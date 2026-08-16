import { SIZE_COEFF, SIZE_EXPONENT } from "./constants";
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
  /** Visual + collision radius in px — a steep power of mass (see below). */
  radius: number;
  /** Fill color (0xRRGGBB). Purely cosmetic. */
  color: number;
};

/**
 * radius → mass: a steep power law, mass = SIZE_COEFF · radius^SIZE_EXPONENT (see constants).
 * Bigger means much heavier — the steep exponent lets the huge real-mass range live in a small
 * radius range.
 */
export const massForRadius = (radius: number): number =>
  SIZE_COEFF * radius ** SIZE_EXPONENT;

/** mass → radius (px), the inverse of {@link massForRadius}: radius = (mass / SIZE_COEFF)^(1/SIZE_EXPONENT). */
export const radiusForMass = (mass: number): number =>
  (mass / SIZE_COEFF) ** (1 / SIZE_EXPONENT);
