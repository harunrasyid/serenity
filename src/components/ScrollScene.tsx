import { useEffect, useRef } from "react";
import {
  makePaperPattern,
  rasterizeBoat,
  rasterizeFeatures,
  type FeatureMark,
  type FeatureSprite,
} from "../shan-shui/rasterize";

const PAN_SPEED = 16;
const LOOKAHEAD = 512;
const SEED = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const WINDY = 800;
const ZOOM = 1.142;
const VIEW_HEIGHT = 800 / 1.142;
const RIVER_Y = VIEW_HEIGHT - 90;
/** Hold the ink stains at least this long so generation can finish. */
const MIN_WAIT_MS = 3200;
const DRY_MS = 1600;

type IntroPhase = "wait" | "dry" | "done";

type BoatSprite = {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
};

type InkStain = {
  nx: number;
  ny: number;
  maxR: number;
  a: number;
  grow: number;
  stretch: number;
};

const STAINS: InkStain[] = [
  { nx: 0.5, ny: 0.4, maxR: 0.42, a: 0.36, grow: 0.28, stretch: 1.15 },
  { nx: 0.2, ny: 0.26, maxR: 0.24, a: 0.28, grow: 0.22, stretch: 1.35 },
  { nx: 0.78, ny: 0.3, maxR: 0.26, a: 0.3, grow: 0.25, stretch: 0.85 },
  { nx: 0.36, ny: 0.68, maxR: 0.2, a: 0.24, grow: 0.2, stretch: 1.2 },
  { nx: 0.68, ny: 0.72, maxR: 0.18, a: 0.22, grow: 0.18, stretch: 0.9 },
  { nx: 0.12, ny: 0.55, maxR: 0.16, a: 0.2, grow: 0.17, stretch: 1.4 },
];

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

export function ScrollScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const worker = new Worker(
      new URL("../shan-shui/engine.worker.js", import.meta.url),
      { type: "module" },
    );

    const sprites: FeatureSprite[] = [];
    const shore: { x: number; y: number }[] = [];
    const layer = document.createElement("canvas");
    let paperPattern: CanvasPattern | null = null;
    const mountedIds = new Set<string>();
    let boatSprite: BoatSprite | null = null;
    let cursx = 0;
    let xmax = 0;
    let cwid = 512;
    let viewHeight = VIEW_HEIGHT;
    let riverY = RIVER_Y;
    let raf = 0;
    let lastTs = performance.now();
    let disposed = false;
    let waiting = false;
    let lastDropAt = 0;
    let introPhase: IntroPhase = "wait";
    let introStartedAt = performance.now();
    let dryStartedAt = 0;
    let sceneReady = false;
    let boatReady = false;
    let rasterizedXmax = 0;
    let panSpeed = PAN_SPEED;
    const abort = new AbortController();

    const windxFor = () => {
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      return Math.max(1200, WINDY * aspect);
    };
    let windx = windxFor();
    const viewW = () => windx / ZOOM;

    const shoreYAt = (x: number) => {
      if (shore.length === 0) return riverY;
      if (x <= shore[0].x) return shore[0].y;
      const last = shore[shore.length - 1];
      if (x >= last.x) return last.y;
      let lo = 0;
      let hi = shore.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (shore[mid].x <= x) lo = mid;
        else hi = mid;
      }
      const a = shore[lo];
      const b = shore[hi];
      const t = (x - a.x) / Math.max(1e-6, b.x - a.x);
      return a.y + (b.y - a.y) * t;
    };

    const requestChunkIfNeeded = () => {
      if (disposed || waiting) return;
      const need = cursx + viewW() + LOOKAHEAD;
      if (xmax >= need) return;
      waiting = true;
      worker.postMessage({ type: "ensure", xmin: cursx, xmax: need });
    };

    const firstViewCovered = () =>
      rasterizedXmax >= cursx + viewW() + cwid;

    const tryBeginDry = (now = performance.now()) => {
      if (introPhase !== "wait") return;
      if (!sceneReady || !boatReady) return;
      if (!firstViewCovered()) return;
      if (now - introStartedAt < MIN_WAIT_MS) return;
      introPhase = "dry";
      dryStartedAt = now;
    };

    const resizeCanvas = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      layer.width = canvas.width;
      layer.height = canvas.height;
      windx = windxFor();
      paperPattern = null;
    };

    const drawStains = (
      ctx: CanvasRenderingContext2D,
      cssW: number,
      cssH: number,
      elapsed: number,
      alphaMul: number,
    ) => {
      if (alphaMul <= 0.01) return;
      const minSide = Math.min(cssW, cssH);
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      for (let i = 0; i < STAINS.length; i++) {
        const s = STAINS[i];
        const growT = 1 - Math.exp(-elapsed * s.grow);
        const r = s.maxR * minSide * growT;
        if (r < 1) continue;
        const cx = cssW * s.nx + Math.sin(elapsed * 0.7 + i) * 6;
        const cy = cssH * s.ny + Math.cos(elapsed * 0.55 + i * 1.3) * 5;
        const rx = r;
        const ry = r * s.stretch;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / rx);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        const a0 = (s.a * alphaMul).toFixed(3);
        const a1 = (s.a * 0.45 * alphaMul).toFixed(3);
        g.addColorStop(0, `rgba(38,38,42,${a0})`);
        g.addColorStop(0.55, `rgba(50,50,55,${a1})`);
        g.addColorStop(1, "rgba(70,70,75,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        // Soft secondary blot for irregular edges
        const ox = (Math.sin(i * 2.1 + 1) * 0.28) * rx;
        const oy = (Math.cos(i * 1.7 + 2) * 0.22) * rx;
        const r2 = rx * 0.55;
        const g2 = ctx.createRadialGradient(ox, oy, 0, ox, oy, r2);
        g2.addColorStop(0, `rgba(32,32,36,${(s.a * 0.5 * alphaMul).toFixed(3)})`);
        g2.addColorStop(1, "rgba(70,70,75,0)");
        ctx.fillStyle = g2;
        ctx.beginPath();
        ctx.arc(ox, oy, r2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    };

    const drawSceneLayer = (
      ts: number,
      cssW: number,
      cssH: number,
      dpr: number,
      vw: number,
      vh: number,
      ox: number,
      oy: number,
      scale: number,
    ) => {
      const lctx = layer.getContext("2d");
      if (!lctx) return;

      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lctx.globalCompositeOperation = "source-over";
      lctx.fillStyle = "#ffffff";
      lctx.fillRect(0, 0, cssW, cssH);
      lctx.save();
      lctx.beginPath();
      lctx.rect(0, 0, cssW, cssH);
      lctx.clip();
      lctx.translate(ox, oy);
      lctx.scale(scale, scale);
      lctx.translate(-cursx, 0);

      const left = cursx - 80;
      const right = cursx + vw + 80;
      for (const sprite of sprites) {
        if (sprite.x + sprite.w < left || sprite.x > right) continue;
        lctx.drawImage(sprite.canvas, sprite.x, sprite.y, sprite.w, sprite.h);
      }

      if (boatSprite) {
        const t = ts / 1000;
        const bob = Math.sin(t * 1.4) * 4;
        const tilt = (Math.sin(t * 1.4) * 2.5 * Math.PI) / 180;
        const boatX = cursx + vw * 0.5;
        lctx.save();
        lctx.translate(boatX, shoreYAt(boatX) + bob);
        lctx.rotate(tilt);
        lctx.drawImage(
          boatSprite.canvas,
          -boatSprite.w / 2,
          boatSprite.y,
          boatSprite.w,
          boatSprite.h,
        );
        lctx.restore();
      }
      lctx.restore();
    };

    const draw = (ts: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = window.innerWidth;
      const cssH = window.innerHeight;
      const vw = viewW();
      const vh = viewHeight;

      const scale = Math.max(cssW / vw, cssH / vh);
      const drawW = vw * scale;
      const drawH = vh * scale;
      const ox = (cssW - drawW) / 2;
      const oy = cssH - drawH;

      const waitElapsed = (ts - introStartedAt) / 1000;
      let stainAlpha = 1;
      let sceneAlpha = 0;
      let blurPx = 0;

      if (introPhase === "wait") {
        stainAlpha = 1;
        sceneAlpha = 0;
      } else if (introPhase === "dry") {
        const dryT = easeOutCubic(
          Math.min(1, (ts - dryStartedAt) / DRY_MS),
        );
        stainAlpha = 1 - dryT;
        sceneAlpha = dryT;
        blurPx = (1 - dryT) * 7;
      } else {
        stainAlpha = 0;
        sceneAlpha = 1;
        blurPx = 0;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.filter = "none";
      if (!paperPattern) paperPattern = makePaperPattern(ctx);
      ctx.fillStyle = paperPattern ?? "#d2d2cf";
      ctx.fillRect(0, 0, cssW, cssH);

      // Dark overcast sky (multiply onto paper) — present during intro too
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      const sky = ctx.createLinearGradient(0, 0, 0, cssH);
      sky.addColorStop(0, "rgb(80,80,86)");
      sky.addColorStop(0.28, "rgb(140,140,145)");
      sky.addColorStop(0.55, "rgb(200,200,202)");
      sky.addColorStop(0.78, "rgb(235,235,233)");
      sky.addColorStop(1, "rgb(245,245,243)");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, cssW, cssH);
      // Soft overcast patches
      for (let i = 0; i < 3; i++) {
        const px = cssW * (0.2 + i * 0.3);
        const py = cssH * (0.08 + (i % 2) * 0.1);
        const pr = Math.min(cssW, cssH) * (0.35 + i * 0.08);
        const pg = ctx.createRadialGradient(px, py, 0, px, py, pr);
        pg.addColorStop(0, "rgba(90,90,96,0.22)");
        pg.addColorStop(1, "rgba(120,120,125,0)");
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
      // Edge vignette
      const vig = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.45,
        Math.min(cssW, cssH) * 0.35,
        cssW * 0.5,
        cssH * 0.5,
        Math.max(cssW, cssH) * 0.72,
      );
      vig.addColorStop(0, "rgba(255,255,255,0)");
      vig.addColorStop(1, "rgba(70,70,74,0.28)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.restore();

      drawStains(ctx, cssW, cssH, waitElapsed, stainAlpha);

      if (sceneAlpha > 0.01 && (sprites.length > 0 || boatSprite)) {
        drawSceneLayer(ts, cssW, cssH, dpr, vw, vh, ox, oy, scale);
        ctx.save();
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha = sceneAlpha;
        ctx.filter = blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : "none";
        ctx.drawImage(layer, 0, 0, cssW, cssH);
        ctx.restore();
        ctx.filter = "none";
        ctx.globalAlpha = 1;
      }
    };

    const tick = (ts: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (introPhase === "wait") {
        tryBeginDry(ts);
      } else if (introPhase === "dry" && ts - dryStartedAt >= DRY_MS) {
        introPhase = "done";
      }

      if (introPhase === "done") {
        const margin = rasterizedXmax - (cursx + viewW());
        const targetSpeed =
          margin < cwid * 0.35
            ? 0
            : margin < cwid
              ? PAN_SPEED * Math.max(0.12, margin / cwid)
              : PAN_SPEED;
        panSpeed += (targetSpeed - panSpeed) * Math.min(1, dt * 2.2);
        cursx += panSpeed * dt;

        const keep = cursx - cwid * 2;
        for (let i = sprites.length - 1; i >= 0; i--) {
          if (sprites[i].x + sprites[i].w < keep) {
            mountedIds.delete(sprites[i].id);
            sprites.splice(i, 1);
          }
        }
        while (shore.length > 1 && shore[1].x < keep) shore.shift();
        if (xmax > 0 && cursx - lastDropAt > cwid) {
          lastDropAt = cursx;
          worker.postMessage({ type: "drop", xmin: cursx });
        }
      }

      requestChunkIfNeeded();
      draw(ts);
      raf = requestAnimationFrame(tick);
    };

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (disposed) return;

      if (msg.type === "ready") {
        cwid = msg.cwid;
        viewHeight = msg.viewHeight;
        riverY = msg.riverY;
        xmax = 0;
        rasterizeBoat(msg.boat).then((sprite) => {
          if (disposed) return;
          if (sprite) {
            boatSprite = sprite;
            boatReady = true;
            tryBeginDry();
          }
        });
        requestChunkIfNeeded();
        return;
      }

      if (msg.type === "idle") {
        waiting = false;
        xmax = msg.xmax;
        return;
      }

      if (msg.type === "bundle") {
        waiting = false;
        xmax = msg.xmax;
        const bundleXmax = msg.xmax as number;
        const fresh = (msg.features as FeatureMark[]).filter((f) => {
          const id = f.id ?? `${f.tag}:${f.x}:${f.y}`;
          if (mountedIds.has(id)) return false;
          mountedIds.add(id);
          if (f.shore) {
            for (const [sx, sy] of f.shore) shore.push({ x: sx, y: sy });
            shore.sort((a, b) => a.x - b.x);
          }
          return true;
        });
        if (fresh.length) {
          rasterizeFeatures(fresh, abort.signal).then((next) => {
            if (disposed) return;
            sprites.push(...next);
            sprites.sort((a, b) => a.depth - b.depth);
            rasterizedXmax = Math.max(rasterizedXmax, bundleXmax);
            if (sprites.length > 0) {
              sceneReady = true;
              tryBeginDry();
            }
            // Keep filling the first view while stains play.
            requestChunkIfNeeded();
          });
        }
        return;
      }
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    worker.postMessage({ type: "init", seed: SEED });
    lastTs = performance.now();
    introStartedAt = lastTs;
    raf = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      abort.abort();
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resizeCanvas);
      worker.terminate();
    };
  }, []);

  return (
    <div className="scroll-scene">
      <canvas ref={canvasRef} className="scroll-canvas" />
    </div>
  );
}
