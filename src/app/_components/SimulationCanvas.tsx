"use client";

import {
  BUILT_IN_SYSTEMS,
  len,
  massForRadius,
  parseSystem,
  type PlanetarySystem,
  serializeSystem,
  sub,
  systemBodyToSpec,
  systemToJson,
  World,
  type Vec2,
} from "@engine";
import {
  ARCADE_GRAVITY_MULTIPLIER,
  LAUNCH_SCALE,
  MASS_UNIT,
} from "@engine/constants";
import {
  Application,
  Container,
  Graphics,
  Text,
  type FederatedPointerEvent,
} from "pixi.js";
import { useEffect, useRef, useState } from "react";
import { AddPlanetMachine, type AddPhase } from "./addPlanetMachine";

/** Colors cycled through as new planets are placed — spread around the hue wheel. */
const PALETTE = [
  0xff5c5c, // red
  0xff8a3d, // orange
  0xffb703, // amber
  0xffe066, // yellow
  0xc0eb75, // lime
  0x51cf66, // green
  0x20c997, // teal
  0x22d3ee, // cyan
  0x4dabf7, // sky
  0x4263eb, // blue
  0x7048e8, // violet
  0x9c36b5, // purple
  0xf06595, // pink
  0xff70a6, // rose
  0xe8c1a0, // tan
  0xf1f3f5, // near-white
];

const LABEL_STYLE = {
  fill: 0xcfd8ff,
  fontFamily: "monospace",
  fontSize: 12,
} as const;

const HINTS: Record<AddPhase, string> = {
  idle: "Click to place a planet",
  sizing: "Move to set size · click to lock",
  aiming: "Move to aim velocity · click to launch",
};

/** Fading motion trail behind each planet. */
const TRAIL_MAX = 960; // max points retained per planet (longer = more orbit history)
const TRAIL_MIN_DIST = 2; // px a planet must move before a new trail point is recorded
const TRAIL_ALPHA = 0.6; // opacity of the newest (head) trail segment
const TRAIL_BANDS = 8; // trail is stroked in this many fade bands (1 stroke each, not per segment)

/**
 * Orbital trace: a permanent, pale line each planet inks onto the scene as it travels — as if
 * the planets were drawing on a canvas. Fundamentally different from the TRAIL above: the trail
 * is a short, bright tail that fades and erases behind the planet (~1 orbit); the trace never
 * fades and never erases — it accumulates forever until Clear / a new system is loaded.
 *
 * Kept as vector geometry (so it pans and zooms crisply) split into fixed-size chunks: once a
 * chunk fills it is frozen and never redrawn again, so an ever-growing drawing doesn't rebuild
 * all of its geometry every frame — only the small active chunk does.
 */
const TRACE_MIN_DIST = 2; // px a planet must move before a new trace point is added
const TRACE_ALPHA = 0.5; // opacity of the pale trace line
const TRACE_WIDTH = 1.5; // trace line width, in constant on-screen px (independent of zoom)
const TRACE_CHUNK_POINTS = 2000; // points inked into one chunk before it's frozen

/** Selectable simulation speeds; 0 pauses. The slider snaps through these by index. */
const SPEEDS: readonly number[] = [
  0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256,
];

/** Zoom limits and the multiplier applied per +/- button press. */
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 50;
const ZOOM_STEP = 1.25;

/** Reference grid drawn behind the sim so planet motion is legible against fixed lines. */
const GRID_TARGET_PX = 80; // desired on-screen spacing; the world step adapts to zoom
const GRID_COLOR_MINOR = 0x1a2130;
const GRID_COLOR_MAJOR = 0x28324c;
const GRID_COLOR_AXIS = 0x3d4a6b; // the world x=0 / y=0 lines

/** Draws a short arrowhead at `to`, pointing along the direction from `from` to `to`. */
function drawArrowhead(g: Graphics, from: Vec2, to: Vec2, color: number): void {
  const dir = sub(to, from);
  const angle = Math.atan2(dir.y, dir.x);
  const size = 10;
  const spread = Math.PI / 7;
  g.moveTo(to.x, to.y)
    .lineTo(
      to.x - size * Math.cos(angle - spread),
      to.y - size * Math.sin(angle - spread),
    )
    .moveTo(to.x, to.y)
    .lineTo(
      to.x - size * Math.cos(angle + spread),
      to.y - size * Math.sin(angle + spread),
    )
    .stroke({ width: 2, color });
}

/**
 * Compact mass label. `storedMass` is in MASS_UNIT units; multiply back to kilograms for
 * display, e.g. stored 2.5 → "2.5e15 kg", stored 14000 → "1.4e19 kg".
 */
function formatMass(storedMass: number): string {
  const [mantissa, exp] = (storedMass * MASS_UNIT).toExponential(1).split("e");
  return `${mantissa}e${Number(exp)} kg`;
}

export default function SimulationCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<World | null>(null);
  const machineRef = useRef<AddPlanetMachine | null>(null);
  const colorIndexRef = useRef(0);
  // React state drives only the HUD (hint + active-speed highlight). The live simulation
  // lives in Pixi/refs so the React Compiler never tears it down on re-render. The ticker
  // reads the speed through timeScaleRef so changing speed never restarts the loop.
  const [phase, setPhase] = useState<AddPhase>("idle");
  const [timeScale, setTimeScale] = useState(1);
  const timeScaleRef = useRef(1);
  const setSpeed = (v: number) => {
    timeScaleRef.current = v;
    setTimeScale(v);
  };
  const [speedOpen, setSpeedOpen] = useState(false);
  // Systems dropdown (presets + import/export) open state, and the last import error.
  const [systemsOpen, setSystemsOpen] = useState(false);
  const [systemError, setSystemError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Grid visibility. The ref is the source of truth the render loop reads each frame.
  const [showGrid, setShowGrid] = useState(true);
  const showGridRef = useRef(true);
  const toggleGrid = () => {
    const next = !showGridRef.current;
    showGridRef.current = next;
    setShowGrid(next);
  };
  // Long orbital trace (opt-in). Same ref-mirrors-state pattern as the grid: the render
  // loop reads the ref each frame; the state only drives the button highlight.
  const [showTrace, setShowTrace] = useState(false);
  const showTraceRef = useRef(false);
  const toggleTrace = () => {
    const next = !showTraceRef.current;
    showTraceRef.current = next;
    setShowTrace(next);
  };
  // Wipes the accumulated trace "ink"; wired up once Pixi initializes (see init).
  const clearTracesRef = useRef<(() => void) | null>(null);
  const [zoom, setZoom] = useState(1);
  // Imperative zoom handle, wired up once Pixi initializes; used by the on-screen buttons.
  const zoomApiRef = useRef<{
    in: () => void;
    out: () => void;
    reset: () => void;
    /** Fit the camera to all current bodies (used after loading a system). */
    frame: () => void;
  } | null>(null);
  // Gravity mode: false = realistic (1×), true = arcade (50×). The ref lets the live World
  // be updated immediately and lets a remount restore the chosen mode.
  const [arcade, setArcade] = useState(false);
  const gravityScaleRef = useRef(1);
  const setMode = (isArcade: boolean) => {
    const scale = isArcade ? ARCADE_GRAVITY_MULTIPLIER : 1;
    gravityScaleRef.current = scale;
    if (worldRef.current) worldRef.current.gravityScale = scale;
    setArcade(isArcade);
  };

  useEffect(() => {
    let destroyed = false; // component unmounted (maybe before init resolves)
    let ready = false; // app.init() finished — app is now safe to destroy
    const app = new Application();
    const world = new World();
    const machine = new AddPlanetMachine();
    worldRef.current = world;
    machineRef.current = machine;
    world.gravityScale = gravityScaleRef.current;
    // Holds teardown for browser-level listeners registered once init completes.
    const cleanupRef = { current: null as (() => void) | null };
    const destroyApp = () => {
      try {
        app.destroy(true, { children: true, texture: true });
      } catch {
        // app may not be fully initialized yet — safe to ignore.
      }
    };

    const init = async () => {
      await app.init({
        resizeTo: window,
        background: "#05060a",
        antialias: true,
        resolution: window.devicePixelRatio || 1,
        autoDensity: true,
      });
      if (destroyed) {
        destroyApp();
        return;
      }
      ready = true;
      containerRef.current?.appendChild(app.canvas);

      // Screen-space reference grid, drawn behind everything. It's redrawn each frame from
      // fixed world positions projected to screen, so planets visibly traverse fixed lines.
      const gridGfx = new Graphics();

      // World-space layers (trails + bodies) live inside a camera container we scale and
      // translate to zoom. Text and the gesture preview stay in screen space so they stay
      // crisp at any zoom; their positions are projected world→screen each frame.
      const worldContainer = new Container();
      const trailsGfx = new Graphics();
      const bodiesGfx = new Graphics();
      worldContainer.addChild(trailsGfx, bodiesGfx);

      const labelLayer = new Container();
      const previewGfx = new Graphics();
      const previewLabel = new Text({ text: "", style: LABEL_STYLE });
      previewLabel.anchor.set(0, 0.5);
      previewLabel.visible = false;
      app.stage.addChild(
        gridGfx,
        worldContainer,
        labelLayer,
        previewGfx,
        previewLabel,
      );

      const labels = new Map<number, Text>();
      const trails = new Map<number, Vec2[]>();

      // --- Orbital trace ("ink"): permanent vector geometry, drawn beneath the trail. Each
      // body accumulates points into an active chunk (a Graphics we redraw each frame); when a
      // chunk fills it's frozen — left untouched so Pixi keeps its cached geometry — and a fresh
      // chunk continues from the same point, so the line stays unbroken across the seam. Frozen
      // chunks stay in traceLayer forever (that's the drawing); Clear / load removes them all.
      const traceLayer = new Container();
      worldContainer.addChildAt(traceLayer, 0); // beneath trailsGfx + bodiesGfx
      const traceState = new Map<
        number,
        { pts: Vec2[]; gfx: Graphics; color: number }
      >();
      clearTracesRef.current = () => {
        for (const c of traceLayer.removeChildren()) c.destroy();
        traceState.clear();
      };

      // --- Camera: a uniform scale + translate on worldContainer. ---
      const screenToWorld = (sx: number, sy: number): Vec2 => ({
        x: (sx - worldContainer.position.x) / worldContainer.scale.x,
        y: (sy - worldContainer.position.y) / worldContainer.scale.y,
      });
      const worldToScreen = (wx: number, wy: number): Vec2 => ({
        x: wx * worldContainer.scale.x + worldContainer.position.x,
        y: wy * worldContainer.scale.y + worldContainer.position.y,
      });
      // Zoom toward a focal screen point, keeping the world point under it fixed on screen.
      const zoomTo = (target: number, focusX: number, focusY: number) => {
        const s1 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
        const w = screenToWorld(focusX, focusY);
        worldContainer.scale.set(s1);
        worldContainer.position.set(focusX - w.x * s1, focusY - w.y * s1);
        setZoom(s1);
      };
      const screenCenter = (): [number, number] => [
        app.screen.width / 2,
        app.screen.height / 2,
      ];
      // Fit the camera so every body's disc is comfortably in view (with padding). Used
      // after loading a system, whose bodies may sit anywhere around the world origin.
      const frameBodies = () => {
        if (!world.bodies.length) return;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const b of world.bodies) {
          minX = Math.min(minX, b.pos.x - b.radius);
          minY = Math.min(minY, b.pos.y - b.radius);
          maxX = Math.max(maxX, b.pos.x + b.radius);
          maxY = Math.max(maxY, b.pos.y + b.radius);
        }
        const cx = app.screen.width / 2;
        const cy = app.screen.height / 2;
        const worldCX = (minX + maxX) / 2;
        const worldCY = (minY + maxY) / 2;
        const boxW = Math.max(maxX - minX, 1);
        const boxH = Math.max(maxY - minY, 1);
        // 0.85 leaves a margin; guard the single-body case where the box is tiny.
        const fit =
          Math.min(app.screen.width / boxW, app.screen.height / boxH) * 0.85;
        const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fit));
        worldContainer.scale.set(scale);
        worldContainer.position.set(cx - worldCX * scale, cy - worldCY * scale);
        setZoom(scale);
      };
      zoomApiRef.current = {
        in: () => zoomTo(worldContainer.scale.x * ZOOM_STEP, ...screenCenter()),
        out: () => zoomTo(worldContainer.scale.x / ZOOM_STEP, ...screenCenter()),
        reset: () => {
          worldContainer.scale.set(1);
          worldContainer.position.set(0, 0);
          setZoom(1);
        },
        frame: frameBodies,
      };

      // --- Input: a click advances the gesture; move updates the live preview. ---
      app.stage.eventMode = "static";
      app.stage.hitArea = app.screen;

      // Middle-mouse (scroll-wheel click) drag pans the camera.
      let panning = false;
      let panLast = { x: 0, y: 0 };

      const pointOf = (e: FederatedPointerEvent): Vec2 =>
        screenToWorld(e.global.x, e.global.y);

      app.stage.on("pointerdown", (e: FederatedPointerEvent) => {
        if (e.button === 1) {
          // Middle button begins a pan (no gesture change).
          panning = true;
          panLast = { x: e.global.x, y: e.global.y };
          app.canvas.style.cursor = "grabbing";
          return;
        }
        if (e.button === 2) {
          // Right-click cancels an in-progress placement.
          machine.reset();
          setPhase(machine.phase);
          return;
        }
        if (e.button !== 0) return;
        const spec = machine.click(pointOf(e), PALETTE[colorIndexRef.current]);
        if (spec) {
          world.addBody(spec);
          colorIndexRef.current = (colorIndexRef.current + 1) % PALETTE.length;
        }
        setPhase(machine.phase);
      });

      app.stage.on("pointermove", (e: FederatedPointerEvent) => {
        if (panning) {
          // Pan is a pure screen-space translation of the world container.
          worldContainer.position.x += e.global.x - panLast.x;
          worldContainer.position.y += e.global.y - panLast.y;
          panLast = { x: e.global.x, y: e.global.y };
          return;
        }
        machine.move(pointOf(e));
      });

      const endPan = () => {
        if (!panning) return;
        panning = false;
        app.canvas.style.cursor = "";
      };
      app.stage.on("pointerup", endPan);
      app.stage.on("pointerupoutside", endPan);
      // Safety net: a release outside the canvas still ends the pan.
      window.addEventListener("pointerup", endPan);

      const onContextMenu = (e: MouseEvent) => e.preventDefault();
      app.canvas.addEventListener("contextmenu", onContextMenu);

      // Suppress the browser's middle-click autoscroll so it can drive panning instead.
      const onMouseDown = (e: MouseEvent) => {
        if (e.button === 1) e.preventDefault();
      };
      app.canvas.addEventListener("mousedown", onMouseDown);

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          machine.reset();
          setPhase(machine.phase);
        }
      };
      window.addEventListener("keydown", onKeyDown);

      // Mouse wheel zooms toward the cursor. exp() gives smooth, symmetric in/out steps.
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = app.canvas.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * 0.0015);
        zoomTo(
          worldContainer.scale.x * factor,
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
      };
      app.canvas.addEventListener("wheel", onWheel, { passive: false });

      // --- Render: redraw circles + labels every frame, then the gesture preview. ---
      const drawPreview = () => {
        previewGfx.clear();
        if (machine.phase === "idle") {
          previewLabel.visible = false;
          return;
        }
        previewLabel.visible = true;
        // The gesture is drawn in screen space: project the world-space center/aim and
        // scale the radius so widths stay constant on screen but sizes track the zoom.
        const scale = worldContainer.scale.x;
        const c = worldToScreen(machine.center.x, machine.center.y);
        const screenRadius = machine.radius * scale;

        previewGfx
          .circle(c.x, c.y, screenRadius)
          .fill({ color: machine.color, alpha: 0.25 })
          .stroke({ width: 2, color: machine.color, alpha: 0.9 });
        previewGfx.circle(c.x, c.y, 2).fill(0xffffff);

        if (machine.phase === "sizing") {
          previewLabel.text = `m ${formatMass(massForRadius(machine.radius))}`;
          previewLabel.position.set(c.x + screenRadius + 6, c.y);
        } else {
          const aim = worldToScreen(machine.aim.x, machine.aim.y);
          previewGfx
            .moveTo(c.x, c.y)
            .lineTo(aim.x, aim.y)
            .stroke({ width: 2, color: 0xffd166 });
          drawArrowhead(previewGfx, c, aim, 0xffd166);
          const speed = len(sub(machine.aim, machine.center)) * LAUNCH_SCALE;
          previewLabel.text = `v ${speed.toFixed(0)}`;
          previewLabel.position.set(aim.x + 8, aim.y);
        }
      };

      // Adaptive world-space grid: pick a "nice" step (1/2/5 × 10ⁿ) whose on-screen size is
      // near GRID_TARGET_PX, then draw the visible lines, brightening every 5th and the axes.
      const drawGrid = () => {
        gridGfx.clear();
        if (!showGridRef.current) return; // grid hidden — leave it cleared
        const scale = worldContainer.scale.x;
        const ox = worldContainer.position.x;
        const oy = worldContainer.position.y;
        const w = app.screen.width;
        const h = app.screen.height;

        const raw = GRID_TARGET_PX / scale;
        const pow = Math.pow(10, Math.floor(Math.log10(raw)));
        const nn = raw / pow;
        const step = (nn < 1.5 ? 1 : nn < 3.5 ? 2 : nn < 7.5 ? 5 : 10) * pow;

        const tl = screenToWorld(0, 0);
        const br = screenToWorld(w, h);
        const minor: number[][] = [];
        const major: number[][] = [];
        const axis: number[][] = [];

        const startX = Math.floor(tl.x / step) * step;
        for (
          let x = startX, ix = Math.round(startX / step);
          x <= br.x;
          x += step, ix++
        ) {
          const sx = x * scale + ox;
          (ix === 0 ? axis : ix % 5 === 0 ? major : minor).push([sx, 0, sx, h]);
        }
        const startY = Math.floor(tl.y / step) * step;
        for (
          let y = startY, iy = Math.round(startY / step);
          y <= br.y;
          y += step, iy++
        ) {
          const sy = y * scale + oy;
          (iy === 0 ? axis : iy % 5 === 0 ? major : minor).push([0, sy, w, sy]);
        }

        const strokeSegs = (segs: number[][], color: number, width: number) => {
          if (!segs.length) return;
          for (const s of segs) gridGfx.moveTo(s[0], s[1]).lineTo(s[2], s[3]);
          gridGfx.stroke({ width, color });
        };
        strokeSegs(minor, GRID_COLOR_MINOR, 1);
        strokeSegs(major, GRID_COLOR_MAJOR, 1);
        strokeSegs(axis, GRID_COLOR_AXIS, 1.5);
      };

      // Append a trail point for each body once it has moved far enough. Called once per
      // physics sub-step (via world.update's onStep), so trails are sampled at physics
      // resolution and stay smooth even at high warp — instead of one point per rendered
      // frame, which drew long straight chords across the orbit when a body jumped far.
      const recordTrailSamples = () => {
        for (const b of world.bodies) {
          let pts = trails.get(b.id);
          if (!pts) {
            pts = [];
            trails.set(b.id, pts);
          }
          const last = pts[pts.length - 1];
          if (
            !last ||
            (last.x - b.pos.x) ** 2 + (last.y - b.pos.y) ** 2 >=
              TRAIL_MIN_DIST * TRAIL_MIN_DIST
          ) {
            pts.push({ x: b.pos.x, y: b.pos.y });
            if (pts.length > TRAIL_MAX) pts.shift();
          }
        }
      };

      // Add a trace point per body once it has moved far enough. Called per physics sub-step
      // (like the trail sampler) so the inked line stays smooth even at high warp. Points only
      // accumulate — they're never dropped — so the drawing is permanent. While the trace is
      // toggled off we lift the pen: forget every body so re-enabling starts a fresh stroke
      // instead of bridging a straight line across the gap where the pen was up.
      const inkTracePoints = () => {
        if (!showTraceRef.current) {
          if (traceState.size) traceState.clear();
          return;
        }
        for (const b of world.bodies) {
          const st = traceState.get(b.id);
          if (!st) {
            const gfx = new Graphics();
            traceLayer.addChild(gfx);
            traceState.set(b.id, {
              pts: [{ x: b.pos.x, y: b.pos.y }],
              gfx,
              color: b.color,
            });
            continue;
          }
          const last = st.pts[st.pts.length - 1];
          if (
            (last.x - b.pos.x) ** 2 + (last.y - b.pos.y) ** 2 >=
            TRACE_MIN_DIST * TRACE_MIN_DIST
          ) {
            st.pts.push({ x: b.pos.x, y: b.pos.y });
          }
        }
      };

      const draw = () => {
        drawGrid();
        bodiesGfx.clear();
        trailsGfx.clear();
        // Trails live in the scaled world container, so a fixed world-space width vanishes
        // when zoomed out and turns into a slab when zoomed in. Dividing by the camera scale
        // makes the stroke widths below read as constant SCREEN pixels at any zoom.
        const trailWidthScale = 1 / worldContainer.scale.x;
        const alive = new Set<number>();
        for (const b of world.bodies) {
          alive.add(b.id);

          // Render the trail (recorded during physics sub-steps) as a few fade bands — one
          // stroke per band, ramped faint/thin (tail) → bright/thick (head) — instead of one
          // stroke per segment, so Pixi can batch it (~TRAIL_BANDS strokes/body, not ~TRAIL_MAX).
          // Adjacent bands share a boundary point, so there's no visible gap between them.
          const pts = trails.get(b.id);
          if (pts && pts.length > 1) {
            const segs = pts.length - 1;
            for (let band = 0; band < TRAIL_BANDS; band++) {
              const start = Math.floor((band * segs) / TRAIL_BANDS);
              const end = Math.floor(((band + 1) * segs) / TRAIL_BANDS);
              if (end <= start) continue;
              trailsGfx.moveTo(pts[start].x, pts[start].y);
              for (let i = start + 1; i <= end; i++) {
                trailsGfx.lineTo(pts[i].x, pts[i].y);
              }
              const t = (band + 1) / TRAIL_BANDS; // 0→1 across tail→head
              trailsGfx.stroke({
                width: (1 + t * 2) * trailWidthScale,
                color: b.color,
                alpha: t * TRAIL_ALPHA,
              });
            }
          }

          bodiesGfx.circle(b.pos.x, b.pos.y, b.radius).fill(b.color);

          let label = labels.get(b.id);
          if (!label) {
            label = new Text({ text: "", style: LABEL_STYLE });
            label.anchor.set(0, 0.5);
            labelLayer.addChild(label);
            labels.set(b.id, label);
          }
          // Only reassign when the string actually changed — assigning `.text` re-rasterizes
          // the Pixi text texture, and mass/rounded-velocity rarely change frame to frame.
          const nextText = `m ${formatMass(b.mass)}\nv ${len(b.vel).toFixed(0)}`;
          if (label.text !== nextText) label.text = nextText;
          const s = worldToScreen(b.pos.x, b.pos.y);
          label.position.set(s.x + b.radius * worldContainer.scale.x + 6, s.y);
        }
        // Drop labels + trails for bodies that merged away or were cleared.
        for (const [id, label] of labels) {
          if (!alive.has(id)) {
            label.destroy();
            labels.delete(id);
          }
        }
        for (const id of trails.keys()) {
          if (!alive.has(id)) trails.delete(id);
        }
        // A merged/removed body stops inking, but the trace it already drew stays on the
        // canvas: just drop its active chunk from the redraw set (its Graphics is left frozen).
        for (const id of traceState.keys()) {
          if (!alive.has(id)) traceState.delete(id);
        }

        // Redraw each body's active trace chunk (frozen chunks are never touched again), at a
        // constant on-screen width regardless of zoom. Once a chunk fills, freeze it and start
        // a new one at the last point so the ink stays continuous across the seam.
        traceLayer.visible = showTraceRef.current;
        if (showTraceRef.current) {
          const traceWidth = TRACE_WIDTH * trailWidthScale;
          for (const st of traceState.values()) {
            if (st.pts.length < 2) continue;
            st.gfx.clear();
            st.gfx.moveTo(st.pts[0].x, st.pts[0].y);
            for (let i = 1; i < st.pts.length; i++) {
              st.gfx.lineTo(st.pts[i].x, st.pts[i].y);
            }
            st.gfx.stroke({
              width: traceWidth,
              color: st.color,
              alpha: TRACE_ALPHA,
              cap: "round",
              join: "round",
            });
            if (st.pts.length >= TRACE_CHUNK_POINTS) {
              const last = st.pts[st.pts.length - 1];
              const gfx = new Graphics();
              traceLayer.addChild(gfx);
              st.gfx = gfx;
              st.pts = [{ x: last.x, y: last.y }];
            }
          }
        }

        drawPreview();
      };

      const recordSamples = () => {
        recordTrailSamples();
        inkTracePoints();
      };
      app.ticker.add((ticker) => {
        world.update(ticker.deltaMS / 1000, timeScaleRef.current, recordSamples);
        draw();
      });

      cleanupRef.current = () => {
        app.canvas.removeEventListener("contextmenu", onContextMenu);
        app.canvas.removeEventListener("mousedown", onMouseDown);
        app.canvas.removeEventListener("wheel", onWheel);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("pointerup", endPan);
      };
    };

    void init();

    return () => {
      destroyed = true;
      cleanupRef.current?.();
      worldRef.current = null;
      machineRef.current = null;
      // Only destroy if init finished; otherwise init() destroys once it resolves.
      if (ready) destroyApp();
    };
  }, []);

  const handleClear = () => {
    worldRef.current?.clear();
    machineRef.current?.reset();
    clearTracesRef.current?.();
    setPhase("idle");
  };

  // Replace the current scene with a system (preset or imported), then frame the camera.
  const loadSystem = (sys: PlanetarySystem) => {
    const world = worldRef.current;
    if (!world) return;
    world.clear();
    machineRef.current?.reset();
    clearTracesRef.current?.();
    colorIndexRef.current = 0;
    sys.bodies.forEach((b, i) =>
      world.addBody(systemBodyToSpec(b, PALETTE[i % PALETTE.length])),
    );
    setPhase("idle");
    setSystemError(null);
    setSystemsOpen(false);
    zoomApiRef.current?.frame();
  };

  const handleExport = () => {
    const world = worldRef.current;
    if (!world) return;
    const json = systemToJson(serializeSystem("My System", world.bodies));
    const url = URL.createObjectURL(
      new Blob([json], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "planetary-system.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-importing the same file
    if (!file) return;
    try {
      loadSystem(parseSystem(await file.text()));
    } catch (err) {
      setSystemError(err instanceof Error ? err.message : "Failed to import.");
    }
  };

  const zoomBtnStyle: React.CSSProperties = {
    minWidth: 32,
    padding: "6px 0",
    borderRadius: 6,
    border: "1px solid rgba(207, 216, 255, 0.2)",
    background: "transparent",
    color: "#cfd8ff",
    fontFamily: "monospace",
    fontSize: 14,
    cursor: "pointer",
  };

  const segStyle = (active: boolean): React.CSSProperties => ({
    padding: "8px 14px",
    border: "none",
    background: active ? "rgba(255, 209, 102, 0.18)" : "transparent",
    color: active ? "#ffd166" : "#cfd8ff",
    fontFamily: "monospace",
    fontSize: 13,
    cursor: "pointer",
  });

  // A full-width row inside the Systems dropdown (preset / export / import).
  const menuItemStyle: React.CSSProperties = {
    textAlign: "left",
    padding: "7px 10px",
    borderRadius: 6,
    border: "1px solid rgba(207, 216, 255, 0.15)",
    background: "transparent",
    color: "#cfd8ff",
    fontFamily: "monospace",
    fontSize: 13,
    cursor: "pointer",
  };
  const menuLabelStyle: React.CSSProperties = {
    opacity: 0.5,
    fontSize: 11,
    letterSpacing: 1,
    margin: "4px 2px 0",
  };

  // The slider snaps through the discrete SPEEDS steps by index (a linear 0→256 range
  // would bunch all the useful low speeds together).
  const speedIndex = Math.max(0, SPEEDS.indexOf(timeScale));
  const speedLabel = timeScale === 0 ? "❚❚ Paused" : `${timeScale}×`;

  return (
    <div
      ref={containerRef}
      style={{ position: "fixed", inset: 0, overflow: "hidden" }}
    >
      <div
        style={{
          position: "absolute",
          top: 16,
          left: 16,
          padding: "10px 14px",
          borderRadius: 8,
          background: "rgba(10, 12, 20, 0.7)",
          color: "#cfd8ff",
          fontFamily: "monospace",
          fontSize: 13,
          lineHeight: 1.5,
          pointerEvents: "none",
          userSelect: "none",
        }}
      >
        <div style={{ fontWeight: 700, color: "#ffd166" }}>{HINTS[phase]}</div>
        <div style={{ opacity: 0.7, marginTop: 4 }}>
          click → place · move → size · click → lock · move → aim · click → launch
        </div>
        <div style={{ opacity: 0.5 }}>
          scroll = zoom · middle-drag = pan · right-click / Esc = cancel
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          top: 16,
          right: 16,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          gap: 8,
        }}
      >
        <button
          onClick={handleClear}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            border: "1px solid rgba(207, 216, 255, 0.3)",
            background: "rgba(10, 12, 20, 0.7)",
            color: "#cfd8ff",
            fontFamily: "monospace",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          Clear
        </button>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: 6,
            borderRadius: 10,
            background: "rgba(10, 12, 20, 0.7)",
          }}
        >
          <button
            onClick={() => zoomApiRef.current?.out()}
            title="Zoom out"
            style={zoomBtnStyle}
          >
            −
          </button>
          <span
            style={{
              minWidth: 52,
              textAlign: "center",
              color: "#cfd8ff",
              fontFamily: "monospace",
              fontSize: 13,
            }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => zoomApiRef.current?.in()}
            title="Zoom in"
            style={zoomBtnStyle}
          >
            +
          </button>
          <button
            onClick={() => zoomApiRef.current?.reset()}
            title="Reset view"
            style={{ ...zoomBtnStyle, minWidth: "auto", padding: "6px 10px" }}
          >
            Reset
          </button>
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          bottom: 16,
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            borderRadius: 10,
            overflow: "hidden",
            background: "rgba(10, 12, 20, 0.7)",
            fontFamily: "monospace",
            fontSize: 13,
            color: "#cfd8ff",
          }}
        >
        {speedOpen && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              padding: "12px 14px 4px",
              minWidth: 260,
            }}
          >
            <input
              type="range"
              min={0}
              max={SPEEDS.length - 1}
              step={1}
              value={speedIndex}
              onChange={(e) => setSpeed(SPEEDS[Number(e.target.value)])}
              aria-label="Simulation speed"
              style={{ width: "100%", accentColor: "#ffd166", cursor: "pointer" }}
            />
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                opacity: 0.6,
                fontSize: 11,
              }}
            >
              <span>❚❚ pause</span>
              <span>256× max</span>
            </div>
          </div>
        )}
        <button
          onClick={() => setSpeedOpen((o) => !o)}
          title="Simulation speed"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            width: "100%",
            padding: "8px 14px",
            border: "none",
            background: "transparent",
            color: "#cfd8ff",
            fontFamily: "monospace",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <span style={{ opacity: 0.7 }}>Speed</span>
          <span style={{ color: "#ffd166", fontWeight: 700 }}>{speedLabel}</span>
          <span style={{ marginLeft: "auto", opacity: 0.7 }}>
            {speedOpen ? "▾" : "▴"}
          </span>
        </button>
        </div>
        <button
          onClick={toggleGrid}
          title="Toggle grid"
          style={{
            padding: "8px 14px",
            borderRadius: 10,
            border: showGrid
              ? "1px solid #ffd166"
              : "1px solid rgba(207, 216, 255, 0.2)",
            background: showGrid
              ? "rgba(255, 209, 102, 0.15)"
              : "rgba(10, 12, 20, 0.7)",
            color: showGrid ? "#ffd166" : "#cfd8ff",
            fontFamily: "monospace",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          Grid: {showGrid ? "On" : "Off"}
        </button>
        <button
          onClick={toggleTrace}
          title="Toggle orbital trace — planets ink a permanent path"
          style={{
            padding: "8px 14px",
            borderRadius: 10,
            border: showTrace
              ? "1px solid #ffd166"
              : "1px solid rgba(207, 216, 255, 0.2)",
            background: showTrace
              ? "rgba(255, 209, 102, 0.15)"
              : "rgba(10, 12, 20, 0.7)",
            color: showTrace ? "#ffd166" : "#cfd8ff",
            fontFamily: "monospace",
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          Trace: {showTrace ? "On" : "Off"}
        </button>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            borderRadius: 10,
            overflow: "hidden",
            background: "rgba(10, 12, 20, 0.7)",
            fontFamily: "monospace",
            fontSize: 13,
            color: "#cfd8ff",
          }}
        >
          {systemsOpen && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                padding: "10px 12px 4px",
                minWidth: 220,
              }}
            >
              <div style={menuLabelStyle}>Load</div>
              {BUILT_IN_SYSTEMS.map((sys) => (
                <button
                  key={sys.name}
                  onClick={() => loadSystem(sys)}
                  style={menuItemStyle}
                >
                  {sys.name}
                </button>
              ))}
              <div
                style={{
                  borderTop: "1px solid rgba(207, 216, 255, 0.15)",
                  margin: "6px 0 0",
                }}
              />
              <div style={menuLabelStyle}>Data</div>
              <button onClick={handleExport} style={menuItemStyle}>
                Export JSON
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                style={menuItemStyle}
              >
                Import JSON…
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                style={{ display: "none" }}
              />
              {systemError && (
                <div style={{ color: "#ff8787", fontSize: 11, marginTop: 2 }}>
                  {systemError}
                </div>
              )}
            </div>
          )}
          <button
            onClick={() => setSystemsOpen((o) => !o)}
            title="Load a system · import / export JSON"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              width: "100%",
              padding: "8px 14px",
              border: "none",
              background: "transparent",
              color: "#cfd8ff",
              fontFamily: "monospace",
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            <span style={{ opacity: 0.7 }}>Systems</span>
            <span style={{ marginLeft: "auto", opacity: 0.7 }}>
              {systemsOpen ? "▾" : "▴"}
            </span>
          </button>
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          bottom: 16,
          left: 16,
          display: "flex",
          borderRadius: 8,
          overflow: "hidden",
          border: "1px solid rgba(207, 216, 255, 0.2)",
          background: "rgba(10, 12, 20, 0.7)",
        }}
        title="Gravity strength"
      >
        <button onClick={() => setMode(false)} style={segStyle(!arcade)}>
          Realistic
        </button>
        <button onClick={() => setMode(true)} style={segStyle(arcade)}>
          Arcade ×50
        </button>
      </div>
    </div>
  );
}
