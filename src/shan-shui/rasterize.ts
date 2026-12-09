export interface FeatureSprite {
  id: string;
  tag: string;
  depth: number;
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FeatureMark = {
  id?: string;
  tag: string;
  x: number;
  y: number;
  canv: string;
  shore?: [number, number][];
};

const SVG_NS = "http://www.w3.org/2000/svg";
const PAD = 16;

function idle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => resolve(), { timeout: 48 });
    } else {
      requestAnimationFrame(() => resolve());
    }
  });
}

function measureMarkup(markup: string): DOMRect | null {
  const host = document.createElementNS(SVG_NS, "svg");
  host.setAttribute("xmlns", SVG_NS);
  host.style.cssText =
    "position:absolute;left:-10000px;top:0;width:1px;height:1px;overflow:visible;opacity:0;pointer-events:none;";
  host.innerHTML = markup;
  document.body.appendChild(host);
  let bbox: DOMRect;
  try {
    bbox = host.getBBox();
  } catch {
    document.body.removeChild(host);
    return null;
  }
  document.body.removeChild(host);
  if (!isFinite(bbox.width) || !isFinite(bbox.height) || bbox.width <= 0 || bbox.height <= 0) {
    return null;
  }
  return bbox;
}

function loadSvgImage(svg: string): Promise<HTMLImageElement | null> {
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function wrapSvg(markup: string, x: number, y: number, w: number, h: number): string {
  return (
    `<svg xmlns="${SVG_NS}" viewBox="${x} ${y} ${w} ${h}" ` +
    `width="${Math.round(w)}" height="${Math.round(h)}" ` +
    `overflow="visible" style="background:transparent">${markup}</svg>`
  );
}

export async function rasterizeFeature(
  feature: FeatureMark,
  signal?: AbortSignal,
): Promise<FeatureSprite | null> {
  if (signal?.aborted) return null;
  const bbox = measureMarkup(feature.canv);
  if (!bbox) return null;

  const x = bbox.x - PAD;
  const y = bbox.y - PAD;
  const w = bbox.width + PAD * 2;
  const h = bbox.height + PAD * 2;

  const img = await loadSvgImage(wrapSvg(feature.canv, x, y, w, h));
  if (!img || signal?.aborted) return null;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return {
    id: feature.id ?? `${feature.tag}:${feature.x}:${feature.y}`,
    tag: feature.tag,
    depth: feature.y,
    canvas,
    x,
    y,
    w,
    h,
  };
}

export async function rasterizeFeatures(
  features: FeatureMark[],
  signal?: AbortSignal,
): Promise<FeatureSprite[]> {
  const out: FeatureSprite[] = [];
  const sorted = features.slice().sort((a, b) => a.y - b.y);
  for (const feature of sorted) {
    if (signal?.aborted) break;
    const sprite = await rasterizeFeature(feature, signal);
    if (sprite) out.push(sprite);
    await idle();
  }
  return out;
}

export async function rasterizeBoat(
  markup: string,
): Promise<{ canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number } | null> {
  const bbox = measureMarkup(markup);
  if (!bbox) return null;
  const x = bbox.x - PAD;
  const y = bbox.y - PAD;
  const w = bbox.width + PAD * 2;
  const h = bbox.height + PAD * 2;
  const img = await loadSvgImage(wrapSvg(markup, x, y, w, h));
  if (!img) return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, x, y, w, h };
}

export function makePaperPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement("canvas");
  const reso = 256;
  tile.width = reso;
  tile.height = reso;
  const t = tile.getContext("2d");
  if (!t) return null;
  for (let i = 0; i < reso; i++) {
    for (let j = 0; j < reso; j++) {
      const c = 228 + Math.random() * 8 - Math.random() * 14;
      t.fillStyle = `rgb(${c.toFixed(0)}, ${(c * 0.97).toFixed(0)}, ${(c * 0.92).toFixed(0)})`;
      t.fillRect(i, j, 1, 1);
    }
  }
  return ctx.createPattern(tile, "repeat");
}
