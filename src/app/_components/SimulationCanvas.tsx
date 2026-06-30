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

/** Colors cycled through as new planets are placed. */
const PALETTE = [
  0xff6b6b, 0xffd166, 0x06d6a0, 0x4cc9f0, 0xb5179e, 0xf4a261, 0x90be6d,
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

/** Selectable simulation speeds shown in the bottom toolbar; 0 pauses. */
const SPEEDS = [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256] as const;

/** Zoom limits and the multiplier applied per +/- button press. */
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 50;
const ZOOM_STEP = 1.25;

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
      app.stage.addChild(worldContainer, labelLayer, previewGfx, previewLabel);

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

      const draw = () => {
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
          flexWrap: "wrap",
          justifyContent: "center",
          maxWidth: "92vw",
          gap: 6,
          padding: 6,
          borderRadius: 10,
          background: "rgba(10, 12, 20, 0.7)",
        }}
      >
        {SPEEDS.map((v) => {
          const active = timeScale === v;
          return (
            <button
              key={v}
              onClick={() => setSpeed(v)}
              title={v === 0 ? "Pause" : `${v}× speed`}
              style={{
                minWidth: 44,
                padding: "6px 10px",
                borderRadius: 6,
                border: active
                  ? "1px solid #ffd166"
                  : "1px solid rgba(207, 216, 255, 0.2)",
                background: active ? "rgba(255, 209, 102, 0.15)" : "transparent",
                color: active ? "#ffd166" : "#cfd8ff",
                fontFamily: "monospace",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {v === 0 ? "❚❚" : `${v}×`}
            </button>
          );
        })}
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
