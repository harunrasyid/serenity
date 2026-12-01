import {
  MEM,
  VIEW_HEIGHT,
  RIVER_Y,
  dropChunksBehind,
  ensureRange,
  initEngine,
  makeBoatSvg,
} from "./engine.js";

self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === "init") {
    const config = initEngine(msg.seed);
    const boat = makeBoatSvg();
    self.postMessage({
      type: "ready",
      config,
      boat,
      riverY: RIVER_Y,
      viewHeight: VIEW_HEIGHT,
      cwid: MEM.cwid,
    });
    return;
  }

  if (msg.type === "ensure") {
    const newly = ensureRange(msg.xmin, msg.xmax, { maxChunks: 1 });
    if (!newly.length) {
      self.postMessage({ type: "idle", xmax: MEM.xmax, xmin: MEM.xmin });
      return;
    }
    self.postMessage({
      type: "bundle",
      features: newly.map((c) => ({
        id: c.id,
        tag: c.tag,
        x: c.x,
        y: c.y,
        canv: c.canv,
        shore: c.shore,
      })),
      xmax: MEM.xmax,
      xmin: MEM.xmin,
    });
    return;
  }

  if (msg.type === "drop") {
    dropChunksBehind(msg.xmin);
    self.postMessage({ type: "dropped", xmax: MEM.xmax, xmin: MEM.xmin });
  }
};
