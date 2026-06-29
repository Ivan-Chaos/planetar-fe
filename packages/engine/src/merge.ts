import { radiusForMass, type Body } from "./body";

/**
 * Merges two bodies into one, conserving mass and linear momentum. The result keeps the
 * lower of the two ids (deterministic) and the heavier body's color.
 */
export function mergePair(a: Body, b: Body): Body {
  const mass = a.mass + b.mass;
  return {
    id: Math.min(a.id, b.id),
    mass,
    // Momentum-conserving velocity: (mA·vA + mB·vB) / (mA + mB).
    vel: {
      x: (a.mass * a.vel.x + b.mass * b.vel.x) / mass,
      y: (a.mass * a.vel.y + b.mass * b.vel.y) / mass,
    },
    // Center of mass.
    pos: {
      x: (a.mass * a.pos.x + b.mass * b.pos.x) / mass,
      y: (a.mass * a.pos.y + b.mass * b.pos.y) / mass,
    },
    radius: radiusForMass(mass),
    color: a.mass >= b.mass ? a.color : b.color,
  };
}

/**
 * Repeatedly merges any overlapping pair until a full pass finds none. Restarting after
 * each merge correctly collapses a 3-way pile-up in a single frame. O(n²) per pass — fine
 * for the small body counts in this POC. Returns a new array; does not mutate the input.
 */
export function resolveMerges(bodies: Body[]): Body[] {
  let result = bodies;
  let merged = true;

  while (merged) {
    merged = false;
    outer: for (let i = 0; i < result.length; i++) {
      for (let j = i + 1; j < result.length; j++) {
        const a = result[i];
        const b = result[j];
        const dx = a.pos.x - b.pos.x;
        const dy = a.pos.y - b.pos.y;
        const sumR = a.radius + b.radius;
        if (dx * dx + dy * dy < sumR * sumR) {
          const combined = mergePair(a, b);
          // Drop i and j, append the merged body.
          result = result.filter((_, k) => k !== i && k !== j);
          result.push(combined);
          merged = true;
          break outer;
        }
      }
    }
  }

  return result;
}
