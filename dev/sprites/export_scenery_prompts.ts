// Prompts for generating the landscape with GenAI (DESIGN.md, section 11):
// the plants, stones and creatures of src/render/terrain.ts, and the ground
// the WebGL shader draws (src/ui/terrain-gl.ts). Each prompt gets a flat
// directory with a prompt.md and its reference pictures, drawn by the game's
// own vector code (SVG here; dev/sprites/render_pngs.mjs turns them into PNGs).
//
// Usage: node dev/sprites/export_scenery_prompts.ts <output directory>
//
// The pictures of whole boards with the WebGL landscape are screenshots of
// the game (?view=<level>); see the end of this file.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import levelsData from "../../data/levels.json" with { type: "json" };
import { boardDefs, drawColourCell, PALETTE, renderBoard } from "../../src/render/board.ts";
import {
  CELL,
  drawBoulders,
  drawBush,
  drawFern,
  drawGullShadow,
  drawMeadow,
  drawPalm,
  drawReef,
  drawTuft,
  fishHead,
  mouseHead,
} from "../../src/render/terrain.ts";
import type { Colour } from "../../src/world/world.ts";
import { parseMap } from "../../src/world/world.ts";

const out = process.argv[2];
if (!out) throw new Error("Usage: node dev/sprites/export_scenery_prompts.ts <output directory>");

const MAX_IMAGES = 20;

const STYLE = `## The style (the same for every picture of the landscape)

* A children's game (8-14 years) about a small **robot sea turtle** on a tropical island; friendly, warm, calm, a little magical. Nobody is hurt, nothing is destroyed.
* **Seen from straight above** (top-down), like a board game. The board is a grid of **64 x 64** cells; the walls of the mazes are patches of land with plants and stones, the paths are sand, and there is sea. The grid is the format of the game, but the landscape **need not look like squares**: soft coasts, plants that overhang their cell a little, stones in clusters.
* Soft, painted look with clean, readable shapes (a classroom screen, three metres away), like a high-quality mobile game: **rich but not busy**. Light from the **top left**, soft shadows to the bottom right.
* Palette: warm sand #f3e2b8 to #e9cf98, turquoise shallows #3cc4cf to deep #1683b8, lush greens #21521f to #c4e57a, warm grey stones, flowers in white, pink and yellow. Avoid the game's signal colours as large areas: red ${PALETTE.RED}, green ${PALETTE.GREEN}, blue ${PALETTE.BLUE}, yellow ${PALETTE.YELLOW} mean something in the game (coloured cells, boxes).
* Nothing in the scenery may look like a thing of the game the turtle could pick up or bump into on the sand: **no turtles, no hatchlings, no crabs, no boxes, no keys, no lamps** in these pictures.
* **No text, no letters, no numbers.**
* Sprites: PNG with a **transparent background**, square, 512 x 512, centred, the thing filling about 80 % (unless said otherwise). Things that move (swaying leaves, a mouse peeking) come as **separate layers or frames** at exactly the same size and position, so that the game can animate them.
* The reference pictures are rough sketches drawn by the game's code: keep the idea, the proportions and the view, but **make them much more beautiful**.`;

interface Prompt {
  readonly directory: string;
  readonly title: string;
  readonly body: string;
  readonly images: { name: string; svg: string }[];
}

/** A still picture (the animations stopped at their start). */
function still(svg: string): string {
  return svg.replace(/<animate(Transform|Motion)?\b[^>]*\/>/g, "");
}

/** A sprite sketch on a transparent square, the cell (64 x 64) centred. */
function sprite(content: string, size = 512, half = 40, background = ""): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-half} ${-half} ${2 * half} ${2 * half}" width="${size}" height="${size}">` +
    `<defs>${boardDefs().replace(/^<defs>|<\/defs>$/g, "")}</defs>${background}${still(content)}</svg>`
  );
}

const grass = `<rect x="-40" y="-40" width="80" height="80" fill="#5a9a3b"/>`;
const water = `<rect x="-40" y="-40" width="80" height="80" fill="#2fb3cc"/>`;
const sand = `<rect x="-40" y="-40" width="80" height="80" fill="#f3e2b8"/>`;
const pad = (i: number) => String(i + 1).padStart(2, "0");

const prompts: Prompt[] = [];

prompts.push({
  directory: "01-mood-boards",
  title: "Mood paintings of whole levels (the overall look)",
  body: `Whole levels of the game, as it draws them now. \`game-*.png\` are screenshots of the game: the ground is drawn by a WebGL shader (waves that lap up the beach with foam, wet sand, ripples in the sand, grass with gusts of wind running over it), the plants and creatures are vector drawings that sway. \`sketch-*.png\` are the same boards as plain SVG.

Paint **one mood picture per board** in the target style, **keeping every cell where it is**: the sand paths must stay exactly as wide and as long (the children count the steps), the land must still clearly block the way, the sea must still be where it is. Everything else may be freer: the coast, the shapes of the land, plants overhanging a little, stones, flowers, a mouse peeking out of a bush, a fish jumping, butterflies.

These pictures set the look for all the other prompts (light, palette, level of detail).`,
  images: [1, 10, 45, 47, 96].map((id) => {
    const level = levelsData.levels.find((candidate) => candidate.id === id) as unknown as { days: { map: string[] }[] };
    return { name: `sketch-level-${String(id).padStart(3, "0")}`, svg: still(renderBoard(parseMap(level.days[0].map))) };
  }),
});

prompts.push({
  directory: "02-bushes",
  title: "Bushes (6 variants, each in two layers that sway)",
  body: `Round tropical **bushes seen from above**, each filling one cell of land (about 48 px of the 64 px cell): dense glossy leaves, darker underneath, lighter on top, some with small flowers (white, pink, yellow). They block the way of the turtle, so they must read as solid.

For each of the **6 variants** make **two layers** of the same size and position: \`base\` (the dark lower leaves and the soft shadow) and \`canopy\` (the lighter top leaves and flowers). The game moves the canopy a few pixels back and forth over the base, so that the bush sways in the wind.

The sketches show the six variants as the game draws them now.`,
  images: Array.from({ length: 6 }, (_, i) => ({ name: `bush-${pad(i)}`, svg: sprite(drawBush(i * 977 + 13, 1.15)) })),
});

prompts.push({
  directory: "03-palms",
  title: "Palm trees seen from above (4 variants, crown and shadow apart)",
  body: `**Coconut palms seen straight from above**: a star of 7-9 long feathery fronds round a crown with coconuts; the trunk is hidden under the crown. They may overhang their cell a little (about 76 px across for a 64 px cell). Fresh, light greens with a light midrib on every frond.

For each of the **4 variants** make **two pictures** of the same size and position: \`crown\` (the fronds and coconuts) and \`shadow\` (the soft dark shadow of the crown on the ground, offset to the bottom right). The game sways the crown and its shadow together.`,
  images: Array.from({ length: 4 }, (_, i) => ({ name: `palm-${pad(i)}`, svg: sprite(drawPalm(i * 613 + 7, 1.2), 512, 46) })),
});

prompts.push({
  directory: "04-stones",
  title: "Boulders on the land and rocks in the sea (8 variants)",
  body: `Clusters of **two or three stones seen from above**, slightly faceted (a gentle low-poly look: flat facets, lit from the top left), warm grey with patches of moss: \`boulders-01\` to \`-04\`, on grass.

And **rocks in the sea** (a reef the turtle cannot cross): dark wet blue-grey stones with a shine, a ring of white foam around them where the water laps, maybe a strand of seaweed: \`reef-01\` to \`-04\`, on water (the foam ring as a separate layer, so that the game can let it swell and fade).`,
  images: [
    ...Array.from({ length: 4 }, (_, i) => ({ name: `boulders-${pad(i)}`, svg: sprite(drawBoulders(i * 331 + 5, 3), 512, 40, grass) })),
    ...Array.from({ length: 4 }, (_, i) => ({ name: `reef-${pad(i)}`, svg: sprite(drawReef(i * 449 + 3), 512, 40, water) })),
  ],
});

prompts.push({
  directory: "05-ferns-flowers-grass",
  title: "Ferns, flower meadows and tufts of grass",
  body: `Small plants that make the land lush:

* \`fern-*\`: a fern or young agave seen from above, long leaves from one point (3 variants, one cell);
* \`meadow-*\`: a patch of grass with small flowers (white, pink, yellow, violet), loose, for the inside of large areas of land (2 variants, one cell, no hard edge);
* \`tuft-*\`: little tufts of grass growing at the edge of the land into the sand (4 variants, small: about 16 px of a 64 px cell, so make them 128 x 128).

The ferns and tufts sway in the wind: their tips move, their base stays.`,
  images: [
    ...Array.from({ length: 3 }, (_, i) => ({ name: `fern-${pad(i)}`, svg: sprite(drawFern(i * 271 + 9, 1.2), 512, 40, grass) })),
    ...Array.from({ length: 2 }, (_, i) => ({ name: `meadow-${pad(i)}`, svg: sprite(drawMeadow(i * 557 + 1), 512, 40, grass) })),
    ...Array.from({ length: 4 }, (_, i) => ({ name: `tuft-${pad(i)}`, svg: sprite(drawTuft(0, 4, i * 97 + 3), 128, 10, sand) })),
  ],
});

{
  // The mouse behind a bush: hidden, its nose out, its head out, looking about.
  const frames = [
    { name: "hidden", out: 0, turn: 0 },
    { name: "nose", out: 12, turn: 0 },
    { name: "out", out: 20, turn: 0 },
    { name: "look-left", out: 20, turn: -25 },
    { name: "look-right", out: 20, turn: 25 },
  ];
  prompts.push({
    directory: "06-mouse",
    title: "A mouse peeking out from behind a bush (5 frames)",
    body: `A cute little **field mouse seen from above** that hides in a bush and now and then peeks out towards the sand: only its head comes out (big round ears, pink inside, dark shiny eyes, pink nose, whiskers), it looks left and right, and goes back.

Frames, all the same size and position, the mouse peeking **down** (south): \`hidden\`, \`nose\` (the tip of the nose shows), \`out\` (the head is out), \`look-left\`, \`look-right\`. Draw the mouse on its own layer (transparent) and the bush separately, so that the game can put the mouse behind any bush; the sketches show both.`,
    images: frames.map((frame) => ({
      name: `mouse-${frame.name}`,
      svg: sprite(
        `<g transform="translate(0 ${frame.out})"><g transform="rotate(${frame.turn})">${mouseHead(180)}</g></g>` + drawBush(4242, 1.1),
        512,
        44,
        grass + `<rect x="-44" y="24" width="88" height="20" fill="#f3e2b8"/>`,
      ),
    })),
  });
}

{
  const ripple = (r: number) => `<ellipse cx="0" cy="2" rx="${r}" ry="${r * 0.75}" fill="none" stroke="#fff" stroke-width="1.6" opacity="0.8"/>`;
  const body = (colour: string) =>
    `<path d="M0 6 L-4 13 L0 11 L4 13Z" fill="${colour}" stroke="#7a3b12" stroke-width="0.6"/>` +
    `<path d="M-4.5 -1 L-9 3 L-4 3Z M4.5 -1 L9 3 L4 3Z" fill="${colour}" opacity="0.85"/>` +
    `<ellipse rx="4.8" ry="9" fill="${colour}" stroke="#7a3b12" stroke-width="0.8"/>` +
    `<circle cx="-2.6" cy="-5" r="1.1" fill="#111"/><circle cx="2.6" cy="-5" r="1.1" fill="#111"/>`;
  const head = (scale: number, turn: number) =>
    `<g transform="scale(${scale}) rotate(${turn})"><ellipse cx="0" cy="3" rx="8" ry="4" fill="#fff" opacity="0.55"/>${fishHead("#ff8c42")}</g>`;
  prompts.push({
    directory: "07-fish",
    title: "Fish that look out of the water and jump (frames)",
    body: `Small, round, friendly **tropical fish seen from above** (orange, yellow, coral; big eyes), which live by the rocks in the sea and **look out of the water** now and then:

* **peeking** (\`peek-*\`): rings spread on the water, the head comes up (we see the top of the head, the two eyes and the mouth), it looks left and right, and dips back: \`peek-01-rings\`, \`peek-02-rising\`, \`peek-03-out\`, \`peek-04-look-left\`, \`peek-05-look-right\`;
* **jumping** (\`jump-*\`): the fish leaps out in a short arc: \`jump-01-leaving\` (a splash and the head), \`jump-02-top\` (the whole fish in the air, a little larger as it is nearer, its shadow on the water below), \`jump-03-diving\` (the tail and a splash);
* \`splash\`: a small splash with drops, and \`ripples\`: rings on the water (as separate layers).

All frames the same size (256 x 256 is enough), the fish pointing **up**, on a transparent background (the sketches show water behind them).`,
    images: [
      { name: "peek-01-rings", svg: sprite(ripple(6) + ripple(11), 256, 20, water) },
      { name: "peek-02-rising", svg: sprite(ripple(8) + head(0.55, 0), 256, 20, water) },
      { name: "peek-03-out", svg: sprite(ripple(12) + head(1, 0), 256, 20, water) },
      { name: "peek-04-look-left", svg: sprite(ripple(14) + head(1, -25), 256, 20, water) },
      { name: "peek-05-look-right", svg: sprite(ripple(15) + head(1, 25), 256, 20, water) },
      { name: "jump-01-leaving", svg: sprite(ripple(7) + `<g transform="translate(0 6) scale(0.8)">${body("#ffd23f")}</g>`, 256, 20, water) },
      { name: "jump-02-top", svg: sprite(`<ellipse cx="3" cy="6" rx="3" ry="8" fill="#05324a" opacity="0.3"/><g transform="translate(-2 -4) scale(1.35)">${body("#ffd23f")}</g>`, 256, 20, water) },
      { name: "jump-03-diving", svg: sprite(ripple(6) + `<g transform="translate(0 -6) scale(0.8)">${body("#ffd23f")}</g>`, 256, 20, water) },
    ],
  });
}

{
  const butterfly = (light: string, dark: string, open: number) => {
    const wing = (s: number) =>
      `<g transform="scale(${open} 1)"><path d="M0 0 C${6 * s} -9 ${11 * s} -5 ${8 * s} 0 C${10 * s} 4 ${5 * s} 7 0 1Z" fill="${light}" stroke="${dark}" stroke-width="0.8"/></g>`;
    return `<g transform="rotate(0) scale(1.6)">${wing(1)}${wing(-1)}<ellipse rx="1.1" ry="3.5" fill="#3a2a1a"/></g>`;
  };
  const colours: [string, string, string][] = [["orange", "#ffb703", "#fb8500"], ["sky", "#8ecae6", "#219ebc"], ["pink", "#ffafcc", "#cd5d91"], ["white", "#ffffff", "#bdbdbd"]];
  prompts.push({
    directory: "08-butterflies-gull",
    title: "Butterflies (3 frames each) and the shadow of a gull",
    body: `**Butterflies seen from above** that flutter over the land in loops: 4 colours (orange, sky blue, pink, white), each in **3 frames** of the wing beat: \`open\`, \`half\`, \`closed\` (wings up, seen edge-on). Small: about 20 px on the board, so make them 128 x 128, simple and bright. Head up.

And \`gull-shadow\`: the soft, blurred shadow of a seagull gliding over the island (wings spread, seen from above, dark and translucent), 512 x 512, pointing up; the game lets it glide across the board now and then.`,
    images: [
      ...colours.flatMap(([name, light, dark]) =>
        [["open", 1], ["half", 0.55], ["closed", 0.18]].map(([frame, open]) => ({
          name: `butterfly-${name}-${frame}`,
          svg: sprite(butterfly(light, dark, open as number), 128, 20),
        })),
      ),
      { name: "gull-shadow", svg: sprite(`<g transform="rotate(-90) scale(1.1)">${drawGullShadow(0, 0, 1).replace(/<animate(Transform|Motion)?\b[^>]*\/>/g, "").replace('opacity="0.16"', 'opacity="0.5"')}</g>`, 512, 40) },
    ],
  });
}

prompts.push({
  directory: "09-ground-textures",
  title: "Seamless ground textures for the shader",
  body: `Textures that **tile seamlessly** (any edge fits any other), 512 x 512, seen from straight above, which the WebGL shader will lay over its own colours (\`game-*.png\` in 01-mood-boards show the ground as it is drawn now):

* \`sand\`: fine warm beach sand with soft wind ripples and a very few tiny shells and pebbles (sparse!);
* \`wet-sand\`: darker, smoother sand where the waves come up, with a glossy sheen;
* \`grass\`: short dense tropical grass and clover, a little uneven, no flowers;
* \`shallows\`: the sandy bottom seen through clear turquoise water, with caustics (bright net of light);
* \`foam\`: white sea foam with bubbles and lacy holes, on transparent, as a strip 1024 x 256 that tiles left to right.

One cell of the board (64 px) is about one eighth of a texture: the grain must be fine.`,
  // The references are crops of the game's screenshots (sand-now.png,
  // grass-now.png, shallows-now.png), added by hand: see the end of this file.
  images: [],
});

prompts.push({
  directory: "10-coloured-floor",
  title: "Coloured floor tiles (red, green, blue, yellow)",
  body: `The **coloured cells** of the board: the turtle reads their colour (\`HERE\`, \`COLOUR\`), paints them (\`PAINT\`), sorts boxes onto them and follows them as lines. Make them **tiles of painted stone set into the sand**, seen from above, one cell (64 px; 512 x 512 here), slightly rounded, with a little relief and wear, in exactly these colours: red ${PALETTE.RED}, green ${PALETTE.GREEN}, blue ${PALETTE.BLUE}, yellow ${PALETTE.YELLOW}.

Keep the **symbol** of each colour (red ●, green ▲, blue ■, yellow ★) in white in the top right corner, and faintly and large in the middle, for colour-blind players. Transparent around the tile (the sand is drawn by the game).`,
  images: (["RED", "GREEN", "BLUE", "YELLOW"] as Colour[]).map((colour) => ({
    name: `floor-${colour.toLowerCase()}`,
    svg: sprite(`<g transform="translate(${-CELL / 2} ${-CELL / 2})">${drawColourCell(colour, 0, 0)}</g>`, 512, 34, sand),
  })),
});

for (const prompt of prompts) {
  if (prompt.images.length > MAX_IMAGES) throw new Error(`${prompt.directory}: more than ${MAX_IMAGES} pictures`);
  const dir = join(out, prompt.directory);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const list = prompt.images.map((image) => `* \`${image.name}.png\``).join("\n");
  writeFileSync(
    join(dir, "prompt.md"),
    `# ${prompt.title}\n\n${prompt.body}\n\n${STYLE}\n\n## The reference pictures in this directory\n\n${list}\n`,
  );
  for (const image of prompt.images) writeFileSync(join(dir, `${image.name}.svg`), image.svg);
}
console.log(`Wrote ${prompts.length} prompts with ${prompts.reduce((n, p) => n + p.images.length, 0)} pictures to ${out}`);
// The screenshots of the game for 01-mood-boards (with the dev server running):
//   google-chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader \
//     --enable-unsafe-webgpu --window-size=1600,1100 --virtual-time-budget=5000 --screenshot=game-level-047.png "http://localhost:5173/?view=47"
// trimmed with ImageMagick (convert ... -fuzz 2% -trim), and for 09-ground-textures
// crops of them: sand from level 96, grass from level 47, the shallows from level 1.
