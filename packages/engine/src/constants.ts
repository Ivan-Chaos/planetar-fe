/**
 * Tunable constants for the simulation. The world works in SCREEN PIXELS as its unit of
 * length (1 unit = 1px), so these are tuned for "looks good on screen", not real physics.
 */

/**
 * Gravitational constant. Real gravity (6.674e-11) is far too weak at pixel/mass scales,
 * so this is hand-tuned so that hand-placed planets visibly attract within a few seconds.
 */
export const G = 4;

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
 * Mass-to-area density: mass = DENSITY * radius². We use AREA (r²), not volume (r³),
 * because this is a 2D top-down view of filled discs — mass should scale with the disc
 * the user actually sees. Merging two equal planets then yields ~1.41× the radius.
 */
export const DENSITY = 1;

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
