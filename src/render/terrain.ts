// The landscape of a level (DESIGN.md, section 11): the cells stay the format
// of the game, but the ground is drawn as one landscape: the sea with a soft
// coast, the beach, and the rocks of the map as patches of land with bushes,
// palms and boulders, where mice peek out and butterflies flutter.
//
// The ground is drawn twice: by a WebGL shader in the game (src/ui/terrain-gl.ts:
// waves, foam that laps up the beach, grass in the wind), and as SVG (smooth
// shapes from blurred masks) wherever there is no WebGL, e.g. the pictures of
// the README. Both read the same map (groundOf) and the same fields
// (terrainFields), so they agree on where the coast is.

import type { World } from "../world/world.ts";
import type { Skin } from "./skin.ts";

export const CELL = 64;

/**
 * What a cell looks like (not what it is in the game):
 *
 * * water: the sea, where the turtle may swim;
 * * reef: a rock of the map in the water (the sea reaches the edge of the board through it);
 * * land: a rock of the map, drawn as land with a bush, a palm or boulders;
 * * sand: everything else, where the turtle walks.
 */
export type Ground = "water" | "reef" | "land" | "sand";

const GROUND_CODES: Record<Ground, string> = { water: "~", reef: "%", land: "#", sand: "." };
const CODE_GROUNDS: Record<string, Ground> = { "~": "water", "%": "reef", "#": "land", ".": "sand" };

export function groundOf(world: World): Ground[][] {
  const { width, height, cells } = world;
  const sea = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && cells[y][x].floor === "SEA";
  const border = (x: number, y: number) => x === 0 || y === 0 || x === width - 1 || y === height - 1;
  const ground: Ground[][] = cells.map((row, y) =>
    row.map((cell, x): Ground => {
      if (cell.floor === "SEA") return "water";
      if (cell.thing?.kind !== "ROCK") return "sand";
      // A rock beside the sea is a reef when it is on the edge of the board
      // (the sea goes on beyond it) or in a bay (more water around it).
      const n4 = [sea(x - 1, y), sea(x + 1, y), sea(x, y - 1), sea(x, y + 1)].filter(Boolean).length;
      let n8 = n4;
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (sea(x + dx, y + dy)) n8++;
      return n4 >= 1 && (border(x, y) || n8 >= 2) ? "reef" : "land";
    }),
  );
  // Close the gaps of the coast along the edge: a corner between two reefs is a reef too.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (ground[y][x] !== "land" || !border(x, y)) continue;
      const reefs = [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(
        ([dx, dy]) => ground[y + dy]?.[x + dx] === "reef" && border(x + dx, y + dy),
      ).length;
      if (reefs >= 2) ground[y][x] = "reef";
    }
  }
  return ground;
}

/** The ground as text (one character per cell, rows separated by "/"), for the WebGL layer. */
export function encodeGround(ground: readonly (readonly Ground[])[]): string {
  return ground.map((row) => row.map((g) => GROUND_CODES[g]).join("")).join("/");
}

export function decodeGround(text: string): Ground[][] {
  return text.split("/").map((row) => [...row].map((c) => CODE_GROUNDS[c] ?? "sand"));
}

/** A stable random number in [0, 1) for a cell (and a salt, for more numbers per cell). */
export function rand(x: number, y: number, salt = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Pixels per cell of the fields. */
export const FIELD_PX = 16;

/**
 * The fields the shader draws the ground from, one RGBA pixel per sixteenth
 * of a cell: R the water (blurred, so that the coast at 0.5 is smooth and
 * rounded), G the land (blurred less, so that the paths stay square enough
 * to count the steps), B the depth (the water blurred widely: 0.5 at the
 * coast, 1 far out), A the reefs (blurred: the rocky shallows). Beyond the edge of the board, the cells of the edge go on.
 */
export function terrainFields(ground: readonly (readonly Ground[])[]): { width: number; height: number; data: Uint8Array } {
  const rows = ground.length;
  const columns = ground[0]?.length ?? 0;
  const width = columns * FIELD_PX;
  const height = rows * FIELD_PX;
  const water = new Float32Array(width * height);
  const land = new Float32Array(width * height);
  const reef = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = ground[Math.floor(y / FIELD_PX)];
    for (let x = 0; x < width; x++) {
      const g = row[Math.floor(x / FIELD_PX)];
      water[y * width + x] = g === "water" || g === "reef" ? 1 : 0;
      land[y * width + x] = g === "land" ? 1 : 0;
      reef[y * width + x] = g === "reef" ? 1 : 0;
    }
  }
  const depth = blur(water, width, height, 16);
  const coast = blur(water, width, height, 4);
  const turf = blur(land, width, height, 3);
  const shelf = blur(reef, width, height, 5);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = Math.round(coast[i] * 255);
    data[i * 4 + 1] = Math.round(turf[i] * 255);
    data[i * 4 + 2] = Math.round(depth[i] * 255);
    data[i * 4 + 3] = Math.round(shelf[i] * 255);
  }
  return { width, height, data };
}

/** Three passes of a box blur (nearly a Gaussian), the edges clamped. */
function blur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  const a = Float32Array.from(source);
  const b = new Float32Array(source.length);
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, width, height, radius, 1, width);
    boxPass(b, a, height, width, radius, width, 1);
  }
  return a;

  function boxPass(from: Float32Array, to: Float32Array, length: number, lines: number, r: number, step: number, lineStep: number): void {
    const size = 2 * r + 1;
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep;
      const at = (i: number) => from[base + Math.min(length - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < length; i++) {
        to[base + i * step] = sum / size;
        sum += at(i + r + 1) - at(i - r);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The ground as SVG (where there is no WebGL).

/** The filters and gradients of the landscape; include once (boardDefs does). */
export function terrainDefs(): string {
  // The "goo": blurred shapes, cut sharp again at half their opacity, so that
  // squares of cells become one smooth, rounded shape; then grown or shrunk
  // (a margin of wet sand, the deep water further out) and wobbled a little.
  const goo = (id: string, blur: number, wobble: number, seed: number, morph = 0) =>
    `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="b"/>` +
    `<feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 30 -14" result="g"/>` +
    (morph !== 0 ? `<feMorphology in="g" operator="${morph > 0 ? "dilate" : "erode"}" radius="${Math.abs(morph)}" result="g"/>` : "") +
    `<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="${seed}" result="n"/>` +
    `<feDisplacementMap in="g" in2="n" scale="${wobble}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
  return (
    goo("gooWater", 13, 14, 3) +
    goo("gooWet", 13, 14, 3, 12) +
    goo("gooFoam", 13, 14, 3, 4) +
    goo("gooDeep", 13, 18, 5, -22) +
    goo("gooLand", 9, 10, 8) +
    `<filter id="grassGrain" x="0" y="0" width="100%" height="100%">` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.06 0.09" numOctaves="3" seed="12" result="n"/>` +
    `<feColorMatrix in="n" type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.36  0 0 0 0 0.10  0 0 0 0.55 -0.12" result="specks"/>` +
    `<feComposite in="specks" in2="SourceGraphic" operator="atop"/></filter>` +
    `<filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>` +
    `<filter id="softer" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>` +
    `<radialGradient id="leafDark" cx="0.4" cy="0.35" r="0.7"><stop offset="0" stop-color="#4f8f34"/><stop offset="1" stop-color="#21521f"/></radialGradient>` +
    `<radialGradient id="leafMid" cx="0.35" cy="0.3" r="0.75"><stop offset="0" stop-color="#8cc952"/><stop offset="1" stop-color="#3f7f2c"/></radialGradient>` +
    `<radialGradient id="leafLight" cx="0.35" cy="0.3" r="0.7"><stop offset="0" stop-color="#c4e57a"/><stop offset="1" stop-color="#6fae3e"/></radialGradient>` +
    `<linearGradient id="frond" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd25a"/><stop offset="1" stop-color="#3d7a2a"/></linearGradient>` +
    forestDefs() +
    `<radialGradient id="seaFill" cx="0.5" cy="0.5" r="0.7"><stop offset="0" stop-color="#1c8fc0"/><stop offset="1" stop-color="#3cc4cf"/></radialGradient>`
  );
}

/** The cells of one kind of ground as squares, those on the edge reaching beyond it. */
function squares(ground: readonly (readonly Ground[])[], kinds: readonly Ground[], grow: number): string {
  const rows = ground.length;
  const columns = ground[0].length;
  const parts: string[] = [];
  ground.forEach((row, y) =>
    row.forEach((g, x) => {
      if (!kinds.includes(g)) return;
      const left = x * CELL - grow - (x === 0 ? CELL : 0);
      const top = y * CELL - grow - (y === 0 ? CELL : 0);
      const right = (x + 1) * CELL + grow + (x === columns - 1 ? CELL : 0);
      const bottom = (y + 1) * CELL + grow + (y === rows - 1 ? CELL : 0);
      parts.push(`<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/>`);
    }),
  );
  return parts.join("");
}

/**
 * The ground as SVG: the sand, the wet sand and the foam along the coast,
 * the sea, and the land. The WebGL layer draws over the same place
 * (data-terrain) and hides this group (data-terrain-fallback).
 */
export function drawTerrain(world: World): string {
  const ground = groundOf(world);
  const width = world.width * CELL;
  const height = world.height * CELL;
  const hasWater = ground.some((row) => row.some((g) => g === "water" || g === "reef"));
  const hasLand = ground.some((row) => row.some((g) => g === "land"));
  const wet: Ground[] = ["water", "reef"];
  // The id of the clip is unique per size: several boards may share a page.
  const clip = `boardClip-${world.width}x${world.height}`;
  const fallback =
    `<g data-terrain-fallback="" clip-path="url(#${clip})">` +
    `<g filter="url(#grain)"><rect x="0" y="0" width="${width}" height="${height}" fill="url(#sand)"/></g>` +
    (hasLand
      ? `<g filter="url(#gooLand)" fill="#000" opacity="0.18" transform="translate(5 7)">${squares(ground, ["land"], 0)}</g>` +
        `<g filter="url(#grassGrain)"><g filter="url(#gooLand)" fill="#5a9a3b">${squares(ground, ["land"], 0)}</g></g>`
      : "") +
    (hasWater
      ? `<g filter="url(#gooWet)" fill="#cdb07a" opacity="0.8">${squares(ground, wet, 0)}</g>` +
        `<g filter="url(#gooFoam)" fill="#ffffff" opacity="0.9">${squares(ground, wet, 0)}</g>` +
        `<g filter="url(#gooWater)" fill="#2fb3cc">${squares(ground, wet, 0)}</g>` +
        `<g filter="url(#gooDeep)" fill="#1683b8" opacity="0.6">${squares(ground, wet, 0)}</g>`
      : "") +
    `</g>`;
  return (
    `<clipPath id="${clip}"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath>` +
    fallback +
    `<rect data-terrain="" data-map="${encodeGround(ground)}" x="0" y="0" width="${width}" height="${height}" fill="none" pointer-events="none"/>`
  );
}

/**
 * The lines between the cells where the turtle goes (sand, sea, coloured
 * floor), so that the children can count the steps; none over the land.
 */
export function drawPathGrid(world: World): string {
  const ground = groundOf(world);
  const open = (x: number, y: number) => {
    const g = ground[y]?.[x];
    return g === "sand" || g === "water";
  };
  const sand: string[] = [];
  const sea: string[] = [];
  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      if (!open(x, y)) continue;
      // The line to the right and the one below, if the cell there is open too.
      if (open(x + 1, y)) {
        const into = ground[y][x] === "water" && ground[y][x + 1] === "water" ? sea : sand;
        into.push(`M${(x + 1) * CELL} ${y * CELL + 9}V${(y + 1) * CELL - 9}`);
      }
      if (open(x, y + 1)) {
        const into = ground[y][x] === "water" && ground[y + 1][x] === "water" ? sea : sand;
        into.push(`M${x * CELL + 9} ${(y + 1) * CELL}H${(x + 1) * CELL - 9}`);
      }
    }
  }
  return (
    `<g pointer-events="none" fill="none" stroke-linecap="round" stroke-dasharray="2 7">` +
    (sand.length > 0 ? `<path d="${sand.join("")}" stroke="#8a6a3a" stroke-opacity="0.45" stroke-width="2.5"/>` : "") +
    (sea.length > 0 ? `<path d="${sea.join("")}" stroke="#ffffff" stroke-opacity="0.45" stroke-width="2.5"/>` : "") +
    `</g>`
  );
}

// ---------------------------------------------------------------------------
// The scenery: what grows on the land, the rocks of the reefs, and the
// creatures. All of it is drawn below the things of the game and the turtle.

const f1 = (n: number) => n.toFixed(1);

/** How much the plants sway: more distracts the players from their turtle. */
const SWAY = 0.25;

const f2 = (n: number) => n.toFixed(2);

/** A gentle sway: the group moves back and forth (the wind), from its rest position. */
function sway(amplitude: number, seconds: number, phase: number, angle = 0): string {
  const dx = SWAY * amplitude * Math.cos(angle);
  const dy = SWAY * amplitude * Math.sin(angle) * 0.5;
  return (
    `<animateTransform attributeName="transform" type="translate" values="0 0;${f2(dx)} ${f2(dy)};0 0;${f2(-dx * 0.4)} ${f2(-dy * 0.4)};0 0" ` +
    `keyTimes="0;0.3;0.55;0.8;1" dur="${seconds.toFixed(2)}s" begin="${(-phase * seconds).toFixed(2)}s" repeatCount="indefinite" ` +
    `calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1"/>`
  );
}

/** A wobbly blob (a round shape with a ragged edge), as a path around (cx, cy). */
function blob(cx: number, cy: number, r: number, seed: number, bumps = 7, ragged = 0.18): string {
  const n = bumps * 2;
  const points: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(seed, i, 1) * 0.2;
    const rr = r * (1 - ragged + (i % 2 === 0 ? ragged : 0) + (rand(seed, i, 2) - 0.5) * ragged);
    points.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  // Smooth through the points (Catmull-Rom as cubic Béziers).
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f1(c1[0])} ${f1(c1[1])} ${f1(c2[0])} ${f1(c2[1])} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d + "Z";
}

/** A bush seen from above: dark leaves below, lighter ones on top (they sway more), a few flowers. */
export function drawBush(seed: number, scale = 1): string {
  const r = 22 * scale;
  const parts: string[] = [];
  parts.push(`<path d="${blob(5, 7, r * 1.02, seed + 1, 7, 0.2)}" fill="#1d3a12" opacity="0.32" filter="url(#soft)"/>`);
  parts.push(`<path d="${blob(0, 0, r, seed + 2, 8, 0.2)}" fill="url(#leafDark)"/>`);
  const clumps = 4 + Math.floor(rand(seed, 0, 3) * 3);
  const mid: string[] = [];
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + rand(seed, i, 4);
    const d = r * 0.42;
    mid.push(`<path d="${blob(d * Math.cos(a) - 2, d * Math.sin(a) - 2, r * 0.5, seed * 7 + i, 6, 0.22)}" fill="url(#leafMid)"/>`);
  }
  const top = `<path d="${blob(-4, -5, r * 0.45, seed * 13, 6, 0.25)}" fill="url(#leafLight)"/>`;
  // Leaf veins: a few light strokes.
  const veins = Array.from({ length: 6 }, (_, i) => {
    const a = rand(seed, i, 5) * Math.PI * 2;
    const d = r * (0.3 + rand(seed, i, 6) * 0.5);
    const x = d * Math.cos(a);
    const y = d * Math.sin(a);
    return `<path d="M${f1(x)} ${f1(y)}l${f1(Math.cos(a + 0.6) * 5)} ${f1(Math.sin(a + 0.6) * 5)}" stroke="#d8f29a" stroke-width="1.4" stroke-linecap="round" opacity="0.55"/>`;
  }).join("");
  const flowerColours = ["#ffffff", "#ffb3c7", "#ffd166", "#f78fb3"];
  const flowers =
    rand(seed, 0, 7) < 0.45
      ? Array.from({ length: 3 + Math.floor(rand(seed, 0, 8) * 3) }, (_, i) => {
          const a = rand(seed, i, 9) * Math.PI * 2;
          const d = r * (0.25 + rand(seed, i, 10) * 0.55);
          return flower(d * Math.cos(a), d * Math.sin(a), 3.2, flowerColours[Math.floor(rand(seed, 0, 11) * flowerColours.length)]);
        }).join("")
      : "";
  const seconds = 3.2 + rand(seed, 0, 12) * 2;
  const phase = rand(seed, 0, 13);
  parts.push(`<g>${sway(0.8 * scale, seconds, phase)}${mid.join("")}</g>`);
  parts.push(`<g>${sway(1.8 * scale, seconds, phase)}${top}${veins}${flowers}</g>`);
  return parts.join("");
}

export function flower(x: number, y: number, r: number, colour: string): string {
  const petals = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2;
    return `<circle cx="${f1(x + r * 0.7 * Math.cos(a))}" cy="${f1(y + r * 0.7 * Math.sin(a))}" r="${f1(r * 0.55)}" fill="${colour}"/>`;
  }).join("");
  return `<g>${petals}<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r * 0.38)}" fill="#f4a300"/></g>`;
}

/** A palm seen from above: fronds around a crown of coconuts, swaying; its shadow sways too. */
export function drawPalm(seed: number, scale = 1): string {
  const { shadow, palm } = palmParts(seed, scale);
  return shadow + palm;
}

/** The palm's shadow and the palm itself (its trunk and swaying crown), apart. */
function palmParts(seed: number, scale: number): { shadow: string; palm: string } {
  const fronds = 7 + Math.floor(rand(seed, 0, 1) * 3);
  const length = 31 * scale;
  const frond = (a: number, len: number, fill: string, k: number) => {
    // A pinnate leaf: a curved midrib with leaflets on both sides, longest
    // in the middle, all pointing a little forward.
    const bend = (rand(seed, k, 2) - 0.5) * 0.6;
    const rib = (t: number): [number, number] => [t * len, bend * len * t * t];
    const leaflets: string[] = [];
    const n = 11;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1);
      const [x, y] = rib(t);
      const [x2, y2] = rib(t + 0.02);
      const dir = Math.atan2(y2 - y, x2 - x);
      const l = (4 + 9 * Math.sin(Math.PI * Math.min(1, t * 1.1))) * scale;
      for (const s of [1, -1]) {
        const ang = dir + s * 0.95;
        const tipX = x + l * Math.cos(ang);
        const tipY = y + l * Math.sin(ang);
        const bx = x + 2.6 * scale * Math.cos(dir);
        const by = y + 2.6 * scale * Math.sin(dir);
        leaflets.push(`M${f1(x)} ${f1(y)}Q${f1((x + tipX) / 2 + s * 1.2)} ${f1((y + tipY) / 2 - 1)} ${f1(tipX)} ${f1(tipY)}Q${f1((bx + tipX) / 2)} ${f1((by + tipY) / 2 + 1.5)} ${f1(bx)} ${f1(by)}Z`);
      }
    }
    const ribPath = Array.from({ length: 9 }, (_, i) => rib(i / 8)).map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
    return (
      `<g transform="rotate(${f1((a * 180) / Math.PI)})">` +
      `<path d="${leaflets.join("")}" fill="${fill}"/>` +
      `<path d="M${ribPath}" fill="none" stroke="#3d6b24" stroke-width="${f1(2 * scale)}" stroke-linecap="round"/>` +
      `<path d="M${ribPath}" fill="none" stroke="#d7ee9a" stroke-width="${f1(0.8 * scale)}" opacity="0.8"/></g>`
    );
  };
  const all: string[] = [];
  for (let k = 0; k < fronds; k++) {
    const a = (k / fronds) * Math.PI * 2 + rand(seed, k, 3) * 0.3;
    const len = length * (0.8 + rand(seed, k, 4) * 0.3);
    all.push(frond(a, len, k % 2 === 0 ? "#8cc84b" : "#5f9e37", k));
  }
  const crown =
    `<circle r="${f1(7 * scale)}" fill="#7a5a2e"/>` +
    [[-3, -2], [3, -1], [0, 3]].map(([x, y]) => `<circle cx="${x * scale}" cy="${y * scale}" r="${f1(3.4 * scale)}" fill="#6b4a22" stroke="#3e2a12" stroke-width="0.8"/>` +
      `<circle cx="${f1((x - 1) * scale)}" cy="${f1((y - 1) * scale)}" r="${f1(1.1 * scale)}" fill="#b08550"/>`).join("");
  const seconds = 4 + rand(seed, 0, 5) * 2;
  const phase = rand(seed, 0, 6);
  const turn = rand(seed, 0, 7) * 360;
  const shadow = `<g transform="translate(9 12)" opacity="0.28" filter="url(#soft)"><g>${sway(3 * scale, seconds, phase)}<g transform="rotate(${f1(turn)})">${all.join("").replace(/fill="#[0-9a-f]+"/g, 'fill="#14300c"').replace(/stroke="#[0-9a-f]+"/g, 'stroke="#14300c"')}</g></g></g>`;
  const palm =
    `<circle r="${f1(4 * scale)}" fill="#5c4322"/>` +
    `<g>${sway(3 * scale, seconds, phase)}<g transform="rotate(${f1(turn)})">${all.join("")}</g>${crown}</g>`;
  return { shadow, palm };
}

/** Boulders: faceted stones (polygons, lit from the top left), with moss. */
export function drawBoulders(seed: number, count = 2 + Math.floor(rand(seed, 0, 1) * 2), wet = false): string {
  const stones: string[] = [];
  const shadows: string[] = [];
  const spots = [
    [-6, -4, 17],
    [12, 9, 11],
    [-12, 14, 8],
    [13, -12, 7],
  ];
  for (let i = 0; i < count; i++) {
    const [x, y, r0] = spots[i];
    const r = r0 * (0.85 + rand(seed, i, 2) * 0.3);
    const n = 7;
    const rot = rand(seed, i, 3) * Math.PI;
    const pts = Array.from({ length: n }, (_, k) => {
      const a = rot + (k / n) * Math.PI * 2;
      const rr = r * (0.78 + rand(seed, i * 10 + k, 4) * 0.3);
      return [x + rr * Math.cos(a), y + rr * Math.sin(a) * 0.9] as const;
    });
    // The top facet, offset to the light.
    const top = pts.map(([px, py]) => [x - r * 0.18 + (px - x) * 0.55, y - r * 0.22 + (py - y) * 0.55] as const);
    const poly = (p: readonly (readonly [number, number])[]) => p.map(([a, b]) => `${f1(a)},${f1(b)}`).join(" ");
    shadows.push(`<polygon points="${poly(pts.map(([a, b]) => [a + 5, b + 7] as const))}" fill="#1b1206"/>`);
    const base = wet ? ["#4a5560", "#6b7883", "#94a2ad"] : ["#6e665c", "#9a9186", "#c9c1b5"];
    // Side facets: from each edge of the outline to the top facet.
    const facets = pts
      .map((p, k) => {
        const q = pts[(k + 1) % n];
        const tq = top[(k + 1) % n];
        const tp = top[k];
        const mx = (p[0] + q[0]) / 2 - x;
        const my = (p[1] + q[1]) / 2 - y;
        const lit = (-mx - my) / (Math.hypot(mx, my) + 1e-6); // facing the top left
        const shade = lit > 0.3 ? base[1] : lit > -0.4 ? base[0] : wet ? "#36404a" : "#544d45";
        return `<polygon points="${poly([p, q, tq, tp])}" fill="${shade}"/>`;
      })
      .join("");
    const moss =
      !wet && rand(seed, i, 5) < 0.6
        ? `<path d="${blob(top[0][0] * 0.5 + x * 0.5, top[0][1] * 0.5 + y * 0.5, r * 0.32, seed + i * 31, 5, 0.3)}" fill="#7da343" opacity="0.85"/>`
        : "";
    const sheen = wet ? `<polygon points="${poly(top)}" fill="#ffffff" opacity="0.18"/>` : "";
    stones.push(facets + `<polygon points="${poly(top)}" fill="${base[2]}"/>` + sheen + moss);
  }
  return `<g opacity="0.3" filter="url(#soft)">${shadows.join("")}</g>` + stones.join("");
}

/** A meadow: flowers and grass, inside the land, where nothing needs to stand in the way. */
export function drawMeadow(seed: number): string {
  const colours = ["#ffffff", "#ffd166", "#f78fb3", "#c77dff"];
  const flowers = Array.from({ length: 4 + Math.floor(rand(seed, 0, 1) * 4) }, (_, i) =>
    flower((rand(seed, i, 2) - 0.5) * 44, (rand(seed, i, 3) - 0.5) * 44, 3 + rand(seed, i, 4), colours[Math.floor(rand(seed, i, 5) * colours.length)]),
  ).join("");
  const tufts = Array.from({ length: 3 }, (_, i) => drawTuft((rand(seed, i, 6) - 0.5) * 40, (rand(seed, i, 7) - 0.5) * 40, seed + i * 3)).join("");
  return `<g>${sway(1, 3.5, rand(seed, 0, 8))}${tufts}${flowers}</g>`;
}

/** A fern (or a young agave): long leaves from one point, swaying. */
export function drawFern(seed: number, scale = 1): string {
  const leaves = 9;
  const parts: string[] = [];
  for (let k = 0; k < leaves; k++) {
    const a = (k / leaves) * Math.PI * 2 + rand(seed, k, 1) * 0.4;
    const l = (19 + rand(seed, k, 2) * 7) * scale;
    const w = 5 * scale;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // A narrow leaf, curling a little to one side.
    const tipX = c * l - s * l * 0.15;
    const tipY = s * l + c * l * 0.15;
    parts.push(
      `<path d="M0 0Q${f1(c * l * 0.5 - s * w)} ${f1(s * l * 0.5 + c * w)} ${f1(tipX)} ${f1(tipY)}Q${f1(c * l * 0.5 + s * w)} ${f1(s * l * 0.5 - c * w)} 0 0Z" ` +
        `fill="${k % 2 ? "#4e8f3a" : "#79b84a"}" stroke="#2c5a20" stroke-width="0.7"/>` +
        `<path d="M0 0L${f1(tipX * 0.9)} ${f1(tipY * 0.9)}" stroke="#bfe08a" stroke-width="0.8" opacity="0.7"/>`,
    );
  }
  const shadow = `<circle cx="5" cy="7" r="${f1(20 * scale)}" fill="#14300c" opacity="0.25" filter="url(#softer)"/>`;
  return shadow + `<g>${sway(1.6 * scale, 3 + rand(seed, 0, 3) * 1.5, rand(seed, 0, 4))}${parts.join("")}</g>`;
}

/** Tufts of grass at the foot of the land, swaying. */
export function drawTuft(x: number, y: number, seed: number): string {
  const blades = Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (i - 2) * 0.35 + (rand(seed, i, 1) - 0.5) * 0.3;
    const l = 7 + rand(seed, i, 2) * 5;
    return `<path d="M${f1(x + (i - 2) * 1.5)} ${f1(y)}q${f1(Math.cos(a) * l * 0.5 + 2)} ${f1(Math.sin(a) * l * 0.5)} ${f1(Math.cos(a) * l)} ${f1(Math.sin(a) * l)}" stroke="${i % 2 ? "#5f9b35" : "#89c24f"}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
  }).join("");
  return `<g>${sway(1.4, 2.6 + rand(seed, 0, 3) * 1.5, rand(seed, 0, 4))}${blades}</g>`;
}

/** The head of a mouse seen from above, turned by ``angle`` degrees from north. */
export function mouseHead(angle: number): string {
  return (
    `<g transform="rotate(${f1(angle)})">` +
    `<ellipse cx="0" cy="6" rx="7" ry="10" fill="#8e8a86"/>` +
    `<circle cx="-5.5" cy="-1" r="4" fill="#a8a29c"/><circle cx="5.5" cy="-1" r="4" fill="#a8a29c"/>` +
    `<circle cx="-5.5" cy="-1" r="2.3" fill="#f2b4b4"/><circle cx="5.5" cy="-1" r="2.3" fill="#f2b4b4"/>` +
    `<path d="M-5 2 Q0 -12 5 2 Q3 9 0 10 Q-3 9 -5 2Z" fill="#b3ada7"/>` +
    `<circle cx="-2.4" cy="0" r="1.3" fill="#111"/><circle cx="2.4" cy="0" r="1.3" fill="#111"/>` +
    `<circle cx="0" cy="-6.5" r="1.4" fill="#e58a9a"/>` +
    `<path d="M-1 -5 l-7 -2 M-1 -4.5 l-7 1 M1 -5 l7 -2 M1 -4.5 l7 1" stroke="#ffffff" stroke-width="0.6" opacity="0.8"/>` +
    `</g>`
  );
}

/** A mouse that peeks out from behind a bush now and then, towards (dx, dy). */
export function drawMouse(dx: number, dy: number, seed: number): string {
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90; // the mouse is drawn facing north
  const out = 20;
  const seconds = 9 + rand(seed, 0, 1) * 6;
  const begin = -rand(seed, 0, 2) * seconds;
  const peek = `0 0;0 0;${f1(dx * out)} ${f1(dy * out)};${f1(dx * out)} ${f1(dy * out)};${f1(dx * out * 0.8)} ${f1(dy * out * 0.8)};${f1(dx * out)} ${f1(dy * out)};0 0;0 0`;
  const head = mouseHead(angle);
  return (
    `<g><animateTransform attributeName="transform" type="translate" values="${peek}" ` +
    `keyTimes="0;0.55;0.6;0.7;0.73;0.8;0.85;1" dur="${seconds.toFixed(1)}s" begin="${begin.toFixed(1)}s" repeatCount="indefinite"/>${head}</g>`
  );
}

/** A butterfly fluttering round in a loop. */
export function drawButterfly(cx: number, cy: number, seed: number, skin?: Skin): string {
  const colours = [["#ffb703", "#fb8500"], ["#8ecae6", "#219ebc"], ["#ffafcc", "#cd5d91"], ["#ffffff", "#bdbdbd"]];
  const [light, dark] = colours[Math.floor(rand(seed, 0, 1) * colours.length)];
  const r = 16 + rand(seed, 0, 2) * 10;
  const seconds = 7 + rand(seed, 0, 3) * 5;
  const path = `M${f1(cx + r)} ${f1(cy)} C${f1(cx + r)} ${f1(cy + r * 1.2)} ${f1(cx - r)} ${f1(cy + r * 0.4)} ${f1(cx - r)} ${f1(cy)} C${f1(cx - r)} ${f1(cy - r * 0.8)} ${f1(cx + r * 0.6)} ${f1(cy - r * 1.3)} ${f1(cx + r)} ${f1(cy)}Z`;
  const wing = (s: number) =>
    `<g><animateTransform attributeName="transform" type="scale" values="1 1;0.25 1;1 1" dur="0.28s" repeatCount="indefinite"/>` +
    `<path d="M0 0 C${6 * s} -9 ${11 * s} -5 ${8 * s} 0 C${10 * s} 4 ${5 * s} 7 0 1Z" fill="${light}" stroke="${dark}" stroke-width="0.8"/></g>`;
  const motion = `<animateMotion path="${path}" dur="${seconds.toFixed(1)}s" begin="${(-rand(seed, 0, 4) * seconds).toFixed(1)}s" repeatCount="indefinite" rotate="auto"/>`;
  const sprites = ["orange", "sky", "pink", "white"];
  const colour = sprites[Math.floor(rand(seed, 0, 1) * sprites.length)];
  if (skin?.has?.(`butterfly-${colour}-open`)) {
    // The wings beat: open, half, closed, half.
    const beat = 0.32;
    const frames = [
      { name: `butterfly-${colour}-open`, from: 0, to: 0.08 },
      { name: `butterfly-${colour}-half`, from: 0.08, to: 0.16 },
      { name: `butterfly-${colour}-closed`, from: 0.16, to: 0.24 },
      { name: `butterfly-${colour}-half`, from: 0.24, to: beat },
    ];
    return `<g>${motion}<g transform="rotate(90)"><ellipse cx="4" cy="6" rx="6" ry="2.5" fill="#000" opacity="0.15"/>${spriteFrames(skin, frames, beat, 0, 28)}</g></g>`;
  }
  return (
    `<g>${motion}` +
    `<g transform="rotate(90)"><ellipse cx="3" cy="4" rx="5" ry="2" fill="#000" opacity="0.15"/>${wing(1)}${wing(-1)}<ellipse rx="1.1" ry="3.5" fill="#3a2a1a"/></g></g>`
  );
}

/** A fish in the water, swimming slowly round a loop, its tail beating. */
/**
 * A swimming fish's loop, for the shader (src/ui/terrain-gpu.ts, which draws it under the waves):
 * the middle and the radii of the loop in cells, the seconds per round, the angle where it starts,
 * the direction (1 clockwise on the screen, -1 not) and the colour (0 orange, 1 yellow, 2 blue, 3 purple, 4 green).
 */
export function fishLoop(cx: number, cy: number, seed: number, room = Infinity): number[] {
  const r = Math.min(12 + rand(seed, 0, 1) * 8, room - 16);
  const seconds = 6 + rand(seed, 0, 2) * 5;
  const dir = rand(seed, 0, 3) < 0.5 ? 1 : -1;
  const start = Math.PI + dir * 2 * Math.PI * rand(seed, 0, 5);
  const colour = Math.floor(rand(seed, 0, 4) * 5);
  return [cx / CELL, cy / CELL, r / CELL, (r * 0.7) / CELL, seconds, start, dir, colour].map((n) => Math.round(n * 1000) / 1000);
}

export function drawFish(cx: number, cy: number, seed: number, room = Infinity): string {
  // The loop stays inside the free water: the fish (with its tail and shadow) reaches about 16 px from its middle.
  const r = Math.min(12 + rand(seed, 0, 1) * 8, room - 16);
  const seconds = 6 + rand(seed, 0, 2) * 5;
  const dir = rand(seed, 0, 3) < 0.5 ? 1 : 0;
  const path = `M${f1(cx - r)} ${f1(cy)} A${f1(r)} ${f1(r * 0.7)} 0 1 ${dir} ${f1(cx + r)} ${f1(cy)} A${f1(r)} ${f1(r * 0.7)} 0 1 ${dir} ${f1(cx - r)} ${f1(cy)}Z`;
  const begin = `${(-rand(seed, 0, 5) * seconds).toFixed(1)}s`;
  const motion = `<animateMotion path="${path}" dur="${seconds.toFixed(1)}s" begin="${begin}" repeatCount="indefinite" rotate="auto"/>`;
  // The body, its stripes, and the outline.
  const palettes: [string, string, string][] = [
    ["#ff8c42", "#ffe2bf", "#9a4210"],
    ["#ffc93c", "#fff4c2", "#9a6b00"],
    ["#3a8ee6", "#cde8ff", "#16467a"],
    ["#c45ad6", "#f4d2fa", "#6a1f78"],
    ["#5cc45a", "#dcf7c8", "#2a6a22"],
  ];
  const [body, stripe, line] = palettes[Math.floor(rand(seed, 0, 4) * palettes.length)];
  const beat = (0.38 + rand(seed, 0, 6) * 0.2).toFixed(2);
  // Seen from above, swimming along +x: a teardrop body, both eyes on top of the head, a fin on
  // each side, stripes across the back, and the tail swinging from side to side.
  const fish =
    `<g><animateTransform attributeName="transform" type="rotate" values="-5;5;-5" dur="${beat}s" repeatCount="indefinite"/>` +
    `<g><animateTransform attributeName="transform" type="rotate" values="-28 -7 0;28 -7 0;-28 -7 0" dur="${beat}s" begin="-${(Number(beat) / 4).toFixed(2)}s" repeatCount="indefinite"/>` +
    // The tail fin stands upright in the water: from above it is seen edge on, a thin blade.
    `<path d="M-6.5 0 Q-10 -1.3 -14.5 -0.6 L-14.5 0.6 Q-10 1.3 -6.5 0Z" fill="${body}" stroke="${line}" stroke-width="0.7" stroke-linejoin="round"/>` +
    `<path d="M-7.5 0 L-14 0" stroke="${stripe}" stroke-width="0.5" opacity="0.8"/></g>` +
    `<path d="M2.5 -3.8 Q-1.5 -8.5 -4 -6.8 Q-1.5 -5.5 0 -3.8Z M2.5 3.8 Q-1.5 8.5 -4 6.8 Q-1.5 5.5 0 3.8Z" fill="${body}" stroke="${line}" stroke-width="0.6" opacity="0.9"/>` +
    `<path d="M9 0 C9 -3.6 4.5 -5.2 -1 -4.6 C-5 -4.1 -7.2 -2 -8 0 C-7.2 2 -5 4.1 -1 4.6 C4.5 5.2 9 3.6 9 0Z" fill="${body}" stroke="${line}" stroke-width="0.8"/>` +
    `<path d="M3.2 -4.7 Q1.6 0 3.2 4.7 M-2.2 -4.5 Q-3.7 0 -2.2 4.5" stroke="${stripe}" stroke-width="1.6" fill="none"/>` +
    `<path d="M5.5 0 L-6.5 0" stroke="${line}" stroke-width="0.7" opacity="0.6"/>` +
    `<path d="M7.6 -1.6 Q8.6 0 7.6 1.6" stroke="#ffffff" stroke-width="0.7" fill="none" opacity="0.6"/>` +
    `<circle cx="5.6" cy="-2.4" r="1.45" fill="#ffffff"/><circle cx="5.6" cy="2.4" r="1.45" fill="#ffffff"/>` +
    `<circle cx="6.1" cy="-2.5" r="0.75" fill="#111"/><circle cx="6.1" cy="2.5" r="0.75" fill="#111"/></g>`;
  return (
    // Its shadow on the bottom (the light from the top left), then the fish a little under the surface.
    `<g transform="translate(4 6)" opacity="0.28"><g>${motion}<ellipse cx="-1" rx="10" ry="4.2" fill="#05324a"/></g></g>` +
    `<g opacity="0.92">${motion}<g transform="scale(1.15)">${fish}</g></g>`
  );
}

/** Rings spreading on the water from (x, y), from ``begin`` (seconds into the cycle) for a second and a half. */
function ripples(x: number, y: number, cycle: number, begin: number, offset: number): string {
  return [0, 0.35].map((delay) => {
    const start = (begin + delay) / cycle;
    const end = Math.min(0.999, (begin + delay + 1.5) / cycle);
    const keyTimes = `0;${start.toFixed(3)};${end.toFixed(3)};1`;
    const timing = `dur="${cycle.toFixed(1)}s" begin="${offset.toFixed(1)}s" repeatCount="indefinite"`;
    return (
      `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="4" ry="3" fill="none" stroke="#ffffff" stroke-width="1.6" opacity="0">` +
      `<animate attributeName="rx" values="4;4;16;16" keyTimes="${keyTimes}" ${timing}/>` +
      `<animate attributeName="ry" values="3;3;12;12" keyTimes="${keyTimes}" ${timing}/>` +
      `<animate attributeName="opacity" values="0;0.9;0;0" keyTimes="${keyTimes}" ${timing}/></ellipse>`
    );
  }).join("");
}

/** A fish's head, seen from above, looking up out of the water (pointing north). */
export function fishHead(colour: string): string {
  return (
    `<path d="M0 -9 C5 -8 6 -1 5 5 L-5 5 C-6 -1 -5 -8 0 -9Z" fill="${colour}" stroke="#7a3b12" stroke-width="0.8"/>` +
    `<path d="M-2 -7 C0 -8 2 -8 3 -6" stroke="#fff" stroke-width="1" fill="none" opacity="0.7"/>` +
    `<circle cx="-3.2" cy="-3" r="2.2" fill="#fff"/><circle cx="3.2" cy="-3" r="2.2" fill="#fff"/>` +
    `<circle cx="-3" cy="-3.4" r="1.2" fill="#111"/><circle cx="3" cy="-3.4" r="1.2" fill="#111"/>` +
    `<ellipse cx="0" cy="-8.2" rx="1.6" ry="1" fill="#7a3b12"/>`
  );
}

/**
 * A fish that looks out of the water now and then: its head comes up with
 * rings round it, it looks about, and dips back; or it jumps out in an arc,
 * with a splash where it leaves the water and where it comes back.
 */
export function drawPeekingFish(cx: number, cy: number, seed: number): string {
  const colours = ["#ff8c42", "#ffd23f", "#f4845f", "#7bdff2"];
  const colour = colours[Math.floor(rand(seed, 0, 1) * colours.length)];
  const cycle = 8 + rand(seed, 0, 2) * 6;
  const offset = -rand(seed, 0, 3) * cycle;
  const timing = `dur="${cycle.toFixed(1)}s" begin="${offset.toFixed(1)}s" repeatCount="indefinite"`;
  if (rand(seed, 0, 4) < 0.5) {
    // Peeking: up at 2 s, looks left and right, down at 4.5 s.
    const k = (seconds: number) => (seconds / cycle).toFixed(3);
    const keyTimes = `0;${k(2)};${k(2.4)};${k(4.1)};${k(4.5)};1`;
    const turn = rand(seed, 0, 5) * 360;
    return (
      `<g transform="translate(${f1(cx)} ${f1(cy)})">` +
      ripples(0, 2, cycle, 2, offset) +
      `<g transform="rotate(${f1(turn)})"><g opacity="0">` +
      `<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="${keyTimes}" ${timing}/>` +
      `<animateTransform attributeName="transform" type="scale" values="0.3;0.3;1;1;0.3;0.3" keyTimes="${keyTimes}" ${timing}/>` +
      `<g><animateTransform attributeName="transform" type="rotate" values="0;0;-25;25;-10;0;0" keyTimes="0;${k(2.4)};${k(2.9)};${k(3.4)};${k(3.8)};${k(4.1)};1" ${timing}/>` +
      `<ellipse cx="0" cy="3" rx="8" ry="4" fill="#ffffff" opacity="0.55"/>${fishHead(colour)}</g></g></g></g>`
    );
  }
  // Jumping: out at 2 s, an arc of 0.9 s, back in.
  const angle = rand(seed, 0, 6) * Math.PI * 2;
  const reach = 18;
  const x0 = cx - (Math.cos(angle) * reach) / 2;
  const y0 = cy - (Math.sin(angle) * reach) / 2;
  const x1 = cx + (Math.cos(angle) * reach) / 2;
  const y1 = cy + (Math.sin(angle) * reach) / 2;
  const k = (seconds: number) => (seconds / cycle).toFixed(3);
  const keyTimes = `0;${k(2)};${k(2.45)};${k(2.9)};1`;
  const degrees = (angle * 180) / Math.PI + 90;
  return (
    ripples(x0, y0, cycle, 2, offset) +
    ripples(x1, y1, cycle, 2.9, offset) +
    // The shadow on the water, below the fish.
    `<g opacity="0"><animate attributeName="opacity" values="0;0;0.3;0;0" keyTimes="${keyTimes}" ${timing}/>` +
    `<animateMotion path="M${f1(x0)} ${f1(y0)}L${f1(x1)} ${f1(y1)}" keyPoints="0;0;0.5;1;1" keyTimes="${keyTimes}" calcMode="linear" ${timing}/>` +
    `<ellipse rx="3" ry="8" transform="rotate(${f1(degrees)})" fill="#05324a"/></g>` +
    // The fish, higher (nearer, larger, further from its shadow) in the middle of the jump.
    `<g opacity="0"><animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;${k(2)};${k(2.05)};${k(2.85)};${k(2.9)};1" ${timing}/>` +
    `<animateMotion path="M${f1(x0)} ${f1(y0)}Q${f1(cx - 6)} ${f1(cy - 14)} ${f1(x1)} ${f1(y1)}" keyPoints="0;0;0.5;1;1" keyTimes="${keyTimes}" calcMode="linear" ${timing}/>` +
    `<g><animateTransform attributeName="transform" type="scale" values="0.7;0.7;1.35;0.7;0.7" keyTimes="${keyTimes}" ${timing}/>` +
    `<g transform="rotate(${f1(degrees)})">` +
    `<path d="M0 6 L-4 13 L0 11 L4 13Z" fill="${colour}" stroke="#7a3b12" stroke-width="0.6"/>` +
    `<path d="M-4.5 -1 L-9 3 L-4 3Z M4.5 -1 L9 3 L4 3Z" fill="${colour}" opacity="0.85"/>` +
    `<ellipse cx="0" cy="0" rx="4.8" ry="9" fill="${colour}" stroke="#7a3b12" stroke-width="0.8"/>` +
    `<path d="M-2 -6 Q0 -8 2 -6" stroke="#fff" stroke-width="1" fill="none" opacity="0.7"/>` +
    `<circle cx="-2.6" cy="-5" r="1.1" fill="#111"/><circle cx="2.6" cy="-5" r="1.1" fill="#111"/></g></g></g>`
  );
}

/**
 * A sprite animation: each frame (a sprite of the skin) is shown during its
 * spans of the cycle (in seconds), centred at (0, 0), ``size`` wide.
 */
function spriteFrames(
  skin: Skin,
  frames: readonly { name: string; from: number; to: number; dy?: number; fade?: "in" | "out" }[],
  cycle: number,
  offset: number,
  size: number,
): string {
  const image = (name: string, dy: number, animation: string) =>
    `<image href="${skin.href(name)}" x="${f1(-size / 2)}" y="${f1(-size / 2 + dy)}" width="${size}" height="${size}" opacity="0">${animation}</image>`;
  const timing = `dur="${cycle.toFixed(2)}s" begin="${offset.toFixed(2)}s" repeatCount="indefinite"`;
  // The frames that fade in (the first one of an animation) or out (the last one): each its own
  // picture, from 0 to 1 or from 1 to 0 over its span.
  const fading = frames
    .filter((frame) => frame.fade !== undefined)
    .map((frame) => {
      const from = frame.from / cycle;
      const to = frame.to / cycle;
      const keyTimes = (frame.fade === "out" ? [0, from, Math.min(to, from + 0.0005), to, 1] : [0, from, to, Math.min(1, to + 0.0005), 1])
        .map((k) => k.toFixed(4))
        .join(";");
      return image(frame.name, frame.dy ?? 0, `<animate attributeName="opacity" values="0;0;1;0;0" keyTimes="${keyTimes}" ${timing}/>`);
    })
    .join("");
  const shown = frames.filter((frame) => frame.fade === undefined);
  const names = [...new Set(shown.map((frame) => frame.name))];
  return (
    names
      .map((name) => {
        const events: [number, string][] = [[0, "0"]];
        for (const frame of shown.filter((f) => f.name === name)) events.push([frame.from / cycle, "1"], [frame.to / cycle, "0"]);
        events.sort((a, b) => a[0] - b[0]);
        const kept: [number, string][] = [];
        for (const event of events) {
          if (kept.length > 0 && Math.abs(kept[kept.length - 1][0] - event[0]) < 1e-6) kept[kept.length - 1] = event;
          else kept.push(event);
        }
        const dy = shown.find((f) => f.name === name)?.dy ?? 0;
        return image(
          name,
          dy,
          `<animate attributeName="opacity" values="${kept.map((e) => e[1]).join(";")}" keyTimes="${kept.map((e) => e[0].toFixed(4)).join(";")}" calcMode="discrete" ${timing}/>`,
        );
      })
      .join("") + fading
  );
}

/** The fish of the generated sprites: it peeks out and looks about, or jumps with a splash. */
export function drawSpriteFish(cx: number, cy: number, seed: number, skin: Skin): string {
  const cycle = 8 + rand(seed, 0, 2) * 6;
  const offset = -rand(seed, 0, 3) * cycle;
  // Peeking: the rings, the head rising, looking about, sinking back, the ripples (20 frames, about 4 s).
  const peekDurations = [0.16, 0.16, 0.16, 0.14, 0.14, 0.22, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.24, 0.22, 0.16, 0.14, 0.14, 0.14, 0.6];
  let at = 1.6;
  const peek: { name: string; from: number; to: number; fade?: "in" | "out" }[] = peekDurations.map((d, k) => {
    // (The first one fades in, over a little longer.)
    const frame = { name: `fish-peek-${String(k + 1).padStart(2, "0")}`, from: k === 0 ? at - 0.4 : at, to: at + d, fade: k === 0 ? ("in" as const) : undefined };
    at += d;
    return frame;
  });
  // At the end, the rings again, spreading and fading (the first frames, backwards).
  for (const k of [3, 2, 1]) {
    // (The last one fades out.)
    peek.push({ name: `fish-peek-0${k}`, from: at, to: at + (k === 1 ? 0.6 : 0.2), fade: k === 1 ? "out" : undefined });
    at += 0.2;
  }
  const frames =
    rand(seed, 0, 4) < 0.45 || !skin.has?.("fish-jump-orange-01")
      ? skin.has?.("fish-peek-01")
        ? peek
        : [
          { name: "fish-rings", from: 1.6, to: 2.1 },
          { name: "fish-rising", from: 2.1, to: 2.4 },
          { name: "fish-out", from: 2.4, to: 2.9 },
          { name: "fish-look-a", from: 2.9, to: 3.5 },
          { name: "fish-look-b", from: 3.5, to: 4.1 },
          { name: "fish-out", from: 4.1, to: 4.4 },
          { name: "fish-rising", from: 4.4, to: 4.7 },
          { name: "fish-ripples", from: 4.7, to: 5.6 },
        ]
      : null;
  if (frames === null) {
    // Jumping, seen from above: out of the water, larger as it rises (its shadow falling behind), back in.
    // Each fish has its colour (of those there are pictures of); 12 frames, a little over a second and a half.
    const colours = ["orange", "blue", "yellow", "green", "purple"].filter((c) => skin.has?.(`fish-jump-${c}-01`));
    const colour = colours[Math.floor(rand(seed, 0, 7) * colours.length)];
    const step = 0.13;
    const jump = [
      { name: "fish-rings", from: 1.3, to: 2.0, fade: "in" as const },
      ...Array.from({ length: 12 }, (_, k) => ({
        name: `fish-jump-${colour}-${String(k + 1).padStart(2, "0")}`,
        from: 2.0 + k * step,
        // (The ripples stay a while.)
        to: k === 11 ? 2.0 + 11 * step + 0.6 : 2.0 + (k + 1) * step,
      })),
      // At the end, the rings again, as at the start.
      { name: "fish-rings", from: 2.0 + 11 * step + 0.6, to: 2.0 + 11 * step + 1.4, fade: "out" as const },
    ];
    const rings = spriteFrames(skin, jump.filter((f) => f.name === "fish-rings"), cycle, offset, 12);
    return `<g transform="translate(${f1(cx)} ${f1(cy)})">${rings}${spriteFrames(skin, jump.filter((f) => f.name !== "fish-rings"), cycle, offset, 21)}</g>`;
  }
  return `<g transform="translate(${f1(cx)} ${f1(cy)})">${spriteFrames(skin, frames, cycle, offset, frames === peek ? 20 : 12)}</g>`;
}

/** The shadow of a gull gliding over the island now and then. */
export function drawGullShadow(width: number, height: number, seed: number, skin?: Skin): string {
  const seconds = 16 + rand(seed, 0, 1) * 8;
  const y0 = height * (0.2 + rand(seed, 0, 2) * 0.3);
  const path = `M${-80} ${f1(y0)} C${f1(width * 0.3)} ${f1(y0 + height * 0.3)} ${f1(width * 0.6)} ${f1(y0 - height * 0.1)} ${width + 80} ${f1(y0 + height * 0.35)}`;
  // Across the board in a fifth of the time, then gone for the rest.
  return (
    `<g ${skin?.has?.("gull-shadow") ? 'opacity="0.6"' : 'opacity="0.16" filter="url(#soft)"'}><animateMotion path="${path}" dur="${seconds.toFixed(1)}s" keyPoints="0;1;1" keyTimes="0;0.3;1" calcMode="linear" begin="${(-rand(seed, 0, 3) * seconds).toFixed(1)}s" repeatCount="indefinite" rotate="auto"/>` +
    `<g><animateTransform attributeName="transform" type="scale" values="1 1;1 0.8;1 1" dur="1.6s" repeatCount="indefinite"/>` +
    (skin?.has?.("gull-shadow")
      ? `<image href="${skin.href("gull-shadow")}" x="-60" y="-60" width="120" height="120" transform="rotate(90)"/>`
      : `<path d="M8 0 C2 -4 -4 -10 -2 -30 C-8 -14 -12 -6 -14 0 C-12 6 -8 14 -2 30 C-4 10 2 4 8 0Z" fill="#0a1a10"/>`) +
    `</g></g>`
  );
}

/** A reef: wet rocks in the water, with foam lapping round them. */
export function drawReef(seed: number): string {
  // Foam lapping round the rocks: soft rings that swell and fade.
  const foam =
    `<g fill="none" stroke="#ffffff" stroke-width="2.2" filter="url(#soft)">` +
    [0, 1].map((k) => {
      const seconds = 3 + rand(seed, k, 1) * 1.5;
      const begin = `${(-k * seconds * 0.5 - rand(seed, k, 6) * seconds).toFixed(2)}s`;
      return (
        `<path d="${blob(0, 2, 20, seed + k * 5, 6, 0.12)}" opacity="0">` +
        `<animate attributeName="opacity" values="0;0.9;0" dur="${seconds.toFixed(2)}s" begin="${begin}" repeatCount="indefinite"/>` +
        `<animateTransform attributeName="transform" type="scale" values="0.9;1.2" dur="${seconds.toFixed(2)}s" begin="${begin}" repeatCount="indefinite"/></path>`
      );
    }).join("") +
    `</g><path d="${blob(0, 3, 18, seed + 9, 6, 0.15)}" fill="#ffffff" opacity="0.35" filter="url(#soft)"/>`;
  const weed =
    rand(seed, 0, 2) < 0.6
      ? `<g>${sway(2, 3 + rand(seed, 0, 3) * 2, rand(seed, 0, 4))}<path d="M14 18 q6 -6 2 -14 M18 20 q8 -4 6 -12" stroke="#2f7d4a" stroke-width="2.4" fill="none" stroke-linecap="round" opacity="0.8"/></g>`
      : "";
  return foam + weed + drawBoulders(seed, 2 + Math.floor(rand(seed, 0, 5) * 2), true);
}

// ---------------------------------------------------------------------------
// The forest: every connected area of land is drawn as one whole (trees,
// palms, bushes, ferns and rocks scattered over it, overlapping, bigger
// inside and smaller at the edges), not as one plant per cell. The shapes are
// drawn once (forestDefs) and placed with <use>, so that a board stays small.

const VARIANTS = 6;

/** The palettes of the broadleaf trees: dark, middle, light leaves, and blossoms (or none). */
const TREE_PALETTES: readonly [string, string, string, string | null][] = [
  ["#1f4d1c", "#3f7f2c", "#8cc952", null],
  ["#184a32", "#2f7a4f", "#7fc98a", null],
  ["#3a5a14", "#6a9a2a", "#c2df6a", null],
  ["#1f4d1c", "#3f7f2c", "#8cc952", "#ffb3c7"],
  ["#173f1a", "#2e6a2a", "#6fb04a", null],
  ["#2b5a1a", "#4f8f34", "#a8d86a", "#ffffff"],
];

/** A broadleaf tree seen from above, radius about 40: the dark crown, and the lit clumps on top (they sway). */
function treeParts(seed: number, palette: readonly [string, string, string, string | null]): { base: string; top: string } {
  const [dark, mid, light, blossom] = palette;
  const base = `<path d="${blob(0, 0, 40, seed, 9, 0.16)}" fill="${dark}"/>` + `<path d="${blob(4, 5, 30, seed + 1, 7, 0.2)}" fill="#000" opacity="0.18"/>`;
  const clumps: string[] = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(seed, i, 2) * 0.6;
    const d = 19 + rand(seed, i, 3) * 6;
    clumps.push(`<path d="${blob(d * Math.cos(a) - 3, d * Math.sin(a) - 3, 15 + rand(seed, i, 4) * 4, seed * 3 + i, 6, 0.22)}" fill="${mid}"/>`);
  }
  clumps.push(`<path d="${blob(-3, -3, 18, seed * 5, 6, 0.2)}" fill="${mid}"/>`);
  // The light on the top left of every clump.
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(seed, i, 2) * 0.6;
    const d = 19 + rand(seed, i, 3) * 6;
    clumps.push(`<path d="${blob(d * Math.cos(a) - 7, d * Math.sin(a) - 7, 7 + rand(seed, i, 5) * 3, seed * 7 + i, 5, 0.25)}" fill="${light}" opacity="0.8"/>`);
  }
  clumps.push(`<path d="${blob(-9, -10, 9, seed * 11, 5, 0.25)}" fill="${light}" opacity="0.85"/>`);
  if (blossom !== null) {
    for (let i = 0; i < 14; i++) {
      const a = rand(seed, i, 6) * Math.PI * 2;
      const d = 6 + rand(seed, i, 7) * 28;
      clumps.push(flower(d * Math.cos(a), d * Math.sin(a), 2.8, blossom));
    }
  }
  return { base, top: clumps.join("") };
}

/** A bush, radius about 20, in two layers. */
function bushParts(seed: number): { base: string; top: string } {
  const r = 20;
  const base = `<path d="${blob(0, 0, r, seed + 2, 8, 0.2)}" fill="url(#leafDark)"/>`;
  const clumps = 4 + Math.floor(rand(seed, 0, 3) * 3);
  const top: string[] = [];
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + rand(seed, i, 4);
    const d = r * 0.42;
    top.push(`<path d="${blob(d * Math.cos(a) - 2, d * Math.sin(a) - 2, r * 0.5, seed * 7 + i, 6, 0.22)}" fill="url(#leafMid)"/>`);
  }
  top.push(`<path d="${blob(-4, -5, r * 0.45, seed * 13, 6, 0.25)}" fill="url(#leafLight)"/>`);
  const colours = ["#ffffff", "#ffb3c7", "#ffd166", "#f78fb3"];
  if (rand(seed, 0, 7) < 0.34) {
    for (let i = 0; i < 4; i++) {
      const a = rand(seed, i, 9) * Math.PI * 2;
      const d = r * (0.25 + rand(seed, i, 10) * 0.55);
      top.push(flower(d * Math.cos(a), d * Math.sin(a), 3, colours[Math.floor(rand(seed, 0, 11) * colours.length)]));
    }
  }
  return { base, top: top.join("") };
}

let forestDefsCache = "";

/** The shapes of the forest, each drawn once (in <defs>). */
export function forestDefs(): string {
  if (forestDefsCache !== "") return forestDefsCache;
  const parts: string[] = [];
  const noShadow = (svg: string) => svg.replace(/<g opacity="0\.\d+" filter="url\(#soft(er)?\)">.*?<\/g>(<\/g>)*/, "");
  for (let i = 0; i < VARIANTS; i++) {
    const tree = treeParts(i * 7121 + 3, TREE_PALETTES[i]);
    parts.push(`<g id="tree-${i}-base">${tree.base}</g><g id="tree-${i}-top">${tree.top}</g>`);
    const bush = bushParts(i * 977 + 13);
    parts.push(`<g id="bush-${i}-base">${bush.base}</g><g id="bush-${i}-top">${bush.top}</g>`);
    // The palm without its shadow and its sway (the forest gives both).
    const palm = palmParts(i * 613 + 7, 1).palm.replace(/<animateTransform[^>]*\/>/g, "");
    parts.push(`<g id="palm-${i}">${palm}</g>`);
    parts.push(`<g id="fern-${i}">${drawFern(i * 271 + 9, 1).replace(/^<circle[^>]*\/>/, "").replace(/<animateTransform[^>]*\/>/g, "")}</g>`);
    parts.push(`<g id="rock-${i}">${noShadow(drawBoulders(i * 331 + 5, 1 + (i % 3)))}</g>`);
    // A wet stone, or (every other one) a stone with a smaller one beside it; centred.
    parts.push(`<g id="reef-${i}" transform="translate(${i % 2 ? 1 : 6} ${i % 2 ? 0 : 4})">${noShadow(drawBoulders(i * 443 + 11, i % 2 ? 2 : 1, true))}</g>`);
    parts.push(`<path id="foam-${i}" d="${blob(0, 0, 10, i * 59 + 1, 7, 0.2)}" fill="none" stroke="#ffffff" stroke-width="1.1" stroke-dasharray="5 2 9 3"/>`);
    const colours = ["#ffffff", "#ffd166", "#f78fb3", "#c77dff", "#ffffff", "#ffb3c7"];
    parts.push(
      `<g id="flowers-${i}">` +
        Array.from({ length: 3 }, (_, k) => flower((rand(i, k, 1) - 0.5) * 12, (rand(i, k, 2) - 0.5) * 12, 2.6, colours[(i + k) % colours.length])).join("") +
        `</g>`,
    );
  }
  forestDefsCache = parts.join("");
  return forestDefsCache;
}

type PlantKind = "tree" | "palm" | "bush" | "fern" | "rock" | "reef";

interface Plant {
  readonly kind: PlantKind;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly variant: number;
  /** How far it is from the open ground (sand or water), and which way that is. */
  readonly open: { distance: number; dx: number; dy: number };
}

/** Smooth value noise in [0, 1] (for rockier and leafier parts of the land). */
function valueNoise(x: number, y: number, salt: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const s = (t: number) => t * t * (3 - 2 * t);
  const fx = s(x - xi);
  const fy = s(y - yi);
  const top = rand(xi, yi, salt) * (1 - fx) + rand(xi + 1, yi, salt) * fx;
  const bottom = rand(xi, yi + 1, salt) * (1 - fx) + rand(xi + 1, yi + 1, salt) * fx;
  return top * (1 - fy) + bottom * fy;
}

interface Pass {
  readonly tries: number;
  readonly min: number;
  readonly max: number;
  /** How far a plant may reach over the open ground. */
  readonly overhang: number;
  readonly pick: (rocky: number, u: number) => PlantKind;
}

/** The passes of the forest on the land. */
const FOREST: readonly Pass[] = [
  { tries: 8, min: 28, max: 50, overhang: 8, pick: (rocky, u) => (rocky > 0.7 ? "rock" : u < 0.25 ? "palm" : "tree") },
  { tries: 8, min: 18, max: 27, overhang: 6, pick: (rocky, u) => (u < rocky * 0.6 ? "rock" : u < 0.85 ? "bush" : "fern") },
  { tries: 8, min: 12, max: 17, overhang: 4, pick: (rocky, u) => (u < 0.1 + rocky * 0.5 ? "rock" : "bush") },
];

/** The passes of the rocks in the sea (the reefs): big ones, then smaller ones, then pebbles. */
const REEF: readonly Pass[] = [
  { tries: 5, min: 16, max: 28, overhang: 3, pick: () => "reef" },
  { tries: 8, min: 9, max: 15, overhang: 2, pick: () => "reef" },
  { tries: 8, min: 4, max: 8, overhang: 1, pick: () => "reef" },
];

/**
 * Scatter plants (or rocks) over every area of one kind of ground: the big
 * ones first where there is room, then smaller ones in the gaps, none
 * reaching far over the open ground (where the turtle goes).
 */
function scatterForest(ground: readonly (readonly Ground[])[], kind: "land" | "reef" = "land"): Plant[] {
  const rows = ground.length;
  const columns = ground[0]?.length ?? 0;
  // Beyond the board, the land (or the reef) goes on; next to a reef, the land is not open ground.
  const land = (x: number, y: number) =>
    x < 0 || y < 0 || x >= columns || y >= rows || ground[y][x] === kind || (kind === "reef" && ground[y][x] === "land");
  /** The distance from a point to the nearest open cell (the open ground, and which way it is). */
  const openness = (px: number, py: number) => {
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    let best = { distance: 3 * CELL, dx: 0, dy: 1 };
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        if (land(x, y)) continue;
        const nx = Math.max(x * CELL, Math.min(px, (x + 1) * CELL));
        const ny = Math.max(y * CELL, Math.min(py, (y + 1) * CELL));
        const distance = Math.hypot(nx - px, ny - py);
        if (distance < best.distance) best = { distance, dx: (nx - px) / (distance || 1), dy: (ny - py) / (distance || 1) };
      }
    }
    return best;
  };
  const cells: [number, number][] = [];
  ground.forEach((row, y) => row.forEach((g, x) => g === kind && cells.push([x, y])));

  const plants: Plant[] = [];
  // Canopies may overlap a good deal (a forest is closed); stones less (they would be hidden);
  // the rocks in the sea not at all (the water shows between them).
  const spacing = (a: PlantKind, b: PlantKind) => (a === "reef" || b === "reef" ? 0.85 : a === "rock" || b === "rock" ? 0.8 : 0.58);
  const fits = (kind: PlantKind, x: number, y: number, r: number) =>
    plants.every((other) => Math.hypot(other.x - x, other.y - y) >= (other.r + r) * spacing(other.kind, kind));

  const passes = kind === "land" ? FOREST : REEF;
  passes.forEach((pass, k) => {
    const tries: { x: number; y: number; key: number; u: number; size: number }[] = [];
    for (const [cx, cy] of cells) {
      for (let i = 0; i < pass.tries; i++) {
        tries.push({
          x: (cx + rand(cx, cy, 100 + k * 40 + i)) * CELL + (kind === "reef" ? 0.5 : 0),
          y: (cy + rand(cx, cy, 200 + k * 40 + i)) * CELL,
          key: rand(cx, cy, 300 + k * 40 + i),
          u: rand(cx, cy, 400 + k * 40 + i),
          size: rand(cx, cy, 500 + k * 40 + i),
        });
      }
    }
    tries.sort((a, b) => a.key - b.key);
    for (const t of tries) {
      const rocky = valueNoise(t.x / 170, t.y / 170, 7);
      const kind = pass.pick(rocky, t.u);
      // The stones of a rocky place are smaller than the trees there would be.
      const r = (pass.min + t.size * (pass.max - pass.min)) * (kind === "rock" && k === 0 ? 0.7 : 1);
      const open = openness(t.x, t.y);
      if (open.distance < r - pass.overhang) continue;
      if (!fits(kind, t.x, t.y, r)) continue;
      plants.push({ kind, x: t.x, y: t.y, r, variant: Math.floor(t.key * 997) % VARIANTS, open });
    }
  });
  return plants;
}

/** The radius of each shape at scale 1. */
const BASE_RADIUS: Record<PlantKind, number> = { tree: 40, palm: 31, bush: 20, fern: 22, rock: 20, reef: 17 };
const LAYER: Record<PlantKind, number> = { reef: 0, rock: 0, fern: 1, bush: 1, palm: 2, tree: 2 };

/**
 * The generated sprites of the scenery (assets/scenery/), if the skin has
 * them: each picture is defined once (in <defs>) and placed with <use>, so
 * that a picture embedded as a data URI is not repeated for every plant.
 */
class Sprites {
  private readonly skin: Skin;
  private readonly defined = new Map<string, string>();
  readonly counts: Readonly<Record<"bush" | "palm" | "rock" | "reef" | "fern" | "meadow" | "tuft", number>>;

  static of(skin: Skin | undefined): Sprites | null {
    return skin?.has?.("bush-0-base") ? new Sprites(skin) : null;
  }

  private constructor(skin: Skin) {
    this.skin = skin;
    const count = (prefix: string, suffix = "") => {
      let n = 0;
      while (skin.has!(`${prefix}-${n}${suffix}`)) n++;
      return n;
    };
    this.counts = {
      bush: count("bush", "-base"),
      palm: count("palm"),
      rock: count("rock"),
      reef: count("reef"),
      fern: count("fern"),
      meadow: count("meadow"),
      tuft: count("tuft"),
    };
  }

  /** A sprite, centred at (0, 0), ``size`` wide (its square), with a transform before. */
  use(name: string, size: number, transform = ""): string {
    if (!this.defined.has(name)) {
      this.defined.set(name, `<image id="sprite-${name}" href="${this.skin.href(name)}" x="-50" y="-50" width="100" height="100"/>`);
    }
    return `<use href="#sprite-${name}" transform="${transform} scale(${(size / 100).toFixed(3)})"/>`;
  }

  /** A stable choice of one of the sprites of a kind, by a position. */
  pick(kind: keyof Sprites["counts"], x: number, y: number): number {
    return Math.floor(rand(Math.round(x), Math.round(y), 77) * this.counts[kind]) % Math.max(1, this.counts[kind]);
  }

  defs(): string {
    return this.defined.size > 0 ? `<defs>${[...this.defined.values()].join("")}</defs>` : "";
  }
}

/** How much of its square a sprite of each kind fills (the crops leave a small margin). */
const SPRITE_FILL = 0.94;

/** One plant drawn with the generated sprites. */
function drawSpritePlant(plant: Plant, index: number, sprites: Sprites): string {
  const { kind, x, y, r } = plant;
  const size = (2 * r) / SPRITE_FILL;
  const seconds = 3 + rand(index, 0, 1) * 2.5;
  const phase = rand(index, 0, 2);
  const at = `translate(${f1(x)} ${f1(y)})`;
  switch (kind) {
    case "tree":
    case "bush": {
      // (The big ones of the forest are big bushes: there are no pictures of broadleaf trees.)
      const v = sprites.pick("bush", x, y);
      return (
        `<g transform="${at}">${sprites.use(`bush-${v}-base`, size)}` +
        `<g>${sway((kind === "tree" ? 1.6 : 1.1) * (r / 20), seconds, phase)}${sprites.use(`bush-${v}-top`, size * 0.97)}</g></g>`
      );
    }
    case "palm":
    case "fern": {
      const turn = rand(index, 0, 5) * 360;
      const v = sprites.pick(kind, x, y);
      return `<g transform="${at}"><g>${sway((kind === "palm" ? 2.6 : 1.4) * (r / 30), seconds, phase)}${sprites.use(`${kind}-${v}`, size * (kind === "palm" ? 1.15 : 1), `rotate(${f1(turn)})`)}</g></g>`;
    }
    case "rock":
    case "reef": {
      const v = sprites.pick(kind, x, y);
      // Mirrored now and then (the light of the pictures comes from the top, so that is fair).
      const mirror = rand(index, 0, 6) < 0.5 ? " scale(-1 1)" : "";
      return `<g transform="${at}${mirror}">${sprites.use(`${kind}-${v}`, size * 1.1)}</g>`;
    }
  }
}

/** A mouse of the generated sprites, peeking out from behind a bush towards (dx, dy) and looking about. */
function drawSpriteMouse(dx: number, dy: number, seed: number, skin: Skin): string {
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI - 90; // the head looks down (south) in the pictures
  const out = 20;
  const seconds = 9 + rand(seed, 0, 1) * 6;
  const begin = -rand(seed, 0, 2) * seconds;
  const peek = `0 0;0 0;${f1(dx * out)} ${f1(dy * out)};${f1(dx * out)} ${f1(dy * out)};${f1(dx * out * 0.8)} ${f1(dy * out * 0.8)};${f1(dx * out)} ${f1(dy * out)};0 0;0 0`;
  const frames = [
    { name: "mouse-out", from: 0, to: 0.66 * seconds },
    { name: "mouse-look-a", from: 0.66 * seconds, to: 0.71 * seconds },
    { name: "mouse-look-b", from: 0.71 * seconds, to: 0.77 * seconds },
    { name: "mouse-out", from: 0.77 * seconds, to: seconds },
  ];
  return (
    `<g><animateTransform attributeName="transform" type="translate" values="${peek}" ` +
    `keyTimes="0;0.55;0.6;0.7;0.73;0.8;0.85;1" dur="${seconds.toFixed(1)}s" begin="${begin.toFixed(1)}s" repeatCount="indefinite"/>` +
    `<g transform="rotate(${f1(angle)})">${spriteFrames(skin, frames, seconds, begin, 30)}</g></g>`
  );
}

/** One plant, placed with <use>; its top sways (with its own time, so that they do not sway together). */
function drawPlant(plant: Plant, index: number): string {
  const { kind, x, y, r, variant } = plant;
  const scale = r / BASE_RADIUS[kind];
  const seconds = 3 + rand(index, variant, 1) * 2.5;
  const phase = rand(index, variant, 2);
  const at = `translate(${f1(x)} ${f1(y)})`;
  switch (kind) {
    case "tree": {
      // Not turned: the light comes from the top left. A little stretched instead.
      const sx = scale * (0.92 + rand(index, 0, 3) * 0.16);
      const sy = scale * (0.92 + rand(index, 0, 4) * 0.16);
      const form = `scale(${sx.toFixed(3)} ${sy.toFixed(3)})`;
      return `<g transform="${at}"><use href="#tree-${variant}-base" transform="${form}"/><g>${sway(1.6 * scale, seconds, phase)}<use href="#tree-${variant}-top" transform="${form}"/></g></g>`;
    }
    case "bush": {
      const form = `scale(${scale.toFixed(3)})`;
      return `<g transform="${at}"><use href="#bush-${variant}-base" transform="${form}"/><g>${sway(1.2 * scale, seconds, phase)}<use href="#bush-${variant}-top" transform="${form}"/></g></g>`;
    }
    case "palm":
    case "fern": {
      const turn = rand(index, 0, 5) * 360;
      return `<g transform="${at}"><g>${sway((kind === "palm" ? 2.6 : 1.4) * scale, seconds, phase)}<use href="#${kind}-${variant}" transform="rotate(${f1(turn)}) scale(${scale.toFixed(3)})"/></g></g>`;
    }
    case "reef":
      return `<use href="#reef-${variant}" transform="${at} scale(${scale.toFixed(3)})"/>`;
    case "rock": {
      const flip = rand(index, 0, 6) < 0.5 ? 1 : 1; // (lit from the top left: never mirrored)
      return `<use href="#rock-${variant}" transform="${at} scale(${(scale * flip).toFixed(3)})"/>`;
    }
  }
}

/** The forest of the land, with its shadows, the flowers in its gaps and the mice in its bushes. */
function drawForest(ground: readonly (readonly Ground[])[], sprites: Sprites | null, skin?: Skin): string {
  const plants = scatterForest(ground);
  // The shadows, all in one group with one filter (light from the top left).
  const shadows = plants
    .map((p) => `<ellipse cx="${f1(p.x + p.r * 0.2)}" cy="${f1(p.y + p.r * 0.28)}" rx="${f1(p.r * 0.95)}" ry="${f1(p.r * 0.9)}"/>`)
    .join("");

  // Flowers in the gaps between the plants.
  const flowers: string[] = [];
  ground.forEach((row, cy) =>
    row.forEach((g, cx) => {
      if (g !== "land") return;
      for (let i = 0; i < 1; i++) {
        const x = (cx + 0.15 + rand(cx, cy, 600 + i) * 0.7) * CELL;
        const y = (cy + 0.15 + rand(cx, cy, 610 + i) * 0.7) * CELL;
        if (plants.every((p) => Math.hypot(p.x - x, p.y - y) > p.r * 0.95 + 4)) {
          flowers.push(
            sprites !== null
              ? sprites.use(`meadow-${sprites.pick("meadow", x, y)}`, 30, `translate(${f1(x)} ${f1(y)})`)
              : `<use href="#flowers-${Math.floor(rand(cx, cy, 620 + i) * VARIANTS)}" x="${f1(x)}" y="${f1(y)}"/>`,
          );
        }
      }
    }),
  );

  // The mice: in bushes at the edge of the land, peeking towards the open ground.
  const edgeBushes = plants
    .map((plant, index) => ({ plant, index }))
    .filter(({ plant }) => plant.kind === "bush" && plant.r >= 15 && plant.open.distance < plant.r + 6 && plant.open.distance > 4)
    .sort((a, b) => rand(a.index, 0, 50) - rand(b.index, 0, 50));
  const landCells = ground.flat().filter((g) => g === "land").length;
  const mice = new Set(edgeBushes.slice(0, Math.min(3, Math.ceil(landCells / 25))).map(({ index }) => index));

  const order = plants.map((plant, index) => ({ plant, index })).sort((a, b) => LAYER[a.plant.kind] - LAYER[b.plant.kind] || a.plant.y - b.plant.y);
  const bodies = order.map(({ plant, index }) => {
    const mouse = mice.has(index)
      ? `<g transform="translate(${f1(plant.x)} ${f1(plant.y)})">${
          skin?.has?.("mouse-out")
            ? drawSpriteMouse(plant.open.dx, plant.open.dy, index * 31 + 7, skin)
            : drawMouse(Math.round(plant.open.dx * 100) / 100, Math.round(plant.open.dy * 100) / 100, index * 31 + 7)
        }</g>`
      : "";
    return mouse + (sprites !== null ? drawSpritePlant(plant, index, sprites) : drawPlant(plant, index));
  });
  return `<g opacity="0.3" filter="url(#softer)" fill="#0f2408">${shadows}</g>${flowers.join("")}${bodies.join("")}`;
}

/**
 * The rocks in the sea: every reef is one whole, rocks of all sizes with the
 * water between them, foam lapping round the bigger ones and a halo of foam
 * on the water, seaweed here and there. Returns the drawing, and the free
 * places of water between the rocks (for the fish).
 */
function drawReefs(
  ground: readonly (readonly Ground[])[],
  sprites: Sprites | null,
): { svg: string; free: { x: number; y: number; room: number }[]; swim: { x: number; y: number; room: number }[] } {
  const rocks = scatterForest(ground, "reef");
  if (rocks.length === 0 && !ground.some((row) => row.includes("water"))) return { svg: "", free: [], swim: [] };
  const halos = rocks
    .map((r) => `<ellipse cx="${f1(r.x)}" cy="${f1(r.y + 1)}" rx="${f1(r.r * 1.25)}" ry="${f1(r.r * 1.15)}"/>`)
    .join("");
  const shadows = rocks
    .map((r) => `<ellipse cx="${f1(r.x + r.r * 0.25)}" cy="${f1(r.y + r.r * 0.35)}" rx="${f1(r.r)}" ry="${f1(r.r * 0.85)}"/>`)
    .join("");
  // Foam swelling and fading round the bigger rocks, each in its own time.
  const foam = rocks
    .filter((r, i) => r.r >= 12 && rand(i, 0, 60) < 0.6)
    .map((r, i) => {
      const seconds = 2.6 + rand(i, 0, 61) * 1.8;
      const begin = (-rand(i, 0, 62) * seconds).toFixed(2);
      const scale = (r.r * 1.15) / 10;
      return (
        `<g transform="translate(${f1(r.x)} ${f1(r.y + 1)})"><g opacity="0">` +
        // (Eased: the ring grows fast at first and slows down, and fades in and out gently.)
        `<animate attributeName="opacity" values="0;0.5;0.25;0" keyTimes="0;0.3;0.65;1" calcMode="spline" keySplines="0.4 0 0.6 1;0.4 0 0.6 1;0.4 0 0.6 1" dur="${seconds.toFixed(2)}s" begin="${begin}s" repeatCount="indefinite"/>` +
        `<animateTransform attributeName="transform" type="scale" values="${(scale * 0.9).toFixed(2)};${(scale * 1.3).toFixed(2)}" calcMode="spline" keyTimes="0;1" keySplines="0.2 0.6 0.4 1" dur="${seconds.toFixed(2)}s" begin="${begin}s" repeatCount="indefinite"/>` +
        `<use href="#foam-${r.variant}"/></g></g>`
      );
    })
    .join("");
  const weeds = rocks
    .filter((r, i) => r.r >= 12 && rand(i, 0, 63) < 0.35)
    .map((r, i) => {
      const a = rand(i, 0, 64) * Math.PI * 2;
      const x = r.x + Math.cos(a) * r.r;
      const y = r.y + Math.sin(a) * r.r;
      return `<g transform="translate(${f1(x)} ${f1(y)})"><g>${sway(2, 3 + rand(i, 0, 65) * 2, rand(i, 0, 66))}<path d="M0 0 q6 -6 2 -14 M3 2 q8 -4 6 -12" stroke="#2f7d4a" stroke-width="2.2" fill="none" stroke-linecap="round" opacity="0.75"/></g></g>`;
    })
    .join("");
  const bodies = [...rocks]
    .sort((a, b) => a.y - b.y)
    .map((rock, i) => (sprites !== null ? drawSpritePlant(rock, i, sprites) : drawPlant(rock, i)))
    .join("");
  // The free water between the rocks, for the fish: the places with the most room in each reef
  // cell, and how much room there is (to the nearest rock, and to the sand or land around the sea).
  const rows = ground.length;
  const columns = ground[0]?.length ?? 0;
  const wet = (x: number, y: number) => x < 0 || y < 0 || x >= columns || y >= rows || ground[y][x] === "reef" || ground[y][x] === "water";
  const shore = (px: number, py: number) => {
    let best = Infinity;
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        if (wet(x, y)) continue;
        const nx = Math.max(x * CELL, Math.min(px, (x + 1) * CELL));
        const ny = Math.max(y * CELL, Math.min(py, (y + 1) * CELL));
        best = Math.min(best, Math.hypot(nx - px, ny - py));
      }
    }
    return best;
  };
  const free: { x: number; y: number; room: number }[] = [];
  const swim: { x: number; y: number; room: number }[] = [];
  // (Not in a single cell of sea, e.g. the goal of a level: only where there is a stretch of open water.)
  const openSea = ground.flat().filter((g) => g === "water").length >= 4;
  ground.forEach((row, cy) =>
    row.forEach((g, cx) => {
      if (g !== "reef" && g !== "water") return;
      let best = { x: 0, y: 0, room: -Infinity };
      for (let i = 0; i < 16; i++) {
        const x = (cx + rand(cx, cy, 700 + i)) * CELL;
        const y = (cy + rand(cx, cy, 720 + i)) * CELL;
        const room = Math.min(shore(x, y), ...rocks.map((r) => Math.hypot(r.x - x, r.y - y) - r.r * 1.05));
        if (room > best.room) best = { x, y, room };
      }
      // Peeking and jumping between the rocks of a reef; swimming (under the surface) wherever there is room.
      if (g === "reef" && best.room > 14) free.push(best);
      if (best.room >= 22 && (g === "reef" || openSea)) swim.push(best);
    }),
  );
  return {
    svg:
      `<g fill="#ffffff" opacity="0.3" filter="url(#soft)">${halos}</g>` +
      `<g fill="#05324a" opacity="0.35" filter="url(#soft)">${shadows}</g>` +
      weeds + foam + bodies,
    free,
    swim,
  };
}

/** Everything that grows, stands and lives on the land and the reefs. */
export function drawScenery(world: World, skin?: Skin): string {
  const ground = groundOf(world);
  const plants: string[] = [];
  const above: string[] = []; // fish, butterflies, the gull's shadow
  const at = (x: number, y: number) => `translate(${x * CELL + CELL / 2} ${y * CELL + CELL / 2})`;
  const sandSides = (x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => ground[y + dy]?.[x + dx] === "sand");

  const sprites = Sprites.of(skin);
  const reefs = drawReefs(ground, sprites);
  plants.push(reefs.svg);
  plants.push(drawForest(ground, sprites, skin));
  // Tufts of grass where the land meets the sand.
  ground.forEach((row, y) =>
    row.forEach((g, x) => {
      if (g !== "land") return;
      const tufts = sandSides(x, y)
        .filter((_, i) => rand(x, y, 6 + i) < 0.6)
        .map(([dx, dy], i) => {
          const tx = dx * 26 + (rand(x, y, 9 + i) - 0.5) * (dx === 0 ? 40 : 4);
          const ty = dy * 26 + 4 + (rand(x, y, 12 + i) - 0.5) * (dy === 0 ? 40 : 4);
          return sprites !== null
            ? `<g transform="translate(${f1(tx)} ${f1(ty)})"><g>${sway(1.2, 2.6 + rand(x, y, 30 + i) * 1.5, rand(x, y, 31 + i))}${sprites.use(`tuft-${sprites.pick("tuft", x * CELL + tx, y * CELL + ty)}`, 24, "translate(0 -8)")}</g></g>`
            : drawTuft(tx, ty, x * 101 + y * 7919 + i);
        })
        .join("");
      if (tufts !== "") plants.push(`<g transform="${at(x, y)}">${tufts}</g>`);
    }),
  );

  // Fish in the free water between the rocks of the reefs;
  // butterflies over the land; one gull.
  const waterCells = ground.flatMap((row, y) => row.map((g, x) => ({ g, x, y }))).filter(({ g }) => g === "reef");
  // (Never in the water where the turtle swims: a fish there could be taken for a thing of the game.)
  const spots = reefs.free;
  const shuffled = [...spots].sort((a, b) => rand(Math.round(a.x), Math.round(a.y), 40) - rand(Math.round(b.x), Math.round(b.y), 40));
  const peeking = Math.min(3, Math.ceil(shuffled.length / 4));
  // The orange fish that peek out swim in under the surface first, and off again after
  // (drawn by the shader, in step with the pictures: data-visit).
  const visits: string[] = [];
  shuffled.slice(0, peeking).forEach(({ x, y }) => {
    const seed = Math.round(x) * 59 + Math.round(y) * 83;
    if (skin?.has?.("fish-peek-01") && (rand(seed, 0, 4) < 0.45 || !skin.has?.("fish-jump-orange-01"))) {
      const cycle = 8 + rand(seed, 0, 2) * 6;
      const offset = -rand(seed, 0, 3) * cycle;
      const inward = rand(seed, 0, 21) * 2 * Math.PI;
      const outward = inward + Math.PI + (rand(seed, 0, 22) - 0.5) * 2;
      visits.push([x / CELL, y / CELL, cycle, offset, inward, outward].map((n) => n.toFixed(3)).join(" "));
    }
    above.push(
      skin?.has?.("fish-out")
        ? drawSpriteFish(x, y, seed, skin)
        : `<g transform="translate(${f1(x)} ${f1(y)}) scale(1.4) translate(${f1(-x)} ${f1(-y)})">${drawPeekingFish(x, y, seed)}</g>`,
    );
  });
  if (visits.length > 0) above.push(`<g data-visit="${visits.join(";")}"/>`);
  // The swimming fish need room for a loop of at least 6 px (away from the rocks, the sand and the land).
  // The shader draws them under the waves (from data-fish); the SVG fish are for where there is no GPU.
  const swimmers = [...reefs.swim]
    .sort((a, b) => rand(Math.round(a.x), Math.round(a.y), 41) - rand(Math.round(b.x), Math.round(b.y), 41))
    .slice(0, 4);
  if (swimmers.length > 0) {
    const seedOf = (x: number, y: number) => Math.round(x) * 31 + Math.round(y) * 17;
    const loops = swimmers.map(({ x, y, room }) => fishLoop(x, y, seedOf(x, y), room).join(" ")).join(";");
    above.unshift(`<g data-fish="${loops}">${swimmers.map(({ x, y, room }) => drawFish(x, y, seedOf(x, y), room)).join("")}</g>`);
  }
  const landCells = ground.flatMap((row, y) => row.map((g, x) => ({ g, x, y }))).filter(({ g }) => g === "land");
  landCells
    .filter(({ x, y }) => rand(x, y, 21) < 0.05)
    .slice(0, 3)
    .forEach(({ x, y }) => above.push(drawButterfly(x * CELL + CELL / 2, y * CELL + CELL / 2, x * 13 + y * 29, skin)));
  if (landCells.length + waterCells.length > 12) above.push(drawGullShadow(world.width * CELL, world.height * CELL, world.width * 7 + world.height, skin));

  // Clipped to the board (the clip is defined by drawTerrain): the gull flies off the edge.
  return `<g pointer-events="none" clip-path="url(#boardClip-${world.width}x${world.height})">${sprites?.defs() ?? ""}${plants.join("")}${above.join("")}</g>`;
}
