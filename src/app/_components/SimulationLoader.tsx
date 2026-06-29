"use client";

import dynamic from "next/dynamic";

/**
 * Client-only boundary for the PixiJS canvas. Pixi touches `window`/WebGL at module load,
 * so the canvas must never be evaluated during server rendering. `ssr: false` is only
 * valid inside a Client Component, hence this thin wrapper.
 */
const SimulationCanvas = dynamic(() => import("./SimulationCanvas"), {
  ssr: false,
});

export default function SimulationLoader() {
  return <SimulationCanvas />;
}
