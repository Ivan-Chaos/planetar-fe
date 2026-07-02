/**
 * Planetary-system serialization + built-in presets.
 *
 * The saved format is deliberately minimal: because the World derives everything else from
 * a body's position, velocity and mass, that's all we store (plus an optional cosmetic
 * color). `radiusForMass` is the exact inverse of the `massForRadius` that `World.addBody`
 * applies, so a mass-based file round-trips through the engine with no loss.
 *
 * Pure TS — no DOM. The browser bits (file download / picker) live in the app layer.
 */

import { radiusForMass, type Body } from "./body";
import { G } from "./constants";
import type { BodySpec } from "./world";

/** One planet in the wire format — flat & hand-editable. Units match the engine (px, px/s). */
export type SystemBody = {
  /** Position (px). */
  x: number;
  y: number;
  /** Velocity (px/s). */
  vx: number;
  vy: number;
  /** "Weight" — the visual radius is derived from this on load (mass ∝ area). */
  mass: number;
  /** Optional cosmetic fill as "#rrggbb". Absent → the loader assigns a palette color. */
  color?: string;
};

/** A complete, self-describing system file. */
export type PlanetarySystem = {
  format: "planetar-system";
  version: 1;
  name: string;
  bodies: SystemBody[];
};

// --- Color helpers (the engine works in numeric 0xRRGGBB; the file uses "#rrggbb"). ---

/** number 0xRRGGBB → "#rrggbb". */
export const toHexColor = (n: number): string =>
  `#${(n & 0xffffff).toString(16).padStart(6, "0")}`;

/** Lenient "#rrggbb" → number; returns `fallback` for missing/malformed input (color is cosmetic). */
function colorToNumber(color: string | undefined, fallback: number): number {
  if (typeof color !== "string") return fallback;
  const m = /^#?([0-9a-fA-F]{6})$/.exec(color.trim());
  return m ? parseInt(m[1], 16) : fallback;
}

/** Trim serialized numbers to 3 decimals so exported JSON stays readable. */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

// --- Conversions between the wire format and the engine's runtime types. ---

/** Wire body → spec the World can add. `fallbackColor` is used when the file omits a color. */
export function systemBodyToSpec(b: SystemBody, fallbackColor: number): BodySpec {
  return {
    pos: { x: b.x, y: b.y },
    vel: { x: b.vx, y: b.vy },
    radius: radiusForMass(b.mass),
    color: colorToNumber(b.color, fallbackColor),
  };
}

/** Runtime body → wire body (for export). Uses `mass` directly, so it re-imports exactly. */
export function bodyToSystemBody(b: Body): SystemBody {
  return {
    x: round3(b.pos.x),
    y: round3(b.pos.y),
    vx: round3(b.vel.x),
    vy: round3(b.vel.y),
    mass: round3(b.mass),
    color: toHexColor(b.color),
  };
}

/** Build a system document from the live bodies. */
export function serializeSystem(name: string, bodies: Body[]): PlanetarySystem {
  return {
    format: "planetar-system",
    version: 1,
    name,
    bodies: bodies.map(bodyToSystemBody),
  };
}

/** Pretty-print a system to JSON text. */
export const systemToJson = (sys: PlanetarySystem): string =>
  JSON.stringify(sys, null, 2);

/**
 * Parse + validate system JSON. Throws an `Error` with a human-readable message on bad
 * input. Tolerant of missing `format`/`version`/`name` so minimal hand-written files load.
 */
export function parseSystem(text: string): PlanetarySystem {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Not valid JSON.");
  }
  if (typeof data !== "object" || data === null) {
    throw new Error("Invalid system file: expected a JSON object.");
  }
  const bodiesRaw = (data as { bodies?: unknown }).bodies;
  if (!Array.isArray(bodiesRaw)) {
    throw new Error('Invalid system file: missing "bodies" array.');
  }

  const bodies: SystemBody[] = bodiesRaw.map((raw, i) => {
    const src = (raw ?? {}) as Record<string, unknown>;
    const num = (key: string): number => {
      const v = src[key];
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw new Error(`Invalid system file: body ${i} has an invalid "${key}".`);
      }
      return v;
    };
    const mass = num("mass");
    if (mass <= 0) {
      throw new Error(`Invalid system file: body ${i} needs a positive "mass".`);
    }
    return {
      x: num("x"),
      y: num("y"),
      vx: num("vx"),
      vy: num("vy"),
      mass,
      color: typeof src.color === "string" ? src.color : undefined,
    };
  });

  const name = (data as { name?: unknown }).name;
  return {
    format: "planetar-system",
    version: 1,
    name: typeof name === "string" && name ? name : "Imported System",
    bodies,
  };
}

// --- Built-in presets ------------------------------------------------------------------
// Authored in ENGINE units (G, DENSITY), NOT real astronomical values — tuned to look good
// and stay bound at pixel scale. A circular orbit about a dominant central mass M at radius
// r has speed v = sqrt(G·M / r); place the satellite at angle θ and send it perpendicular.

const DEG = Math.PI / 180;

/** A satellite on a circular orbit of radius `r` (px) about a central mass at the origin. */
function orbitBody(
  centralMass: number,
  r: number,
  angleDeg: number,
  mass: number,
  color: string,
): SystemBody {
  const a = angleDeg * DEG;
  const v = Math.sqrt((G * centralMass) / r);
  return {
    x: r * Math.cos(a),
    y: r * Math.sin(a),
    vx: -v * Math.sin(a), // perpendicular to the radius → counter-clockwise orbit
    vy: v * Math.cos(a),
    mass,
    color,
  };
}

/**
 * A central star at the origin with satellites on circular orbits. The star is given the
 * velocity that cancels the satellites' total momentum, so the whole system stays put
 * instead of slowly drifting off screen.
 */
function starSystem(
  name: string,
  starMass: number,
  starColor: string,
  planets: { r: number; angleDeg: number; mass: number; color: string }[],
): PlanetarySystem {
  const bodies = planets.map((p) =>
    orbitBody(starMass, p.r, p.angleDeg, p.mass, p.color),
  );
  let px = 0;
  let py = 0;
  for (const b of bodies) {
    px += b.mass * b.vx;
    py += b.mass * b.vy;
  }
  bodies.unshift({
    x: 0,
    y: 0,
    vx: -px / starMass,
    vy: -py / starMass,
    mass: starMass,
    color: starColor,
  });
  return { format: "planetar-system", version: 1, name, bodies };
}

/** A scaled-down Sun with six planets on staggered circular orbits. */
export const SOLAR_SYSTEM: PlanetarySystem = starSystem(
  "Solar System",
  6000,
  "#ffb703", // amber sun
  [
    { r: 140, angleDeg: 10, mass: 40, color: "#e8c1a0" }, // Mercury
    { r: 210, angleDeg: 70, mass: 90, color: "#ff8a3d" }, // Venus
    { r: 300, angleDeg: 135, mass: 120, color: "#4dabf7" }, // Earth
    { r: 400, angleDeg: 205, mass: 70, color: "#ff5c5c" }, // Mars
    { r: 540, angleDeg: 265, mass: 300, color: "#ffe066" }, // Jupiter
    { r: 700, angleDeg: 320, mass: 250, color: "#c0eb75" }, // Saturn
  ],
);

/**
 * Alpha Centauri: a binary (A + B) orbiting their shared barycenter at the origin, with a
 * distant Proxima on a wide circular orbit. Positions/velocities are computed so the pair's
 * momentum cancels (`mA·vA = mB·vB`, opposite directions).
 */
export const ALPHA_CENTAURI: PlanetarySystem = (() => {
  const mA = 4000;
  const mB = 3200;
  const d = 280; // separation between the two stars
  const M = mA + mB;
  const rA = (d * mB) / M; // each star's distance from the barycenter
  const rB = (d * mA) / M;
  const vRel = Math.sqrt((G * M) / d); // relative speed for a circular binary
  const vA = (vRel * mB) / M;
  const vB = (vRel * mA) / M;
  const rP = 1000; // Proxima's wide orbit about the pair (treated as a point mass M)
  const vP = Math.sqrt((G * M) / rP);
  return {
    format: "planetar-system",
    version: 1,
    name: "Alpha Centauri",
    bodies: [
      { x: -rA, y: 0, vx: 0, vy: -vA, mass: mA, color: "#ffe066" }, // Alpha Cen A
      { x: rB, y: 0, vx: 0, vy: vB, mass: mB, color: "#ff8a3d" }, // Alpha Cen B
      { x: 0, y: rP, vx: -vP, vy: 0, mass: 30, color: "#ff5c5c" }, // Proxima
    ],
  };
})();

/** All presets offered in the UI's "Load" section. */
export const BUILT_IN_SYSTEMS: PlanetarySystem[] = [SOLAR_SYSTEM, ALPHA_CENTAURI];
