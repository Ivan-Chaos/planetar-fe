/**
 * Tunable constants for the simulation. The world works in SCREEN PIXELS as its unit of
 * length (1 unit = 1px), so these are tuned for "looks good on screen", not real physics.
 */

/**
 * Gravitational constant, hand-tuned to the engine's scale (pixels for length, MASS_UNIT for
 * mass) — not the real 6.674e-11. Because gravity depends only on the product G·mass, G is the
 * partner of the mass scale: the presets carry REAL masses (stored in MASS_UNIT units, so the
 * Sun is 1.989e15), and G is set so those orbit at a watchable, stable pace. One consequence
 * of real masses under a single G: heavier systems orbit faster than lighter ones at the same
 * radius — the Sun's planets are lively at 1×, while the moon systems and Earth–Moon want more
 * time-warp. This value keeps that whole spread inside the speed slider's range.
 */
export const G = 2e-9;

/**
 * Gravity multiplier for "arcade" mode. The base Newtonian calculation (multiplier 1) is
 * the "realistic" feel; arcade scales the effective G by this factor for fast, dramatic
 * orbits and slingshots.
 */
export const ARCADE_GRAVITY_MULTIPLIER = 50;

/**
 * Plummer softening length (px). Added in quadrature to the pairwise distance so the
 * force stays finite as two bodies approach — prevents the close-range singularity that
 * would otherwise fling a body off screen in a single frame. Roughly a small planet's radius.
 */
export const SOFTENING = 8;

/**
 * The unit mass is stored and computed in, in kilograms. Masses live in the engine as small
 * multiples of this (a 2.5e15 kg body is stored as `mass: 2.5`), which keeps every number tame
 * — no 1e30-scale magnitudes to overflow or lose precision — while the UI multiplies back by
 * MASS_UNIT to display honest kilograms. All physics (G, gravity) already operates in these
 * units, so nothing is converted at run time; only display multiplies by MASS_UNIT.
 */
export const MASS_UNIT = 1e15;

/**
 * Minimum mass of any body, in MASS_UNIT units (so 1 = 1e15 kg, the base weight). Mass — not
 * radius — is the authoritative physical quantity a body carries (see BodySpec / Body); the
 * World clamps every body to at least this.
 */
export const MIN_MASS = 1;

/**
 * The mass↔size law: mass = SIZE_COEFF · radius^SIZE_EXPONENT (so radius = (mass / SIZE_COEFF)^
 * (1 / SIZE_EXPONENT)). Weight scales STEEPLY with size — with the exponent at 8, doubling a
 * body's radius makes it 256× heavier. This is deliberate: real masses span ~10 orders of
 * magnitude (a small moon vs a star), and a steep power compresses that into a tight, always-
 * visible radius range (~3px small moons up to ~60px stars) while a star still stays a compact
 * disc instead of swallowing the screen. It's a power law (polynomial), not the old exponential
 * map, so a large hand-drawn radius can't blow the mass up to Infinity.
 *
 * Creation-time conversion only (hand-drawn radius → stored mass, and preset mass → display
 * radius); mass is stored independently, so a future per-body density could vary it.
 */
export const SIZE_EXPONENT = 8;
export const SIZE_COEFF = 10;

/** Fixed physics timestep (seconds). The integrator advances in increments of this while
 * the per-frame step count stays under the cap below; beyond that the step grows instead. */
export const FIXED_DT = 1 / 120;

/**
 * Hard cap on physics sub-steps per rendered frame, INDEPENDENT of time-warp. This bounds
 * the per-frame CPU cost so the frame rate stays stable at any speed. When a frame's warped
 * time would need more than this many FIXED_DT steps, the step size grows instead of the
 * count exploding — a little coarser at extreme warp, but smooth (no spiral-of-death, no
 * dropped-time judder). At 60fps, `timeScale ≲ 60` still runs at the full FIXED_DT fidelity.
 */
export const MAX_STEPS_PER_FRAME = 120;

/** Clamp for a single frame's elapsed time (seconds) — e.g. after the tab was backgrounded. */
export const MAX_FRAME_DT = 1 / 15;

/**
 * Converts the velocity-aim drag (in px) into launch velocity (px/s).
 * Dragging further = faster. Tuned alongside G for a pleasant orbital feel.
 */
export const LAUNCH_SCALE = 0.15;

/** Minimum planet radius (px) so a tiny accidental drag still yields a visible body. */
export const MIN_RADIUS = 4;
