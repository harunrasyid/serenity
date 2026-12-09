import { useEffect, useRef } from "react";
import {
  makePaperPattern,
  rasterizeBoat,
  rasterizeFeatures,
  type FeatureMark,
  type FeatureSprite,
} from "../shan-shui/rasterize";

const PAN_SPEED = 28;
const LOOKAHEAD = 512;
const SEED = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const WINDY = 800;
const ZOOM = 1.142;
const VIEW_HEIGHT = 800 / 1.142;
const RIVER_Y = VIEW_HEIGHT - 90;

type BoatSprite = {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
};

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

      const lctx = layer.getContext("2d");
      if (!lctx) return;

      // Original SVG: source-over so white mountain fills cover what is behind,
      // then one multiply onto paper. Multiplying each sprite separately
      // made every outline show through.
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

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      if (!paperPattern) paperPattern = makePaperPattern(ctx);
      ctx.fillStyle = paperPattern ?? "#e4e0d6";
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(layer, 0, 0, cssW, cssH);
    };

    const tick = (ts: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      cursx += PAN_SPEED * dt;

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
          if (!disposed && sprite) boatSprite = sprite;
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
          });
        }
        return;
      }
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    worker.postMessage({ type: "init", seed: SEED });
    lastTs = performance.now();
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
