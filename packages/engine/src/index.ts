/** Public API for the planetary simulation engine. Framework-agnostic, no rendering. */
export * from "./vec2";
export * from "./body";
export * from "./constants";
export { computeAccelerations } from "./gravity";
export { mergePair, resolveMerges } from "./merge";
export { World, type BodySpec } from "./world";
export * from "./systems";
