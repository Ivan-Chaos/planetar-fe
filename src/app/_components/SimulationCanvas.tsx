"use client";

import {
  len,
  massForRadius,
  sub,
  World,
  type Vec2,
} from "@engine";
import { ARCADE_GRAVITY_MULTIPLIER, LAUNCH_SCALE } from "@engine/constants";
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
  // Grid visibility. The ref is the source of truth the render loop reads each frame.
  const [showGrid, setShowGrid] = useState(true);
  const showGridRef = useRef(true);
  const toggleGrid = () => {
    const next = !showGridRef.current;
    showGridRef.current = next;
    setShowGrid(next);
  };
  const [zoom, setZoom] = useState(1);
  // Imperative zoom handle, wired up once Pixi initializes; used by the on-screen buttons.
  const zoomApiRef = useRef<{
    in: () => void;
    out: () => void;
    reset: () => void;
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
      zoomApiRef.current = {
        in: () => zoomTo(worldContainer.scale.x * ZOOM_STEP, ...screenCenter()),
        out: () => zoomTo(worldContainer.scale.x / ZOOM_STEP, ...screenCenter()),
        reset: () => {
          worldContainer.scale.set(1);
          worldContainer.position.set(0, 0);
          setZoom(1);
        },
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
          previewLabel.text = `m ${Math.round(massForRadius(machine.radius))}`;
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

      const draw = () => {
        drawGrid();
        bodiesGfx.clear();
        trailsGfx.clear();
        const alive = new Set<number>();
        for (const b of world.bodies) {
          alive.add(b.id);

          // Record a new trail point once the planet has moved far enough (so a stationary
          // or paused planet doesn't pile up duplicate points), capped to a fixed length.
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
          // Draw the trail as per-segment strokes whose alpha + width ramp from faint/thin
          // at the tail (oldest) to bright/thick at the head (newest).
          for (let i = 1; i < pts.length; i++) {
            const t = i / (pts.length - 1);
            trailsGfx
              .moveTo(pts[i - 1].x, pts[i - 1].y)
              .lineTo(pts[i].x, pts[i].y)
              .stroke({ width: 1 + t * 2, color: b.color, alpha: t * TRAIL_ALPHA });
          }

          bodiesGfx.circle(b.pos.x, b.pos.y, b.radius).fill(b.color);

          let label = labels.get(b.id);
          if (!label) {
            label = new Text({ text: "", style: LABEL_STYLE });
            label.anchor.set(0, 0.5);
            labelLayer.addChild(label);
            labels.set(b.id, label);
          }
          label.text = `m ${Math.round(b.mass)}\nv ${len(b.vel).toFixed(0)}`;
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
        drawPreview();
      };

      app.ticker.add((ticker) => {
        world.update(ticker.deltaMS / 1000, timeScaleRef.current);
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
    setPhase("idle");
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
