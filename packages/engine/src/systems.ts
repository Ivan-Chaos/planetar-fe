/**
 * Planetary-system serialization + built-in presets.
 *
 * The saved format is deliberately minimal: a body's motion is fully described by its
 * position, velocity and mass, so that's all we store (plus an optional cosmetic color).
 * Mass (kg) is the stored physical quantity — it round-trips through the engine untouched;
 * the display radius is derived from it on load via `radiusForMass`.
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
  /** Mass in MASS_UNIT units (1 = 1e15 kg) — the stored physical quantity; the display radius is derived from it on load. */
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
    mass: b.mass,
    radius: radiusForMass(b.mass), // display size derived from the stored mass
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
// Masses are in MASS_UNIT units (1 = 1e15 kg), NOT real astronomical values — tuned to look
// good and, crucially, to stay BOUND and stable at pixel scale (verified by long N-body runs).
// So `1.4e19 kg` is stored as `14000`. Distances are pixels. Sizes come from the sphere law
// radius = ∛(mass / DENSITY): a heavy central body stays a compact disc.
//
// A satellite on a circular orbit about a central mass M at radius r has speed
// v = sqrt(G·M / r); place it at angle θ and send it perpendicular to the radius.
//
// The formula assumes the central body is FIXED. Here every body is free, so a satellite's
// gravity tugs the center too — if the satellites are heavy relative to the center it wobbles,
// orbits turn eccentric, neighbours cross, and everything merges within seconds. The fix is a
// large mass ratio (center ≫ satellites) plus generous orbital spacing, so the point-mass
// circular formula stays an excellent approximation and orbits hold for the long haul.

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
 * A dominant central body at the origin (a star, or a planet for a moon system) with
 * satellites on circular orbits. The center is given the velocity that cancels the
 * satellites' total momentum, so the whole system's barycenter stays put instead of
 * drifting off screen. Keep `centralMass` well above the satellite masses for stable orbits.
 */
function centralSystem(
  name: string,
  centralMass: number,
  centralColor: string,
  satellites: { r: number; angleDeg: number; mass: number; color: string }[],
): PlanetarySystem {
  const bodies = satellites.map((s) =>
    orbitBody(centralMass, s.r, s.angleDeg, s.mass, s.color),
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
    vx: -px / centralMass,
    vy: -py / centralMass,
    mass: centralMass,
    color: centralColor,
  });
  return { format: "planetar-system", version: 1, name, bodies };
}

/**
 * A scaled Sun with six planets (masses in MASS_UNIT units; the Sun ≫ the planets). Orbits are
 * spaced with growing gaps so the whole thing holds together indefinitely — inner planets stay
 * near-circular; Mars keeps a gentle ~0.13 eccentricity, like the real one. Angles are spread
 * ~evenly so the initial barycenter sits near the Sun. (Sun 14000 = 1.4e19 kg displayed.)
 */
export const SOLAR_SYSTEM: PlanetarySystem = centralSystem(
  "Solar System",
  14000, // the Sun (1.4e19 kg)
  "#ffb703", // amber
  [
    { r: 210, angleDeg: 0, mass: 6, color: "#b0a190" }, // Mercury
    { r: 320, angleDeg: 65, mass: 11, color: "#e8b84b" }, // Venus
    { r: 460, angleDeg: 130, mass: 13, color: "#4dabf7" }, // Earth
    { r: 650, angleDeg: 195, mass: 8, color: "#ff5c5c" }, // Mars
    { r: 1000, angleDeg: 255, mass: 30, color: "#d9a066" }, // Jupiter
    { r: 1520, angleDeg: 320, mass: 22, color: "#e6c86e" }, // Saturn
  ],
);

/**
 * Jupiter and the four Galilean moons. Jupiter (9000) dwarfs the moons (5–10), so the orbits
 * are essentially perfect circles.
 */
export const JUPITER_MOONS: PlanetarySystem = centralSystem(
  "Jupiter & the Galilean Moons",
  9000, // Jupiter
  "#d9a066", // banded tan
  [
    { r: 175, angleDeg: 20, mass: 6, color: "#ffe066" }, // Io — sulfur yellow
    { r: 250, angleDeg: 110, mass: 5, color: "#dfe9f5" }, // Europa — icy white
    { r: 350, angleDeg: 200, mass: 10, color: "#b8a894" }, // Ganymede — tan-grey (largest)
    { r: 480, angleDeg: 300, mass: 7, color: "#7a6f5d" }, // Callisto — dark, cratered
  ],
);

/**
 * Saturn with five of its major moons, Titan the standout. Same recipe as Jupiter's system:
 * a heavy primary keeps the light moons on tidy circular tracks.
 */
export const SATURN_MOONS: PlanetarySystem = centralSystem(
  "Saturn & Its Moons",
  8000, // Saturn
  "#e6c86e", // pale straw
  [
    { r: 165, angleDeg: 0, mass: 3, color: "#ffffff" }, // Enceladus — bright ice
    { r: 235, angleDeg: 80, mass: 4, color: "#d7e2e8" }, // Tethys
    { r: 330, angleDeg: 160, mass: 5, color: "#c9c0b0" }, // Rhea
    { r: 470, angleDeg: 240, mass: 13, color: "#e0a24a" }, // Titan — big & orange
    { r: 690, angleDeg: 315, mass: 5, color: "#8a8378" }, // Iapetus — two-tone
  ],
);

/** The Earth and its Moon: the simplest orbit — one satellite, near-perfect circle. */
export const EARTH_MOON: PlanetarySystem = centralSystem(
  "Earth & Moon",
  4000, // Earth
  "#4dabf7", // ocean blue
  [{ r: 220, angleDeg: 30, mass: 8, color: "#cfd8dd" }], // the Moon
);

/**
 * Alpha Centauri: the close binary A + B orbiting their shared barycenter, with distant Proxima
 * on a wide orbit about the pair (masses in MASS_UNIT units). The binary's own momentum cancels
 * (`mA·vA = mB·vB`); Proxima's does not, so after placing all three we shift into the barycentre
 * frame (subtract the centre-of-mass velocity from every body) so the system doesn't drift off.
 */
export const ALPHA_CENTAURI: PlanetarySystem = (() => {
  const mA = 4000;
  const mB = 3200;
  const mP = 30; // Proxima
  const d = 280; // separation between the two stars
  const M = mA + mB;
  const rA = (d * mB) / M; // each star's distance from the barycenter
  const rB = (d * mA) / M;
  const vRel = Math.sqrt((G * M) / d); // relative speed for a circular binary
  const vA = (vRel * mB) / M;
  const vB = (vRel * mA) / M;
  const rP = 1000; // Proxima's wide orbit about the pair (treated as a point mass M)
  const vP = Math.sqrt((G * M) / rP);
  const bodies = [
    { x: -rA, y: 0, vx: 0, vy: -vA, mass: mA, color: "#ffe066" }, // Alpha Cen A
    { x: rB, y: 0, vx: 0, vy: vB, mass: mB, color: "#ff8a3d" }, // Alpha Cen B
    { x: 0, y: rP, vx: -vP, vy: 0, mass: mP, color: "#ff5c5c" }, // Proxima
  ];
  // Shift to the barycentre frame so the system stays put (see doc above).
  let px = 0;
  let py = 0;
  let mTotal = 0;
  for (const b of bodies) {
    px += b.mass * b.vx;
    py += b.mass * b.vy;
    mTotal += b.mass;
  }
  for (const b of bodies) {
    b.vx -= px / mTotal;
    b.vy -= py / mTotal;
  }
  return { format: "planetar-system", version: 1, name: "Alpha Centauri", bodies };
})();

/**
 * The figure-eight: three equal masses chasing each other along a single shared figure-8
 * curve — the famous Chenciner–Montgomery choreography, one of the few known stable exact
 * solutions to the three-body problem. Built from the canonical initial conditions (for
 * G = 1, m = 1), then rescaled to this engine: positions by a length α, velocities by
 * sqrt(G·m / α) — the exact scaling that maps one gravitational solution onto another. At
 * α = 220 the bodies never approach closer than ~150px, so the pixel-scale softening leaves
 * the delicate orbit intact. Best watched with the orbital Trace on.
 */
export const FIGURE_EIGHT: PlanetarySystem = (() => {
  const m = 90;
  const alpha = 220; // length scale (px)
  const vs = Math.sqrt((G * m) / alpha); // velocity scale
  const x = 0.97000436 * alpha;
  const y = -0.24308753 * alpha;
  const v3x = -0.93240737 * vs;
  const v3y = -0.86473146 * vs;
  const vx = 0.4662036850 * vs; // = -v3 / 2 (shared by the two outer bodies)
  const vy = 0.4323657300 * vs;
  return {
    format: "planetar-system",
    version: 1,
    name: "Figure-Eight",
    bodies: [
      { x, y, vx, vy, mass: m, color: "#4dabf7" },
      { x: -x, y: -y, vx, vy, mass: m, color: "#ff8a3d" },
      { x: 0, y: 0, vx: v3x, vy: v3y, mass: m, color: "#c0eb75" },
    ],
  };
})();

/** All presets offered in the UI's "Load" section. */
export const BUILT_IN_SYSTEMS: PlanetarySystem[] = [
  SOLAR_SYSTEM,
  JUPITER_MOONS,
  SATURN_MOONS,
  EARTH_MOON,
  ALPHA_CENTAURI,
  FIGURE_EIGHT,
];
