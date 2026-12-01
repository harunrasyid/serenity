export const RIVER_Y: number;
export const VIEW_HEIGHT: number;

export const MEM: {
  canv: string;
  chunks: Chunk[];
  xmin: number;
  xmax: number;
  cwid: number;
  cursx: number;
  windx: number;
  windy: number;
  planmtx: number[];
};

export interface EngineConfig {
  windx: number;
  windy: number;
  cwid: number;
  riverY: number;
  viewHeight: number;
  zoom: number;
}

export interface Chunk {
  id?: string;
  tag: string;
  x: number;
  y: number;
  canv: string;
  shore?: [number, number][];
}

export interface EnsureRangeOptions {
  maxChunks?: number;
}

export function riverYAt(x: number): number;
export function initEngine(seed?: string | number): EngineConfig;
export function ensureRange(
  xmin: number,
  xmax: number,
  options?: EnsureRangeOptions,
): Chunk[];
export function visibleChunks(xmin: number, xmax: number): Chunk[];
export function dropChunksBehind(xmin: number): Chunk[];
export function makeBoatSvg(): string;
export function createPaperTexture(): string | null;
