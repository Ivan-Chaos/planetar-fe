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
  /** Mass (arbitrary units; tied to radius via DENSITY). */
  mass: number;
  /** Visual + collision radius in px. */
  radius: number;
  /** Fill color (0xRRGGBB). Purely cosmetic. */
  color: number;
};

/** radius → mass, using mass ∝ area (see DENSITY in constants). */
export const massForRadius = (radius: number): number => DENSITY * radius * radius;

/** mass → radius, the inverse of {@link massForRadius}. */
export const radiusForMass = (mass: number): number => Math.sqrt(mass / DENSITY);
