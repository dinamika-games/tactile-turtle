// The landscape under the board, drawn on the GPU (DESIGN.md, section 11):
// the sea with swells, crests, caustics and glints; waves that lap up the
// beach and leave it wet, with foam at their front; sand with ripples and
// grain; and grass on the land, with gusts of wind running over it.
//
// The board is SVG (src/render/board.ts). It marks the place of the ground
// with a rect (data-terrain, with the map in data-map) and draws its own SVG
// ground (data-terrain-fallback). This layer is a canvas under the stage; on
// every frame it finds that rect, lies exactly under it and draws the ground
// there, and hides the SVG ground (body.gl-terrain).
//
// As in Bird Dog (src/engine/gpu/), the shader comes in two languages: WGSL
// for WebGPU where the browser has it, else GLSL ES 3.00 for WebGL2. Keep the
// two the same. Without either, the SVG ground stays. ?renderer=webgl2 or
// ?renderer=svg chooses a lesser one.

import { decodeGround, terrainFields } from "../render/terrain.ts";

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 size;
out vec2 p;
void main() {
  p = corner * size;
  gl_Position = vec4(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D field;
uniform sampler2D sandTexture;     // the generated textures (assets/textures/), repeated
uniform sampler2D wetTexture;      // (mirrored: they are not quite seamless)
uniform sampler2D grassTexture;
uniform sampler2D shallowsTexture; // (mirrored)
uniform vec2 size;   // the board, in cells
uniform float time;  // seconds
in vec2 p;           // the position, in cells (y down)
out vec4 colour;

float hash(vec2 q) {
  q = fract(q * vec2(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

float noise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = fract(q);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 q) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(q);
    q = q * 2.03 + vec2(17.0, 9.0);
    amplitude *= 0.5;
  }
  return value;
}

vec4 at(vec2 q) { return texture(field, q / size); }

// The fish swimming under the surface (their loops from the board's data-fish), seen from above:
// a teardrop body with stripes, both eyes on top, a fin on each side, and the tail fin, which
// stands upright in the water, seen edge on as a thin blade swinging from side to side.
uniform int fishCount;
uniform vec4 fishPath[6];  // the middle of the loop and its radii, in cells
uniform vec4 fishLook[6];  // seconds per round, the start angle, the direction, the colour
uniform int visitCount;
uniform vec4 visitA[4];
uniform vec4 visitB[4];
uniform float smil;        // the clock of the board's pictures (SVG), in seconds

const vec3 FISH_BODY[5] = vec3[5](vec3(1.0, 0.55, 0.26), vec3(1.0, 0.79, 0.24), vec3(0.23, 0.56, 0.9), vec3(0.77, 0.35, 0.84), vec3(0.36, 0.77, 0.35));
const vec3 FISH_STRIPE[5] = vec3[5](vec3(1.0, 0.89, 0.75), vec3(1.0, 0.96, 0.76), vec3(0.8, 0.91, 1.0), vec3(0.96, 0.82, 0.98), vec3(0.86, 0.97, 0.78));

// One fish at pos, heading ahead, L cells long, seen as much as alpha (0 to 1).
vec3 oneFish(vec3 sea, vec2 p, vec2 pos, vec2 ahead, float L, int k, float beat, float alpha, float px) {
  vec2 side = vec2(-ahead.y, ahead.x);
  // Its shadow on the bottom (the light from the top left).
  vec2 qs = p - pos - vec2(0.07, 0.1) * (L / 0.36);
  float shade = 1.0 - smoothstep(0.8, 1.2, length(vec2(dot(qs, ahead) / (0.4 * L), dot(qs, side) / (0.16 * L))));
  sea *= 1.0 - 0.22 * shade * alpha;
  vec2 q = p - pos;
  float u = dot(q, ahead) / L;
  float v = dot(q, side) / L + 0.04 * sin(beat) * (0.2 - u);
  float e = 1.2 * px / L;
  float x = (u - 0.1) / 0.33;
  float hw = 0.15 * sqrt(max(0.0, 1.0 - x * x)) * (1.0 + 0.3 * x);
  float body = (1.0 - smoothstep(-e, e, abs(v) - hw)) * step(abs(x), 1.0);
  float wag = 0.5 * sin(beat);
  vec2 blade = vec2(-cos(wag), sin(wag));
  vec2 rel = vec2(u, v) - vec2(-0.2, 0.0);
  float tail = 1.0 - smoothstep(0.022 - e, 0.022 + e, length(rel - blade * clamp(dot(rel, blade), 0.0, 0.25)));
  float fin = 1.0 - smoothstep(0.85, 1.15, length(vec2(u - 0.08, abs(v) - 0.17 - 0.02 * sin(beat * 0.5)) / vec2(0.075, 0.04)));
  vec3 colour = FISH_BODY[k];
  vec3 light = FISH_STRIPE[k];
  float stripes = smoothstep(0.55, 0.8, sin(u * 28.0 + 1.0)) * step(-0.15, u) * step(u, 0.3);
  vec3 fish = mix(colour, light, stripes * 0.8);
  fish = mix(fish, colour * 0.55, smoothstep(hw * 0.6, hw, abs(v)) * 0.5);
  fish = mix(fish, colour * 0.55, (1.0 - smoothstep(0.0, 0.015, abs(v))) * step(-0.2, u) * step(u, 0.28) * 0.5);
  vec2 eye = vec2(u - 0.33, abs(v) - 0.075);
  fish = mix(fish, vec3(1.0), 1.0 - smoothstep(0.035 - e, 0.035 + e, length(eye)));
  fish = mix(fish, vec3(0.05), 1.0 - smoothstep(0.018 - e, 0.018 + e, length(eye - vec2(0.012, 0.0))));
  // Under the surface: a little of the water's colour over the fish.
  sea = mix(sea, mix(mix(colour, light, 0.3), sea, 0.35), max(tail, fin) * (1.0 - body) * 0.9 * alpha);
  return mix(sea, mix(fish, sea, 0.22), body * alpha);
}

vec3 fishes(vec3 sea, vec2 p, float t, float px) {
  for (int i = 0; i < 6; i++) {
    if (i >= fishCount) break;
    vec4 a = fishPath[i];
    vec4 b = fishLook[i];
    float angle = b.y + b.z * 6.2832 * t / b.x;
    vec2 pos = a.xy + vec2(a.z * cos(angle), a.w * sin(angle));
    vec2 ahead = normalize(b.z * vec2(-a.z * sin(angle), a.w * cos(angle)));
    sea = oneFish(sea, p, pos, ahead, 0.36, clamp(int(b.w), 0, 4), t * 13.0 + b.y * 7.0, 1.0, px);
  }
  // The fish that come to peek out of the water (the board's data-visit, in step with its pictures,
  // whose clock is smil): they swim in under the surface, fade as the rings of the peek begin, and
  // after the peek swim off again.
  for (int i = 0; i < 4; i++) {
    if (i >= visitCount) break;
    vec4 a = visitA[i];  // the spot, the seconds of the cycle, the begin of the cycle
    vec4 b = visitB[i];  // where it comes from and where it goes (angles)
    float local = mod(smil - a.w, a.z);
    vec2 inward = vec2(cos(b.x), sin(b.x));
    vec2 outward = vec2(cos(b.y), sin(b.y));
    vec2 pos;
    vec2 ahead;
    float alpha;
    if (local < 1.6) {
      float k = smoothstep(0.0, 1.5, local);
      pos = a.xy + inward * 0.9 * (1.0 - k) + vec2(-inward.y, inward.x) * 0.15 * sin(k * 3.1416);
      ahead = -inward;
      alpha = smoothstep(0.0, 0.4, local) * (1.0 - smoothstep(1.2, 1.6, local));
    } else if (local > 5.4 && local < 7.4) {
      float k = smoothstep(5.4, 7.3, local);
      pos = a.xy + outward * 0.9 * k + vec2(-outward.y, outward.x) * 0.15 * sin(k * 3.1416);
      ahead = outward;
      alpha = smoothstep(5.4, 5.8, local) * (1.0 - smoothstep(6.9, 7.4, local));
    } else {
      continue;
    }
    sea = oneFish(sea, p, pos, ahead, 0.2, 0, smil * 15.0 + b.x * 5.0, alpha, px);
  }
  return sea;
}

void main() {
  vec4 f = at(p);
  float t = time;
  float n1 = fbm(p * 1.6);
  float water = f.r + (n1 - 0.5) * 0.16;
  float land = f.g + (fbm(p * 2.2 + vec2(7.1, 3.3)) - 0.5) * 0.22;
  float depth = f.b;
  vec2 wind = normalize(vec2(0.6, 0.8));
  vec2 across = vec2(-wind.y, wind.x);

  // --- The sand: the texture, with large patches a little lighter and darker.
  float dunes = fbm(p * 0.35);
  vec3 sand = texture(sandTexture, p / 4.0).rgb * (0.94 + 0.12 * smoothstep(0.3, 0.7, dunes));

  // The wet sand along the water, and the shadow of the turf (light from the top left).
  vec3 wetSand = texture(wetTexture, p / 3.0).rgb * 0.95;
  sand = mix(sand, wetSand, smoothstep(0.28, 0.47, water) * 0.85);
  float turfShadow = at(p - vec2(0.09, 0.12)).g;
  sand *= 1.0 - 0.3 * smoothstep(0.35, 0.65, turfShadow);
  vec3 col = sand;

  // --- The sea.
  float aw = fwidth(water) + 1e-4;
  // The waves come up the beach and go back, a little out of step along the coast.
  float along = noise(p * 0.7) * 6.283;
  float swash = 0.5 + 0.5 * sin(t * 0.85 - along);
  float reach = 0.5 - 0.2 * swash * swash;
  float film = smoothstep(reach - aw, reach + aw, water);
  float into = smoothstep(0.5, 0.95, water);
  // The water near a reef is as shallow as the reef (the cells where the turtle swims among the rocks
  // must not look deeper than the rocks around them); only open water far from any reef is deep.
  float nearReef = smoothstep(0.02, 0.3, f.a);
  float deep = smoothstep(0.6, 0.98, depth) * (1.0 - nearReef);
  vec3 sea = mix(vec3(0.22, 0.76, 0.78), vec3(0.08, 0.55, 0.76), into * (1.0 - nearReef * 0.7));
  sea = mix(sea, vec3(0.03, 0.33, 0.60), deep);
  // The reefs: rocky shallows, lighter water over sand with dark rocks under the surface.
  float shelf = smoothstep(0.25, 0.7, f.a);
  float sunken = smoothstep(0.52, 0.68, fbm(p * 2.6 + 5.0));
  vec3 shallows = mix(vec3(0.30, 0.78, 0.74), vec3(0.10, 0.36, 0.42), sunken * 0.8);
  sea = mix(sea, vec3(0.30, 0.78, 0.74), nearReef * 0.5);
  sea = mix(sea, shallows, shelf * 0.75);
  // Swells: large, slow, lighter and darker water drifting with the wind.
  vec2 drift = p - wind * t * 0.22;
  sea *= 0.9 + 0.2 * fbm(drift * 0.55 + t * 0.03);
  // Caustics on the bottom, in the shallows: two copies of the texture drifting apart.
  float c1 = dot(texture(shallowsTexture, p / 3.0 + vec2(t * 0.020, t * 0.013)).rgb, vec3(0.333));
  float c2 = dot(texture(shallowsTexture, p / 2.3 - vec2(t * 0.017, -t * 0.021) + 0.37).rgb, vec3(0.333));
  sea += vec3(0.9, 1.0, 1.0) * smoothstep(0.74, 0.95, min(c1, c2)) * 0.4 * (1.0 - deep * 0.7);
  // The fish, under the crests, the lines of waves and the glints below.
  sea = fishes(sea, p, t, fwidth(p.x));
  // Crests: short streaks across the wind, which come and go.
  vec2 q = vec2(dot(drift, across), dot(drift, wind));
  float lines = sin(q.y * 5.0 + fbm(drift * 0.8) * 5.0 + t * 1.3);
  float breakup = noise(vec2(q.x * 1.4, q.y * 2.2) + t * 0.2);
  float crests = smoothstep(0.78, 0.97, lines) * smoothstep(0.38, 0.72, breakup);
  sea = mix(sea, vec3(0.94, 0.99, 1.0), crests * (0.8 + 0.2 * shelf) * into);
  // Lines of waves running in to the coast.
  float rings = fract(depth * 4.0 + t * 0.16 + n1 * 0.4);
  float ring = smoothstep(0.0, 0.025, rings) * (1.0 - smoothstep(0.04, 0.16, rings)) * (0.45 + 0.55 * noise(p * 4.0 + t * 0.3));
  sea = mix(sea, vec3(1.0), ring * 0.75 * (1.0 - deep * 0.5) * smoothstep(0.5, 0.62, water));
  // Glints of the sun.
  vec2 cell = floor(p * 9.0);
  // (Each glint fades in and out smoothly, at its own pace.)
  float h = hash(cell);
  float sparkle = step(0.975, h) * pow(max(0.0, sin(t * (0.8 + h) + h * 40.0)), 10.0);
  sea += sparkle * (1.0 - smoothstep(0.0, 0.4, length(fract(p * 9.0) - 0.5))) * 0.8 * into;

  // The thin film of a wave on the sand, then the sea itself.
  vec3 filmColour = mix(sand * 0.85, vec3(0.30, 0.78, 0.80), 0.45);
  vec3 wet = mix(filmColour, sea, smoothstep(0.5 - aw, 0.5 + aw + 0.04, water));
  col = mix(col, wet, film);
  // Foam at the front of the wave, and bubbles behind it.
  float front = abs(water - reach);
  float foam = (1.0 - smoothstep(0.0, 0.05 + aw, front)) * (0.6 + 0.4 * noise(p * 8.0 + t * 0.5));
  float bubbles = smoothstep(0.62, 0.8, noise(p * 16.0 + vec2(t * 0.4, 0.0))) * smoothstep(reach, reach + 0.04, water) * (1.0 - smoothstep(reach + 0.05, reach + 0.17, water));
  col = mix(col, vec3(1.0), clamp(foam * 0.95 + bubbles * 0.7, 0.0, 1.0));

  // --- The land: grass, gusts of wind running over it, lit from the top left.
  float al = fwidth(land) + 1e-4;
  float isLand = smoothstep(0.5 - al, 0.5 + al, land);
  vec3 grass = texture(grassTexture, p / 2.5).rgb * (0.85 + 0.25 * fbm(p * 0.4 + 3.0));
  float gust = fbm(vec2(dot(p, across) * 0.9, dot(p, wind) * 2.2) - vec2(0.0, t * 0.7));
  grass *= 0.88 + 0.22 * gust;
  float lit = at(p + vec2(0.07, 0.09)).g - at(p - vec2(0.07, 0.09)).g;
  grass *= 1.0 + clamp(lit * 1.6, -0.35, 0.3);
  grass = mix(grass * 0.72, grass, smoothstep(0.5, 0.6, land)); // the edge of the turf, darker
  // Foam where the sea meets the land.
  float rock = smoothstep(0.3, 0.5, land) * (1.0 - isLand) * step(0.5, water);
  col = mix(col, vec3(1.0), rock * (0.5 + 0.5 * noise(p * 9.0 - t)) * 0.8);
  col = mix(col, grass, isLand);

  colour = vec4(col, 1.0);
}`;

const WGSL = /* wgsl */ `
struct Frame {
  size: vec2f, time: f32, fishCount: f32,
  smil: f32, visitCount: f32, pad0: f32, pad1: f32,
  fishPath: array<vec4f, 6>, fishLook: array<vec4f, 6>,
  visitA: array<vec4f, 4>, visitB: array<vec4f, 4>,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var fieldSampler: sampler;
@group(0) @binding(3) var sandTexture: texture_2d<f32>;
@group(0) @binding(4) var wetTexture: texture_2d<f32>;
@group(0) @binding(5) var grassTexture: texture_2d<f32>;
@group(0) @binding(6) var shallowsTexture: texture_2d<f32>;
@group(0) @binding(7) var repeatSampler: sampler;
@group(0) @binding(8) var mirrorSampler: sampler;

struct Varyings { @builtin(position) position: vec4f, @location(0) p: vec2f };

@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> Varyings {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u));
  var out: Varyings;
  out.p = corner * frame.size;
  out.position = vec4f(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0);
  return out;
}

fn hash(q0: vec2f) -> f32 {
  var q = fract(q0 * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn noise(q: vec2f) -> f32 {
  let i = floor(q);
  let f = fract(q);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

fn fbm(q0: vec2f) -> f32 {
  var q = q0;
  var value = 0.0;
  var amplitude = 0.5;
  for (var i = 0; i < 4; i++) {
    value += amplitude * noise(q);
    q = q * 2.03 + vec2f(17.0, 9.0);
    amplitude *= 0.5;
  }
  return value;
}

fn at(q: vec2f) -> vec4f { return textureSample(field, fieldSampler, q / frame.size); }

fn oneFish(sea0: vec3f, p: vec2f, pos: vec2f, ahead: vec2f, L: f32, k: i32, beat: f32, alpha: f32, px: f32) -> vec3f {
  var bodies = array<vec3f, 5>(vec3f(1.0, 0.55, 0.26), vec3f(1.0, 0.79, 0.24), vec3f(0.23, 0.56, 0.9), vec3f(0.77, 0.35, 0.84), vec3f(0.36, 0.77, 0.35));
  var stripesOf = array<vec3f, 5>(vec3f(1.0, 0.89, 0.75), vec3f(1.0, 0.96, 0.76), vec3f(0.8, 0.91, 1.0), vec3f(0.96, 0.82, 0.98), vec3f(0.86, 0.97, 0.78));
  var sea = sea0;
  let side = vec2f(-ahead.y, ahead.x);
  let qs = p - pos - vec2f(0.07, 0.1) * (L / 0.36);
  let shade = 1.0 - smoothstep(0.8, 1.2, length(vec2f(dot(qs, ahead) / (0.4 * L), dot(qs, side) / (0.16 * L))));
  sea *= 1.0 - 0.22 * shade * alpha;
  let q = p - pos;
  let u = dot(q, ahead) / L;
  let v = dot(q, side) / L + 0.04 * sin(beat) * (0.2 - u);
  let e = 1.2 * px / L;
  let x = (u - 0.1) / 0.33;
  let hw = 0.15 * sqrt(max(0.0, 1.0 - x * x)) * (1.0 + 0.3 * x);
  let body = (1.0 - smoothstep(-e, e, abs(v) - hw)) * step(abs(x), 1.0);
  let wag = 0.5 * sin(beat);
  let blade = vec2f(-cos(wag), sin(wag));
  let rel = vec2f(u, v) - vec2f(-0.2, 0.0);
  let tail = 1.0 - smoothstep(0.022 - e, 0.022 + e, length(rel - blade * clamp(dot(rel, blade), 0.0, 0.25)));
  let fin = 1.0 - smoothstep(0.85, 1.15, length(vec2f(u - 0.08, abs(v) - 0.17 - 0.02 * sin(beat * 0.5)) / vec2f(0.075, 0.04)));
  let colour = bodies[k];
  let light = stripesOf[k];
  let stripes = smoothstep(0.55, 0.8, sin(u * 28.0 + 1.0)) * step(-0.15, u) * step(u, 0.3);
  var fish = mix(colour, light, stripes * 0.8);
  fish = mix(fish, colour * 0.55, smoothstep(hw * 0.6, hw, abs(v)) * 0.5);
  fish = mix(fish, colour * 0.55, (1.0 - smoothstep(0.0, 0.015, abs(v))) * step(-0.2, u) * step(u, 0.28) * 0.5);
  let eye = vec2f(u - 0.33, abs(v) - 0.075);
  fish = mix(fish, vec3f(1.0), 1.0 - smoothstep(0.035 - e, 0.035 + e, length(eye)));
  fish = mix(fish, vec3f(0.05), 1.0 - smoothstep(0.018 - e, 0.018 + e, length(eye - vec2f(0.012, 0.0))));
  sea = mix(sea, mix(mix(colour, light, 0.3), sea, 0.35), max(tail, fin) * (1.0 - body) * 0.9 * alpha);
  return mix(sea, mix(fish, sea, 0.22), body * alpha);
}

fn fishes(sea0: vec3f, p: vec2f, t: f32, px: f32) -> vec3f {
  var sea = sea0;
  let count = i32(frame.fishCount);
  for (var i = 0; i < 6; i++) {
    if (i >= count) { break; }
    let a = frame.fishPath[i];
    let b = frame.fishLook[i];
    let angle = b.y + b.z * 6.2832 * t / b.x;
    let pos = a.xy + vec2f(a.z * cos(angle), a.w * sin(angle));
    let ahead = normalize(b.z * vec2f(-a.z * sin(angle), a.w * cos(angle)));
    sea = oneFish(sea, p, pos, ahead, 0.36, clamp(i32(b.w), 0, 4), t * 13.0 + b.y * 7.0, 1.0, px);
  }
  let visits = i32(frame.visitCount);
  for (var i = 0; i < 4; i++) {
    if (i >= visits) { break; }
    let a = frame.visitA[i];
    let b = frame.visitB[i];
    let local = (frame.smil - a.w) - a.z * floor((frame.smil - a.w) / a.z);
    let inward = vec2f(cos(b.x), sin(b.x));
    let outward = vec2f(cos(b.y), sin(b.y));
    var pos = a.xy;
    var ahead = outward;
    var alpha = 0.0;
    if (local < 1.6) {
      let k = smoothstep(0.0, 1.5, local);
      pos = a.xy + inward * 0.9 * (1.0 - k) + vec2f(-inward.y, inward.x) * 0.15 * sin(k * 3.1416);
      ahead = -inward;
      alpha = smoothstep(0.0, 0.4, local) * (1.0 - smoothstep(1.2, 1.6, local));
    } else if (local > 5.4 && local < 7.4) {
      let k = smoothstep(5.4, 7.3, local);
      pos = a.xy + outward * 0.9 * k + vec2f(-outward.y, outward.x) * 0.15 * sin(k * 3.1416);
      ahead = outward;
      alpha = smoothstep(5.4, 5.8, local) * (1.0 - smoothstep(6.9, 7.4, local));
    } else {
      continue;
    }
    sea = oneFish(sea, p, pos, ahead, 0.2, 0, frame.smil * 15.0 + b.x * 5.0, alpha, px);
  }
  return sea;
}

@fragment fn fragmentMain(v: Varyings) -> @location(0) vec4f {
  let p = v.p;
  // Every sample first, in uniform control flow.
  let f = at(p);
  let turfShadow = at(p - vec2f(0.09, 0.12)).g;
  let lit = at(p + vec2f(0.07, 0.09)).g - at(p - vec2f(0.07, 0.09)).g;
  let t = frame.time;
  let sandSample = textureSample(sandTexture, repeatSampler, p / 4.0).rgb;
  let wetSample = textureSample(wetTexture, mirrorSampler, p / 3.0).rgb;
  let grassSample = textureSample(grassTexture, repeatSampler, p / 2.5).rgb;
  let c1 = dot(textureSample(shallowsTexture, mirrorSampler, p / 3.0 + vec2f(t * 0.020, t * 0.013)).rgb, vec3f(0.333));
  let c2 = dot(textureSample(shallowsTexture, mirrorSampler, p / 2.3 - vec2f(t * 0.017, -t * 0.021) + 0.37).rgb, vec3f(0.333));
  let n1 = fbm(p * 1.6);
  let water = f.r + (n1 - 0.5) * 0.16;
  let land = f.g + (fbm(p * 2.2 + vec2f(7.1, 3.3)) - 0.5) * 0.22;
  let depth = f.b;
  let wind = normalize(vec2f(0.6, 0.8));
  let across = vec2f(-wind.y, wind.x);
  let aw = fwidth(water) + 1e-4;
  let px = fwidth(p.x);
  let al = fwidth(land) + 1e-4;

  // The sand.
  let dunes = fbm(p * 0.35);
  var sand = sandSample * (0.94 + 0.12 * smoothstep(0.3, 0.7, dunes));
  sand = mix(sand, wetSample * 0.95, smoothstep(0.28, 0.47, water) * 0.85);
  sand *= 1.0 - 0.3 * smoothstep(0.35, 0.65, turfShadow);
  var col = sand;

  // The sea.
  let along = noise(p * 0.7) * 6.283;
  let swash = 0.5 + 0.5 * sin(t * 0.85 - along);
  let reach = 0.5 - 0.2 * swash * swash;
  let film = smoothstep(reach - aw, reach + aw, water);
  let into = smoothstep(0.5, 0.95, water);
  let nearReef = smoothstep(0.02, 0.3, f.a);
  let deep = smoothstep(0.6, 0.98, depth) * (1.0 - nearReef);
  var sea = mix(vec3f(0.22, 0.76, 0.78), vec3f(0.08, 0.55, 0.76), into * (1.0 - nearReef * 0.7));
  sea = mix(sea, vec3f(0.03, 0.33, 0.60), deep);
  let shelf = smoothstep(0.25, 0.7, f.a);
  let sunken = smoothstep(0.52, 0.68, fbm(p * 2.6 + 5.0));
  let shallows = mix(vec3f(0.30, 0.78, 0.74), vec3f(0.10, 0.36, 0.42), sunken * 0.8);
  sea = mix(sea, vec3f(0.30, 0.78, 0.74), nearReef * 0.5);
  sea = mix(sea, shallows, shelf * 0.75);
  let drift = p - wind * t * 0.22;
  sea *= 0.9 + 0.2 * fbm(drift * 0.55 + t * 0.03);
  sea += vec3f(0.9, 1.0, 1.0) * smoothstep(0.74, 0.95, min(c1, c2)) * 0.4 * (1.0 - deep * 0.7);
  sea = fishes(sea, p, t, px);
  let q = vec2f(dot(drift, across), dot(drift, wind));
  let lines = sin(q.y * 5.0 + fbm(drift * 0.8) * 5.0 + t * 1.3);
  let breakup = noise(vec2f(q.x * 1.4, q.y * 2.2) + t * 0.2);
  let crests = smoothstep(0.78, 0.97, lines) * smoothstep(0.38, 0.72, breakup);
  sea = mix(sea, vec3f(0.94, 0.99, 1.0), crests * (0.8 + 0.2 * shelf) * into);
  let rings = fract(depth * 4.0 + t * 0.16 + n1 * 0.4);
  let ring = smoothstep(0.0, 0.025, rings) * (1.0 - smoothstep(0.04, 0.16, rings)) * (0.45 + 0.55 * noise(p * 4.0 + t * 0.3));
  sea = mix(sea, vec3f(1.0), ring * 0.75 * (1.0 - deep * 0.5) * smoothstep(0.5, 0.62, water));
  let cell = floor(p * 9.0);
  let h = hash(cell);
  let sparkle = step(0.975, h) * pow(max(0.0, sin(t * (0.8 + h) + h * 40.0)), 10.0);
  sea += vec3f(sparkle * (1.0 - smoothstep(0.0, 0.4, length(fract(p * 9.0) - 0.5))) * 0.8 * into);

  let filmColour = mix(sand * 0.85, vec3f(0.30, 0.78, 0.80), 0.45);
  let wet = mix(filmColour, sea, smoothstep(0.5 - aw, 0.5 + aw + 0.04, water));
  col = mix(col, wet, film);
  let front = abs(water - reach);
  let foam = (1.0 - smoothstep(0.0, 0.05 + aw, front)) * (0.6 + 0.4 * noise(p * 8.0 + t * 0.5));
  let bubbles = smoothstep(0.62, 0.8, noise(p * 16.0 + vec2f(t * 0.4, 0.0))) * smoothstep(reach, reach + 0.04, water) * (1.0 - smoothstep(reach + 0.05, reach + 0.17, water));
  col = mix(col, vec3f(1.0), clamp(foam * 0.95 + bubbles * 0.7, 0.0, 1.0));

  // The land.
  let isLand = smoothstep(0.5 - al, 0.5 + al, land);
  var grass = grassSample * (0.85 + 0.25 * fbm(p * 0.4 + 3.0));
  let gust = fbm(vec2f(dot(p, across) * 0.9, dot(p, wind) * 2.2) - vec2f(0.0, t * 0.7));
  grass *= 0.88 + 0.22 * gust;
  grass *= 1.0 + clamp(lit * 1.6, -0.35, 0.3);
  grass = mix(grass * 0.72, grass, smoothstep(0.5, 0.6, land));
  let rock = smoothstep(0.3, 0.5, land) * (1.0 - isLand) * step(0.5, water);
  col = mix(col, vec3f(1.0), rock * (0.5 + 0.5 * noise(p * 9.0 - t)) * 0.8);
  col = mix(col, grass, isLand);
  return vec4f(col, 1.0);
}`;

/** The textures of the ground, in the order of the shaders' bindings and units. */
export const TEXTURE_NAMES = ["sand", "sand-wet", "grass", "shallows"] as const;
/** Which of them are mirrored (not quite seamless) rather than repeated. */
const MIRRORED = [false, true, false, true];

/** The fish the shader draws under the waves (see the board's data-fish and data-visit). */
interface Fish {
  /** The paths (6 x vec4) and then the looks (6 x vec4) of the swimming fish. */
  readonly swim: Float32Array;
  count: number;
  /** The fish that come to peek out: their spots and cycles (4 x vec4), then their ways in and out (4 x vec4). */
  readonly visit: Float32Array;
  visitCount: number;
  /** The clock of the board's pictures, in seconds. */
  smil: number;
}

/** What the layer asks of a GPU backend. */
interface Painter {
  readonly name: "webgpu" | "webgl2";
  /** The fields of a map (terrainFields), as a texture. */
  upload(fields: { width: number; height: number; data: Uint8Array }): void;
  /** Draw the board of columns x rows cells onto the canvas (already sized). */
  draw(width: number, height: number, columns: number, rows: number, time: number, fish: Fish): void;
}

class WebGpuPainter implements Painter {
  readonly name = "webgpu";
  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly pipeline: GPURenderPipeline;
  private readonly uniforms: GPUBuffer;
  private readonly sampler: GPUSampler;
  private bindGroup: GPUBindGroup | null = null;

  static async create(canvas: HTMLCanvasElement, textures: readonly ImageBitmap[]): Promise<WebGpuPainter | null> {
    if (!("gpu" in navigator)) return null;
    const adapter = await navigator.gpu.requestAdapter();
    if (adapter === null) return null;
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (context === null) return null;
    device.lost.then((info) => console.error(`WebGPU device lost: ${info.message}`));
    // The textures with all their mipmaps (scaled down by the browser), so that they do not shimmer when small.
    const views: GPUTextureView[] = [];
    for (const bitmap of textures) {
      const levels = Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1;
      const texture = device.createTexture({
        size: [bitmap.width, bitmap.height],
        format: "rgba8unorm",
        mipLevelCount: levels,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      for (let level = 0; level < levels; level++) {
        const width = Math.max(1, bitmap.width >> level);
        const height = Math.max(1, bitmap.height >> level);
        const source = level === 0 ? bitmap : await createImageBitmap(bitmap, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
        device.queue.copyExternalImageToTexture({ source }, { texture, mipLevel: level }, [width, height]);
      }
      views.push(texture.createView());
    }
    return new WebGpuPainter(device, context, views);
  }

  private readonly textures: readonly GPUTextureView[];
  private readonly repeat: GPUSampler;
  private readonly mirror: GPUSampler;

  private constructor(device: GPUDevice, context: GPUCanvasContext, textures: readonly GPUTextureView[]) {
    this.textures = textures;
    this.device = device;
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const module = device.createShaderModule({ code: WGSL });
    this.pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "vertexMain" },
      fragment: { module, entryPoint: "fragmentMain", targets: [{ format }] },
      primitive: { topology: "triangle-strip" },
    });
    this.uniforms = device.createBuffer({ size: 32 + 2 * 6 * 16 + 2 * 4 * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    const filters = { magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" } as const;
    this.repeat = device.createSampler({ ...filters, addressModeU: "repeat", addressModeV: "repeat" });
    this.mirror = device.createSampler({ ...filters, addressModeU: "mirror-repeat", addressModeV: "mirror-repeat" });
  }

  upload(fields: { width: number; height: number; data: Uint8Array }): void {
    const texture = this.device.createTexture({
      size: [fields.width, fields.height],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture({ texture }, fields.data as Uint8Array<ArrayBuffer>, { bytesPerRow: fields.width * 4 }, [fields.width, fields.height]);
    this.bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: texture.createView() },
        { binding: 2, resource: this.sampler },
        ...this.textures.map((view, i) => ({ binding: 3 + i, resource: view })),
        { binding: 7, resource: this.repeat },
        { binding: 8, resource: this.mirror },
      ],
    });
  }

  draw(_width: number, _height: number, columns: number, rows: number, time: number, fish: Fish): void {
    if (this.bindGroup === null) return;
    const data = new Float32Array(8 + 48 + 32);
    data.set([columns, rows, time, fish.count, fish.smil, fish.visitCount, 0, 0]);
    data.set(fish.swim, 8);
    data.set(fish.visit, 8 + 48);
    this.device.queue.writeBuffer(this.uniforms, 0, data);
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(4);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}

class WebGl2Painter implements Painter {
  readonly name = "webgl2";
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;

  static create(canvas: HTMLCanvasElement, textures: readonly ImageBitmap[]): WebGl2Painter | null {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
    return gl === null ? null : new WebGl2Painter(gl, textures);
  }

  private constructor(gl: WebGL2RenderingContext, textures: readonly ImageBitmap[]) {
    this.gl = gl;
    this.program = link(gl, VERTEX, FRAGMENT);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(this.program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // The textures of the ground on the units 1 to 4, with mipmaps.
    gl.useProgram(this.program);
    textures.forEach((bitmap, i) => {
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const wrap = MIRRORED[i] ? gl.MIRRORED_REPEAT : gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.uniform1i(gl.getUniformLocation(this.program, ["sandTexture", "wetTexture", "grassTexture", "shallowsTexture"][i]), 1 + i);
    });
    gl.activeTexture(gl.TEXTURE0);
  }

  upload(fields: { width: number; height: number; data: Uint8Array }): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fields.width, fields.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, fields.data);
  }

  draw(width: number, height: number, columns: number, rows: number, time: number, fish: Fish): void {
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.uniform2f(gl.getUniformLocation(this.program, "size"), columns, rows);
    gl.uniform1f(gl.getUniformLocation(this.program, "time"), time);
    gl.uniform1i(gl.getUniformLocation(this.program, "fishCount"), fish.count);
    gl.uniform4fv(gl.getUniformLocation(this.program, "fishPath"), fish.swim.subarray(0, 24));
    gl.uniform4fv(gl.getUniformLocation(this.program, "fishLook"), fish.swim.subarray(24, 48));
    gl.uniform1i(gl.getUniformLocation(this.program, "visitCount"), fish.visitCount);
    gl.uniform4fv(gl.getUniformLocation(this.program, "visitA"), fish.visit.subarray(0, 16));
    gl.uniform4fv(gl.getUniformLocation(this.program, "visitB"), fish.visit.subarray(16, 32));
    gl.uniform1f(gl.getUniformLocation(this.program, "smil"), fish.smil);
    gl.uniform1i(gl.getUniformLocation(this.program, "field"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

export class TerrainLayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly stage: HTMLElement;
  private readonly painter: Painter;
  private map = "";
  private fishText = "";
  private visitText = "";
  private readonly fish: Fish = { swim: new Float32Array(48), count: 0, visit: new Float32Array(32), visitCount: 0, smil: 0 };
  private columns = 1;
  private rows = 1;
  private readonly start = performance.now();

  /**
   * The layer on the best GPU backend (WebGPU, else WebGL2), or null (the SVG
   * ground stays). ``renderer`` ("webgpu", "webgl2" or "svg") sets the best one to try.
   */
  static async create(
    canvas: HTMLCanvasElement,
    stage: HTMLElement,
    textureUrls: Readonly<Record<(typeof TEXTURE_NAMES)[number], string>>,
    renderer = "webgpu",
  ): Promise<TerrainLayer | null> {
    if (renderer === "svg") return null;
    let textures: ImageBitmap[];
    try {
      textures = await Promise.all(TEXTURE_NAMES.map(async (name) => createImageBitmap(await (await fetch(textureUrls[name])).blob())));
    } catch (error) {
      console.warn("No textures for the landscape:", error);
      return null;
    }
    let painter: Painter | null = null;
    if (renderer === "webgpu") {
      try {
        painter = await WebGpuPainter.create(canvas, textures);
      } catch (error) {
        console.warn("No WebGPU:", error);
      }
    }
    if (painter === null) {
      try {
        painter = WebGl2Painter.create(canvas, textures);
      } catch (error) {
        console.warn("No WebGL2:", error);
      }
    }
    if (painter === null) return null;
    console.info(`The landscape is drawn with ${painter.name}.`);
    return new TerrainLayer(canvas, stage, painter);
  }

  private constructor(canvas: HTMLCanvasElement, stage: HTMLElement, painter: Painter) {
    this.canvas = canvas;
    this.stage = stage;
    this.painter = painter;
    const frame = () => {
      this.frame();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private frame(): void {
    const anchor = this.stage.querySelector<SVGGraphicsElement>("[data-terrain]");
    const box = anchor?.getBoundingClientRect();
    if (anchor === null || anchor === undefined || box === undefined || box.width < 2) {
      this.canvas.style.display = "none";
      document.body.classList.remove("gl-terrain");
      return;
    }
    const map = anchor.getAttribute("data-map") ?? "";
    if (map !== this.map) {
      const ground = decodeGround(map);
      this.painter.upload(terrainFields(ground));
      this.map = map;
      this.columns = ground[0]?.length ?? 1;
      this.rows = ground.length;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = Math.max(1, Math.round(box.width * ratio));
    const height = Math.max(1, Math.round(box.height * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const style = this.canvas.style;
    style.display = "block";
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    style.width = `${box.width}px`;
    style.height = `${box.height}px`;
    document.body.classList.add("gl-terrain");
    const fishText = anchor.closest("svg")?.querySelector("[data-fish]")?.getAttribute("data-fish") ?? "";
    if (fishText !== this.fishText) {
      this.fishText = fishText;
      const loops = fishText === "" ? [] : fishText.split(";").slice(0, 6).map((loop) => loop.split(" ").map(Number));
      this.fish.swim.fill(0);
      loops.forEach((loop, i) => {
        this.fish.swim.set(loop.slice(0, 4), i * 4);
        this.fish.swim.set(loop.slice(4, 8), 24 + i * 4);
      });
      this.fish.count = loops.length;
    }
    // The fish that come to peek out: in step with the pictures of the board (their SVG clock).
    const visitText = anchor.closest("svg")?.querySelector("[data-visit]")?.getAttribute("data-visit") ?? "";
    if (visitText !== this.visitText) {
      this.visitText = visitText;
      const visits = visitText === "" ? [] : visitText.split(";").slice(0, 4).map((visit) => visit.split(" ").map(Number));
      this.fish.visit.fill(0);
      visits.forEach((visit, i) => {
        this.fish.visit.set(visit.slice(0, 4), i * 4);
        this.fish.visit.set(visit.slice(4, 6), 16 + i * 4);
      });
      this.fish.visitCount = visits.length;
    }
    let root = anchor.ownerSVGElement;
    while (root?.ownerSVGElement) root = root.ownerSVGElement;
    this.fish.smil = root?.getCurrentTime() ?? 0;
    this.painter.draw(width, height, this.columns, this.rows, (performance.now() - this.start) / 1000, this.fish);
  }
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
  return program;
}
