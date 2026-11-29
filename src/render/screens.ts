// The screens around the plate (DESIGN.md, section 6): black while the
// children program, and a ring while the plate is read: around a little
// plate with the corner codes still missing in red, or the spanner.

import { escapeXml } from "./board.ts";

/** The spanner (wrench), in a 100 x 100 box. */
export function spannerPath(): string {
  return (
    "M68 8 a22 22 0 0 0 -21 29 L10 74 a8 8 0 0 0 0 11 l5 5 a8 8 0 0 0 11 0 L63 53 " +
    "a22 22 0 0 0 29 -21 l-13 13 -12 -3 -3 -12 13 -13 a22 22 0 0 0 -9 -9 Z"
  );
}

export interface ScanningOptions {
  readonly width: number;
  readonly height: number;
  /** From 0 to 1. */
  readonly progress: number;
  readonly label: string;
  /** A hint, e.g. "Come closer" or "Show the right side too". */
  readonly hint?: string;
  /** The URL of the spanner sprite (else the vector spanner is drawn). */
  readonly spanner?: string;
  /** A little plate drawn in the ring instead of the spanner: which corner codes were read. */
  readonly plate?: PlateSketch;
}

export interface PlateSketch {
  /** In millimetres. */
  readonly width: number;
  readonly height: number;
  /** The anchors (corner codes): their top left corner and size in millimetres. */
  readonly anchors: readonly { readonly x: number; readonly y: number; readonly size: number; readonly missing: boolean }[];
}

/** The plate, fitted into a box of the given size around (cx, cy): read codes white, missing ones red and pulsing. */
function plateSketch(sketch: PlateSketch, cx: number, cy: number, boxWidth: number, boxHeight: number): string {
  const scale = Math.min(boxWidth / sketch.width, boxHeight / sketch.height);
  const left = cx - (sketch.width * scale) / 2;
  const top = cy - (sketch.height * scale) / 2;
  const pulse =
    `<animate attributeName="opacity" values="1;0.35;1" dur="1s" repeatCount="indefinite"/>`;
  return (
    `<rect x="${left.toFixed(1)}" y="${top.toFixed(1)}" width="${(sketch.width * scale).toFixed(1)}" ` +
    `height="${(sketch.height * scale).toFixed(1)}" rx="4" fill="#f4f4f4" fill-opacity="0.12" stroke="#bbb" stroke-width="2"/>` +
    sketch.anchors
      .map((anchor) => {
        const attributes =
          `x="${(left + anchor.x * scale).toFixed(1)}" y="${(top + anchor.y * scale).toFixed(1)}" ` +
          `width="${(anchor.size * scale).toFixed(1)}" height="${(anchor.size * scale).toFixed(1)}" rx="1.5"`;
        return anchor.missing
          ? `<rect ${attributes} fill="#ff4040">${pulse}</rect>`
          : `<rect ${attributes} fill="#fff"/>`;
      })
      .join("")
  );
}

/** The scanning screen as SVG: black, a ring around the spanner (or the plate), the word. */
export function scanningScreen(options: ScanningOptions): string {
  const { width, height, progress } = options;
  const cx = width / 2;
  const cy = height / 2 - 30;
  const r = Math.min(width, height) * 0.2;
  const circumference = 2 * Math.PI * r;
  const spannerSize = r * 1.1;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="#000"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#222" stroke-width="10"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#ffb703" stroke-width="10" stroke-linecap="round" ` +
    `stroke-dasharray="${(circumference * progress).toFixed(1)} ${circumference.toFixed(1)}" ` +
    `transform="rotate(-90 ${cx} ${cy})"/>` +
    (options.plate !== undefined
      ? plateSketch(options.plate, cx, cy, r * 1.45, r * 1.2)
      : options.spanner !== undefined
      ? `<image href="${options.spanner}" x="${cx - spannerSize / 2}" y="${cy - spannerSize / 2}" width="${spannerSize}" height="${spannerSize}"/>`
      : `<g transform="translate(${cx - spannerSize / 2} ${cy - spannerSize / 2}) scale(${spannerSize / 100})">` +
        `<path d="${spannerPath()}" fill="#e6e6e6"/></g>`) +
    `<text x="${cx}" y="${cy + r + 70}" font-family="Noto Sans, sans-serif" font-size="44" font-weight="700" ` +
    `fill="#fff" text-anchor="middle">${escapeXml(options.label)}</text>` +
    (options.hint
      ? `<text x="${cx}" y="${cy + r + 115}" font-family="Noto Sans, sans-serif" font-size="26" fill="#aaa" text-anchor="middle">${escapeXml(options.hint)}</text>`
      : "") +
    `</svg>`
  );
}

/**
 * The level with the scanning ring over it, as one picture: while the plate
 * is read, the children still see the level (dimmed), with the spanner, the
 * ring and the word in the middle, the ring scaled to fit the board.
 */
export function scanningOverlay(board: string, options: Omit<ScanningOptions, "width" | "height">): string {
  const [boardWidth, boardHeight] = (/viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(board) ?? ["", "640", "400"]).slice(1).map(Number);
  const ring = scanningScreen({ ...options, width: 560, height: 400 }).replace(
    '<rect width="560" height="400" fill="#000"/>',
    '<rect width="560" height="400" rx="28" fill="#000" fill-opacity="0.78"/>',
  );
  const scale = Math.min(0.7, (0.92 * boardHeight) / 400, (0.92 * boardWidth) / 560);
  const x = (boardWidth - 560 * scale) / 2;
  const y = (boardHeight - 400 * scale) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${boardWidth} ${boardHeight}" width="${boardWidth}" height="${boardHeight}">` +
    board.replace("<svg ", '<svg x="0" y="0" ') +
    `<rect width="${boardWidth}" height="${boardHeight}" fill="#000" fill-opacity="0.35"/>` +
    ring.replace("<svg ", `<svg x="${x.toFixed(1)}" y="${y.toFixed(1)}" `).replace(/ width="560" height="400"/, ` width="${(560 * scale).toFixed(1)}" height="${(400 * scale).toFixed(1)}"`) +
    `</svg>`
  );
}

/** A black screen (between scenes). */
export function blackScreen(width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#000"/></svg>`;
}
