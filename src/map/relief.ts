// The land of the map as a landscape: the same heights the flat map has, with
// colours, light, mist and sky of our own. Squares of ground get finer towards
// the eye, and each melts into the next coarser one before it is swapped.
import { KINDS, PLOT, WOODS, growthOf, plant, shapes, type Kind, type Plot } from "./flora";
import { GRID, WORLD, YIELD_GRID, picture, readPicture, type Land } from "./data";

const TILES = 10;
const TILE = WORLD / TILES;
const SIDE = 1026;
const NEAR_TILES = 9;
const MIPS = 7;
/** The smallest square of ground, in metres, and how many doublings there are. */
const LEAF = 32;
const LEVELS = 7;
/** How far the finest squares reach; each level reaches twice as far. */
const REACH = 176;
const NONE = 255;
/** How far plants are drawn, and from where on the simpler ones will do. */
const PLANTS = { far: 1500, near: 170 }, PLANTS_SMALL = { far: 600, near: 70 };
const GRASS = { side: 300, apart: 0.17 };

/** Ground, and bare rock, by region number: our own colours. */
const LANDS: readonly (readonly [ground: number, rock: number])[] = [
  [0x4b5158, 0x565a60], [0x6a7d42, 0x7c7a70], [0xc79a5c, 0xa66b45], [0x5a7550, 0x6d7468], [0xa59a4e, 0x8a7a66],
  [0x8a8a3a, 0x77705f], [0xe3e9ef, 0x7d8794], [0x56683f, 0x5c5a50], [0x6b4f45, 0x4a3d3c],
];

const HEIGHT = `
uniform sampler2D base, detail;
uniform mediump usampler2D slots;
uniform highp sampler2DArray tiles;
const float WORLD = ${WORLD}.0;
const int GRID = ${GRID};
float rough(ivec2 p) {
  vec4 t = texelFetch(base, clamp(p, ivec2(0), ivec2(GRID - 1)), 0);
  return (t.r * 65280.0 + t.g * 255.0) / 16.0;
}
float lowAt(vec2 w) {
  vec2 cell = w / WORLD * float(GRID) - 0.5;
  ivec2 c = ivec2(floor(cell));
  vec2 f = fract(cell);
  return mix(mix(rough(c), rough(c + ivec2(1, 0)), f.x), mix(rough(c + ivec2(0, 1)), rough(c + ivec2(1, 1)), f.x), f.y);
}
float heightAt(vec2 w, float lod) {
  ivec2 t = ivec2(floor(w / ${TILE}.0));
  uint slot = t == clamp(t, ivec2(0), ivec2(${TILES - 1})) && lod < 4.0 ? texelFetch(slots, t, 0).r : ${NONE}u;
  float d = slot < ${NONE}u
    ? textureLod(tiles, vec3((fract(w / ${TILE}.0) * 1024.0 + 1.0) / ${SIDE}.0, float(slot)), max(0.0, lod)).r
    : textureLod(detail, w / WORLD, max(0.0, lod - 2.3)).r;
  d = d * 255.0 - 127.5;
  return lowAt(w) + sign(d) * pow(abs(d), 1.5) / 16.0;
}`;

const LAND_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 square; // x, v, size, level
uniform vec3 eye, right, up, ahead;
uniform vec4 lens; // half width and height of the view at 1 m, near, far
uniform vec2 shift;
uniform float cells;
out vec3 place;
${HEIGHT}
void main() {
  float cell = square.z / cells, reach = ${REACH}.0 * exp2(square.w);
  vec2 w = square.xy + corner * cell;
  float far = distance(vec3(w.x, lowAt(w), w.y), eye);
  float melt = clamp((far - reach * 0.86) / (reach * 0.12), 0.0, 1.0);
  if (square.w > ${LEVELS - 1}.0 - 0.5) melt = 0.0;
  w -= mod(corner, 2.0) * cell * melt;
  place = vec3(w.x, heightAt(w, log2(cell) + melt), w.y);
  vec3 d = place - eye;
  float z = dot(d, ahead);
  gl_Position = vec4(dot(d, right) / lens.x + shift.x * z, dot(d, up) / lens.y + shift.y * z, (lens.w + lens.z) / (lens.w - lens.z) * z - 2.0 * lens.w * lens.z / (lens.w - lens.z), z);
}`;

const AIR = `
uniform vec3 sun, sunlight, zenith, rim;
uniform float night;
vec3 airAt(vec3 ray) {
  vec3 sky = mix(rim, zenith, 1.0 - exp(-max(ray.y, 0.0) * 3.6));
  float to = max(dot(ray, sun), 0.0);
  return sky + sunlight * (0.10 * pow(to, 5.0) + 0.22 * pow(to, 48.0)) * (1.0 - 0.75 * night);
}
vec3 toScreen(vec3 c) {
  c = clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  return pow(c, vec3(1.0 / 2.2));
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloudAt(vec2 c) { return noise(c) * 0.5 + noise(c * 2.3 + 4.0) * 0.28 + noise(c * 5.1 + 9.0) * 0.14 + noise(c * 11.3 + 2.0) * 0.08; }`;

// What light does to anything on the land, and what hangs between it and the eye.
const FINISH = `
uniform sampler2D zone, light, fog;
uniform vec3 eye;
uniform float haze, flame, cover, time;
uniform bool saved;
uniform int steps;
vec3 lightOn(vec3 n, vec3 place, float dim) {
  vec2 shade = texture(light, place.xz / WORLD).rg;
  float cloud = 1.0 - 0.55 * smoothstep(0.5, 0.72, cloudAt((place.xz + sun.xz / max(sun.y, 0.2) * 900.0) / 1500.0 + time * vec2(0.006, 0.004)));
  float open = shade.g * shade.g * (1.0 - dim);
  vec3 above = zenith * 1.5 + rim * 0.55, below = rim * 0.22 + sunlight * 0.035;
  return sunlight * max(dot(n, sun), 0.0) * shade.r * cloud + mix(below, above, n.y * 0.5 + 0.5) * open;
}
vec3 mistAt(vec2 w, out float deep) {
  vec2 at = w / WORLD;
  deep = texture(zone, at).r;
  float level = floor(texelFetch(zone, clamp(ivec2(at * vec2(textureSize(zone, 0))), ivec2(0), textureSize(zone, 0) - 1), 0).g * 17.0 + 0.5);
  float swirl = noise(w / 240.0 + time * vec2(0.05, 0.03)) * 0.6 + noise(w / 70.0 - time * vec2(0.04, 0.07)) * 0.4;
  vec3 lit = sunlight * 0.16 + zenith * 0.5 + rim * 0.45;
  if (level > 15.5 && deep > 0.99) return lit * mix(vec3(0.30, 0.36, 0.44), vec3(0.62, 0.70, 0.78), swirl);
  return level > flame + 0.5 ? lit * mix(vec3(0.20, 0.045, 0.06), vec3(0.62, 0.17, 0.12), swirl * swirl) + vec3(0.05, 0.007, 0.003) * swirl * swirl : lit * mix(vec3(0.22, 0.34, 0.44), vec3(0.58, 0.76, 0.84), swirl);
}
vec3 finish(vec3 color, vec3 place, float lift) {
  vec3 to = place - eye;
  float far = length(to);
  vec3 ray = to / far;
  vec2 w = place.xz, at = w / WORLD;
  float deep;
  vec3 mist = mistAt(w, deep);
  // It lies some metres thick, and thins out upwards.
  float lie = smoothstep(0.0, 0.55, deep) * exp(-max(lift, 0.0) / 7.0);
  bool outside = deep > 0.995 && texture(zone, at).g > 0.9;
  color = mix(color, mist, outside ? 0.98 : lie * mix(0.38, 0.68, noise(w / 38.0 + time * vec2(0.03, -0.02))));
  if (saved) {
    float hidden = (1.0 - texture(fog, at).r) * cover;
    color = mix(color, (rim + zenith) * 0.12 * (0.6 + 0.9 * noise(w / 260.0 + time * 0.03)), hidden * 0.97);
  }
  // Banks of it that the line of sight goes through on its way.
  float clear = 1.0, reach = min(far, 2600.0), part = reach / float(steps);
  vec3 through = vec3(0.0);
  float start = hash(gl_FragCoord.xy + fract(time) * 7.0);
  for (int i = 0; i < steps; i++) {
    vec3 p = eye + ray * (far - reach + part * (float(i) + start));
    float d, height = p.y - rough(ivec2(p.xz / WORLD * float(GRID)));
    if (height > 70.0) continue;
    vec3 c = mistAt(p.xz, d);
    float much = 1.0 - exp(-smoothstep(0.05, 0.8, d) * exp(-max(height, 0.0) / 16.0) * min(part, 90.0) * 0.008);
    through += c * much * clear;
    clear *= 1.0 - much;
  }
  color = color * clear + through;
  // Air: bluer with distance, and thicker low down.
  vec3 air = airAt(normalize(vec3(ray.x, 0.03, ray.z)));
  float low = exp(-max(place.y - 750.0, 0.0) / 650.0);
  float thick = 1.0 - exp(-far * haze * (0.55 + 0.75 * low));
  vec2 edge = min(w, WORLD - w);
  return toScreen(mix(color, air, max(thick, 1.0 - smoothstep(0.0, 900.0, min(edge.x, edge.y)))));
}`;

const LAND_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
${HEIGHT}
${AIR}
${FINISH}
${WOODS}
uniform sampler2D ground, rock, heat;
uniform float pixel;  // how wide a pixel is at 1 m
uniform float trees;  // how far off trees are drawn
uniform bool lit;
in vec3 place;
out vec4 result;
float grain(vec2 p) { return noise(p) * 0.55 + noise(p * 2.7 + 3.0) * 0.3 + noise(p * 6.1 + 8.0) * 0.15; }
void main() {
  vec2 w = place.xz, at = w / WORLD;
  float far = distance(place, eye), step = max(0.8, far * pixel * 1.3), lod = log2(step);
  float here = heightAt(w, lod);
  vec3 n = normalize(vec3(here - heightAt(w + vec2(step, 0.0), lod), step, here - heightAt(w + vec2(0.0, step), lod)));
  // Steep ground is only known in steps, so there the large shape counts for more.
  vec2 lean = texture(light, at).ba * 2.0 - 1.0;
  vec3 large = vec3(lean.x, sqrt(max(0.02, 1.0 - dot(lean, lean))), lean.y);
  float steep = 1.0 - large.y;
  n = normalize(mix(n, large, clamp(0.25 + steep * 1.3, 0.0, 0.8)));
  float level = mix(n.y, large.y, 0.7);
  float close = clamp(1.0 - far / 420.0, 0.0, 1.0), feet = clamp(1.0 - far / 50.0, 0.0, 1.0);

  float wide = noise(w / 130.0), patchy = noise(w / 23.0), fine = mix(0.5, grain(w / 1.9), close);
  vec4 soiled = texture(ground, at);
  vec3 soil = soiled.rgb * soiled.rgb, stone = texture(rock, at).rgb;
  stone *= stone;

  // Rock is looked at from the side it shows, so that cliffs are not smeared.
  vec3 face = pow(abs(n), vec3(4.0));
  face /= face.x + face.y + face.z;
  vec3 q = vec3(w.x, here, w.y);
  float cracks = mix(0.5, grain(q.zy * vec2(0.45, 0.9)) * face.x + grain(q.xz * 0.5) * face.y + grain(q.xy * vec2(0.45, 0.9)) * face.z, clamp(1.0 - far / 900.0, 0.0, 1.0));
  float grit = mix(0.5, grain(q.zy * 5.0) * face.x + grain(q.xz * 5.0) * face.y + grain(q.xy * 5.0) * face.z, feet);
  float layer = noise(vec2(here / 4.5 + wide * 3.0 + cracks * 1.4, patchy * 2.0));
  stone *= (0.5 + 0.5 * layer + 0.7 * (cracks - 0.25)) * (0.7 + 0.6 * grit);

  // Dry and lush run into each other, and woods have a darker floor.
  float wood = woods(w, soiled.a) * smoothstep(0.80, 0.90, level);
  soil = mix(soil * vec3(1.18, 1.02, 0.72), soil * vec3(0.78, 0.96, 0.84), smoothstep(0.25, 0.75, wide * 0.6 + patchy * 0.4));
  soil *= (0.62 + 0.5 * fine + 0.22 * patchy) * (0.75 + 0.5 * mix(0.5, grain(w * 7.0), feet));
  soil *= mix(1.0, mix(0.62, 0.34 + 0.25 * noise(w / 7.0), smoothstep(trees * 0.7, trees, far)), wood);
  float bare = 1.0 - smoothstep(0.64, 0.84, level + (patchy - 0.5) * 0.14 + (cracks - 0.5) * 0.16);
  vec3 color = mix(soil, stone, bare);
  float snow = smoothstep(1480.0, 1740.0, here + (wide - 0.5) * 240.0 + (cracks - 0.5) * 60.0) * smoothstep(0.58, 0.80, level + (cracks - 0.5) * 0.2);
  color = mix(color, vec3(0.50, 0.55, 0.62) * (0.92 + 0.14 * fine), snow);

  // Small bumps that the heights do not have.
  float bump = mix(fine, cracks, bare) * (1.0 - 0.7 * snow);
  n = normalize(n - vec3(dFdx(bump), 0.0, dFdy(bump)) * 1.1 * close);
  color *= lightOn(n, vec3(w.x, here, w.y), 0.0);
  float shine = pow(max(dot(n, normalize(sun - normalize(place - eye))), 0.0), 40.0);
  color += sunlight * shine * snow * 0.18 * texture(light, at).r;

  if (lit) {
    float glow = texelFetch(heat, ivec2(at * ${YIELD_GRID}.0), 0).r;
    if (glow > 0.0) color = mix(color, vec3(1.3, 0.72, 0.10), 0.35 + 0.4 * glow);
  }
  result = vec4(finish(color, place, 0.0), 1.0);
}`;

const SEE = `
uniform vec3 right, up, ahead;
uniform vec4 lens;
uniform vec2 shift;
vec4 seen(vec3 place, vec3 eye) {
  vec3 d = place - eye;
  float z = dot(d, ahead);
  return vec4(dot(d, right) / lens.x + shift.x * z, dot(d, up) / lens.y + shift.y * z, (lens.w + lens.z) / (lens.w - lens.z) * z - 2.0 * lens.w * lens.z / (lens.w - lens.z), z);
}`;
const PLANT_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 corner;
layout(location=1) in vec3 facing;
layout(location=2) in vec2 stuff; // leaf, dim
layout(location=3) in vec4 stand; // x, v, size, tint
uniform vec3 eye;
uniform float time, trees;
uniform bool flat_;  // its shadow on the ground
uniform vec3 sun;
${HEIGHT}
${SEE}
out vec3 place;
out vec3 normal;
out vec4 info; // leaf, dim, tint, height within
void main() {
  float far = distance(stand.xy, eye.xz);
  // Out of the way of whoever stands in it.
  float size = stand.z * (1.0 - smoothstep(trees * 0.82, trees, far)) * smoothstep(1.2, 3.5, distance(vec3(stand.x, eye.y, stand.y), eye));
  float a = stand.w * 40.0, c = cos(a), s = sin(a);
  mat2 turn = mat2(c, s, -s, c);
  vec3 p = corner * size;
  p.xz = turn * p.xz * (0.85 + 0.3 * fract(stand.w * 7.0));
  float root = heightAt(stand.xy, 0.0);
  float sway = corner.y * corner.y * stuff.x * size * 0.012;
  p.x += sin(time * 1.3 + stand.x * 0.2 + corner.y * 3.0) * sway;
  p.z += cos(time * 1.1 + stand.y * 0.2 + corner.x * 4.0) * sway;
  if (flat_) {
    vec2 w = stand.xy + p.xz - sun.xz / max(sun.y, 0.42) * max(p.y, 0.0);
    float floor_ = heightAt(w, 0.0);
    // Over an edge it would hang in the air.
    place = vec3(w.x, floor_ + 0.10 + far * 0.0016, w.y);
  } else place = vec3(stand.x + p.x, root - 0.1 + p.y, stand.y + p.z);
  normal = vec3(0.0, facing.y, 0.0);
  normal.xz = turn * facing.xz;
  info = vec4(stuff, stand.w, corner.y * size);
  if (flat_) info.y = abs(place.y - root) > size * 0.55 ? 40.0 : 0.0;
  gl_Position = size < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : seen(place, eye);
}`;
const PLANT_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
${HEIGHT}
${AIR}
${FINISH}
uniform sampler2D ground;
uniform int kind;
uniform bool flat_;
in vec3 place;
in vec3 normal;
in vec4 info;
out vec4 result;
void main() {
  if (flat_) { result = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 ray = normalize(place - eye), n = normalize(normal);
  float far = distance(place, eye), leaf = info.x, near = clamp(1.0 - far / 260.0, 0.0, 1.0);
  vec3 side = abs(n) / (abs(n.x) + abs(n.y) + abs(n.z)), q = place * 2.6 + info.z * 50.0;
  float tuft = noise(q.zy) * side.x + noise(q.xz) * side.y + noise(q.xy) * side.z;
  // Single leaves, for who stands before it.
  float by = clamp(1.0 - far / 45.0, 0.0, 1.0);
  if (by > 0.0) tuft = mix(tuft, tuft * 0.45 + 0.55 * (noise(q.zy * 4.3) * side.x + noise(q.xz * 4.3) * side.y + noise(q.xy * 4.3) * side.z), by);
  // Leaves do not end in a smooth line.
  if (leaf > 0.5 && near > 0.0 && abs(dot(n, ray)) + 0.18 < tuft * near * 0.95) discard;
  vec3 green = kind == 0 ? mix(vec3(0.030, 0.062, 0.034), vec3(0.060, 0.094, 0.040), info.z) : mix(vec3(0.070, 0.108, 0.026), vec3(0.142, 0.126, 0.030), info.z * info.z);
  if (kind == 3) { vec3 under = texture(ground, place.xz / WORLD).rgb; green = mix(green, under * under * 0.6, 0.6); }
  float snow = smoothstep(1420.0, 1600.0, place.y) * smoothstep(0.35, 0.75, n.y + (tuft - 0.5) * 0.6);
  vec3 color = leaf > 0.5 ? mix(green * (0.55 + 0.95 * tuft), vec3(0.72, 0.78, 0.86), snow) : vec3(0.095, 0.072, 0.054) * (0.6 + 0.8 * noise(vec2(atan(n.z, n.x) * 5.0, place.y * 1.5)));
  n = normalize(n + (tuft - 0.5) * 0.7 * leaf);
  color *= lightOn(n, place, info.y * 0.75);
  // Light that comes through the leaves.
  color += leaf * (1.0 - snow) * green * sunlight * (0.5 * pow(max(dot(ray, sun), 0.0), 4.0) + 0.12) * texture(light, place.xz / WORLD).r * (1.0 - info.y);
  result = vec4(finish(color, place, info.w), 1.0);
}`;
const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
in vec3 place;
in vec3 normal;
in vec4 info;
uniform vec3 eye;
uniform float trees, night;
out vec4 result;
void main() { if (info.y > 0.01) discard; result = vec4(0.0, 0.0, 0.02, (0.40 - 0.24 * night) * (1.0 - smoothstep(trees * 0.25, trees * 0.5, distance(place, eye)))); }`;
const GRASS_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 corner; // across, up, which blade
uniform vec3 eye;
uniform vec2 from;
uniform float time, side, apart;
uniform sampler2D ground, zone;
${HEIGHT}
${SEE}
float chance(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
out vec3 place;
out vec3 color;
out float tall;
void main() {
  vec2 cell = from + vec2(float(gl_InstanceID % int(side)), float(gl_InstanceID / int(side)));
  float blade = corner.z, a = chance(cell + blade * 17.0), b = chance(cell.yx + blade * 31.0 + 5.0);
  vec2 w = (cell + vec2(a, b) * 1.4) * apart;
  float far = distance(w, eye.xz), edge = side * apart * 0.5;
  float h = heightAt(w, 0.0);
  vec2 slope = vec2(heightAt(w + vec2(0.9, 0.0), 0.0) - h, heightAt(w + vec2(0.0, 0.9), 0.0) - h) / 0.9;
  vec4 soil = texture(ground, w / WORLD);
  float grows = (1.0 - smoothstep(0.45, 0.75, length(slope))) * smoothstep(0.06, 0.3, soil.a) * step(chance(floor(w / 1.7)) * 0.75, 0.25 + soil.a) * (1.0 - smoothstep(1400.0, 1500.0, h));
  tall = (0.13 + 0.26 * a * b + 0.16 * chance(floor(w / 3.0))) * grows * (1.0 - smoothstep(edge * 0.6, edge * 0.98, far));
  float turn = a * 6.283;
  vec2 dir = vec2(cos(turn), sin(turn));
  float gust = sin(time * 1.9 + w.x * 0.35 + w.y * 0.22) * 0.5 + sin(time * 3.7 + w.x * 1.1) * 0.18;
  vec2 bend = (vec2(-dir.y, dir.x) * (0.15 + 0.35 * b) + vec2(0.30, 0.14) * gust) * corner.y * corner.y * tall;
  // A blade is never thinner than a pixel or so.
  w += dir * corner.x * (0.008 + far * 0.0013) * (1.0 - corner.y * 0.8) + bend;
  place = vec3(w.x, h + corner.y * tall - 0.02, w.y);
  color = soil.rgb * soil.rgb * mix(0.45, 1.25, corner.y) * (0.75 + 0.5 * b) * mix(vec3(0.85, 1.0, 0.8), vec3(1.2, 1.05, 0.7), a * 0.8);
  gl_Position = tall < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : seen(place, eye);
}`;
const GRASS_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
${HEIGHT}
${AIR}
${FINISH}
in vec3 place;
in vec3 color;
in float tall;
out vec4 result;
void main() {
  vec3 ray = normalize(place - eye);
  vec3 c = color * (lightOn(vec3(0.0, 1.0, 0.0), place, 0.0) + sunlight * 0.35 * pow(max(dot(ray, sun), 0.0), 4.0));
  result = vec4(finish(c, place, 0.2), 1.0);
}`;

const SKY_VERTEX = `#version 300 es
layout(location=0) in vec2 corner;
out vec2 spot;
void main() { spot = corner; gl_Position = vec4(corner, 1.0, 1.0); }`;
const SKY_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 right, up, ahead;
uniform vec4 lens;
uniform vec2 shift;
uniform float time;
in vec2 spot;
out vec4 result;
${AIR}
void main() {
  vec2 p = (spot - shift) * lens.xy;
  vec3 ray = normalize(ahead + right * p.x + up * p.y);
  vec3 sky = airAt(ray.y > 0.03 ? ray : normalize(vec3(ray.x, 0.03, ray.z)));
  if (ray.y > 0.0) {
    float to = max(dot(ray, sun), 0.0);
    float stars = pow(noise(ray.xz / (ray.y + 0.4) * 190.0), 34.0) * 2.2;
    sky += stars * night;
    sky += sunlight * (night > 0.5 ? 9.0 * smoothstep(0.99982, 0.9999, to) : 7.0 * smoothstep(0.99975, 0.9999, to));
    vec2 c = ray.xz / (ray.y + 0.14) * 1.5 + time * vec2(0.006, 0.004);
    float thick = smoothstep(0.48, 0.78, cloudAt(c)), side = smoothstep(0.40, 0.80, cloudAt(c + sun.xz * 0.22));
    vec3 cloud = sunlight * (0.62 - 0.42 * side) * (0.75 + 1.3 * pow(to, 8.0)) + zenith * 0.9 + rim * 0.35;
    sky = mix(sky, cloud, thick * 0.9 * smoothstep(0.015, 0.22, ray.y));
  }
  result = vec4(toScreen(sky), 1.0);
}`;

// Once: what the hills keep from the sun, and how open the sky is over a place.
const LIGHT_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D base;
uniform vec3 sun;
const int GRID = ${GRID};
const float CELL = ${WORLD / GRID}.0;
out vec4 result;
float rough(ivec2 p) {
  vec4 t = texelFetch(base, clamp(p, ivec2(0), ivec2(GRID - 1)), 0);
  return (t.r * 65280.0 + t.g * 255.0) / 16.0;
}
void main() {
  vec2 c = gl_FragCoord.xy;
  float here = rough(ivec2(c)) + 2.0, open = 1.0, far = 1.5;
  float flat_ = max(length(sun.xz), 0.05);
  for (int i = 0; i < 56; i++) {
    float over = here + far * CELL * sun.y / flat_ - rough(ivec2(c + sun.xz / flat_ * far));
    open = min(open, 0.5 + over / (far * CELL) * 7.0);
    far += 1.0 + far * 0.035;
  }
  float sky = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.7854 + 0.3, top = 0.0;
    for (int j = 1; j < 6; j++) {
      float r = float(j * j) * 1.1;
      top = max(top, (rough(ivec2(c + vec2(cos(a), sin(a)) * r)) - here) / (r * CELL));
    }
    sky += 1.0 - top / sqrt(1.0 + top * top);
  }
  // And which way the land leans at large, without the steps of its squares.
  vec2 lean = vec2(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) lean -= vec2(x, y) * rough(ivec2(c) + ivec2(x, y)) / (50.0 * CELL);
  lean /= sqrt(1.0 + dot(lean, lean));
  result = vec4(smoothstep(0.0, 1.0, clamp(open, 0.0, 1.0)), sky / 8.0, lean * 0.5 + 0.5);
}`;

export type Eye = {
  x: number;
  /** Metres above the bottom of the world. */
  y: number;
  v: number;
  /** Clockwise from north, and up from level, in radians. */
  yaw: number;
  pitch: number;
  /** Half the height of the view at 1 m. */
  lens: number;
  /** Where the middle of the view is on the screen, from -1 to 1. */
  shift: { x: number; y: number };
  flame: number;
  cover: number;
  time: number;
  /** How far off what is looked at is. */
  reach: number;
};
type Vec = [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const axes = ({ yaw, pitch }: Pick<Eye, "yaw" | "pitch">): { right: Vec; up: Vec; ahead: Vec } => {
  const s = Math.sin(yaw), c = Math.cos(yaw), p = Math.sin(pitch), q = Math.cos(pitch);
  return { right: [c, 0, s], up: [-s * p, q, c * p], ahead: [s * q, p, -c * q] };
};

/** The lowest and highest point of every square of ground, level by level. */
export const heightsOf = (land: Pick<Land, "smoothAt">): { low: Float32Array; high: Float32Array; side: number }[] => {
  const all: { low: Float32Array; high: Float32Array; side: number }[] = [];
  const side = WORLD / LEAF, low = new Float32Array(side * side), high = new Float32Array(side * side);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    let a = Infinity, b = -Infinity;
    for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
      const h = land.smoothAt((x + i / 4) * LEAF, (y + j / 4) * LEAF);
      a = Math.min(a, h);
      b = Math.max(b, h);
    }
    low[y * side + x] = a;
    high[y * side + x] = b;
  }
  all.push({ low, high, side });
  for (let level = 1; level < LEVELS; level++) {
    const under = all[level - 1], n = Math.ceil(under.side / 2);
    const next = { low: new Float32Array(n * n).fill(Infinity), high: new Float32Array(n * n).fill(-Infinity), side: n };
    for (let y = 0; y < under.side; y++) for (let x = 0; x < under.side; x++) {
      const to = (y >> 1) * n + (x >> 1), from = y * under.side + x;
      next.low[to] = Math.min(next.low[to], under.low[from]);
      next.high[to] = Math.max(next.high[to], under.high[from]);
    }
    all.push(next);
  }
  return all;
};

/** The squares to draw from here: [x, v, size, level] each. Together they cover what is in view once. */
export const squares = (tree: ReturnType<typeof heightsOf>, eye: { x: number; y: number; v: number }, seen: (x0: number, y0: number, v0: number, x1: number, y1: number, v1: number) => boolean): number[] => {
  const out: number[] = [];
  const visit = (level: number, x: number, y: number) => {
    const { low, high, side } = tree[level];
    if (x >= side || y >= side) return;
    const size = LEAF * 2 ** level, x0 = x * size, v0 = y * size;
    if (x0 >= WORLD || v0 >= WORLD) return;
    const a = low[y * side + x], b = high[y * side + x];
    // The finer heights go a little beyond the rough ones.
    if (!seen(x0, a - 60, v0, x0 + size, b + 60, v0 + size)) return;
    const gap = (at: number, from: number, to: number) => Math.max(from - at, 0, at - to);
    if (!level || Math.hypot(gap(eye.x, x0, x0 + size), gap(eye.y, a, b), gap(eye.v, v0, v0 + size)) >= REACH * 2 ** (level - 1)) return void out.push(x0, v0, size, level);
    for (let k = 0; k < 4; k++) visit(level - 1, x * 2 + (k & 1), y * 2 + (k >> 1));
  };
  const { side } = tree[LEVELS - 1];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) visit(LEVELS - 1, x, y);
  return out;
};

type Rgb = [number, number, number];
/** The light by how high the sun stands, in degrees: its own, the top of the sky, and the rim. */
const DAY: readonly [high: number, sunlight: Rgb, zenith: Rgb, rim: Rgb][] = [
  [-10, [0.42, 0.56, 0.92], [0.030, 0.050, 0.115], [0.075, 0.110, 0.190]],
  [-3, [0.50, 0.32, 0.36], [0.07, 0.085, 0.20], [0.42, 0.22, 0.20]],
  [4, [3.2, 1.35, 0.55], [0.12, 0.17, 0.34], [0.72, 0.42, 0.27]],
  [16, [3.0, 2.0, 1.20], [0.11, 0.21, 0.42], [0.44, 0.44, 0.44]],
  [50, [2.6, 2.32, 1.95], [0.085, 0.21, 0.46], [0.28, 0.40, 0.54]],
];
/** Where the light comes from at an hour of the day, and its colours. By night it is the moon's. */
export const dayAt = (hour: number): { sun: Rgb; sunlight: Rgb; zenith: Rgb; rim: Rgb; night: number } => {
  const high = Math.sin(((hour - 6) / 12) * Math.PI) * 58, night = Math.min(1, Math.max(0, (-high - 1) / 5));
  const i = Math.max(1, DAY.findIndex(([at]) => at >= high)), from = DAY[i - 1], to = DAY[high > 50 ? 4 : i];
  const k = high > 50 ? 1 : Math.min(1, Math.max(0, (high - from[0]) / (to[0] - from[0] || 1)));
  const mix = (n: 1 | 2 | 3): Rgb => [0, 1, 2].map((c) => from[n][c] + (to[n][c] - from[n][c]) * k) as Rgb;
  const [up, round] = high < -3 ? [42, 150] : [Math.max(2.5, high), 90 + (hour - 6) * 15];
  const a = (round * Math.PI) / 180, b = (up * Math.PI) / 180;
  return { sun: [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)], sunlight: mix(1), zenith: mix(2), rim: mix(3), night };
};

const UNITS = ["base", "detail", "zone", "ground", "rock", "light", "fog", "heat", "slots", "tiles"] as const;
type Unit = (typeof UNITS)[number];
type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };

export class Relief {
  private gl: WebGL2RenderingContext;
  private land: Program;
  private sky: Program;
  private caster: Program;
  private plants: Program;
  private shadows: Program;
  private grass: Program;
  private models = {} as Record<Kind, { vao: WebGLVertexArrayObject; list: WebGLBuffer; count: number }[]>;
  private plots = new Map<string, Plot>();
  private blade: WebGLVertexArrayObject;
  private day = dayAt(16.8);
  private stale = true;
  private textures = {} as Record<Unit, WebGLTexture>;
  private plane: WebGLVertexArrayObject;
  private screen: WebGLVertexArrayObject;
  private list: WebGLBuffer;
  private count = 0;
  private cells: number;
  private tree: ReturnType<typeof heightsOf> | null = null;
  private heights: Land | null = null;
  private over: { pixels: Uint8Array; side: number } | null = null;
  /** The fine tiles around the eye: which one each layer holds, and its heights. */
  private near: { key: string; pixels: Uint8Array | null; used: number }[] = [];
  private slots = new Uint8Array(TILES * TILES).fill(NONE);
  private retry = 0;
  private frame = 0;
  private gone = false;
  private saved = false;
  private lit = false;
  ready = false;

  constructor(private canvas: HTMLCanvasElement, private small: boolean, private onChange: () => void) {
    const gl = canvas.getContext("webgl2", { alpha: false, stencil: true, antialias: !small, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.gl = gl;
    this.cells = small ? 16 : 32;
    this.land = this.program(LAND_VERTEX, LAND_FRAGMENT);
    this.sky = this.program(SKY_VERTEX, SKY_FRAGMENT);
    this.caster = this.program(SKY_VERTEX, LIGHT_FRAGMENT);
    this.plants = this.program(PLANT_VERTEX, PLANT_FRAGMENT);
    this.shadows = this.program(PLANT_VERTEX, SHADOW_FRAGMENT);
    this.grass = this.program(GRASS_VERTEX, GRASS_FRAGMENT);
    for (const [kind, pair] of Object.entries(shapes())) {
      this.models[kind as Kind] = pair.map(({ corners, faces }) => {
        const vao = gl.createVertexArray()!, list = gl.createBuffer()!;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
        for (const [place, size, at] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) {
          gl.enableVertexAttribArray(place);
          gl.vertexAttribPointer(place, size, gl.FLOAT, false, 32, at);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, list);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(3, 1);
        return { vao, list, count: faces.length };
      });
    }
    this.blade = gl.createVertexArray()!;
    gl.bindVertexArray(this.blade);
    // Three blades to a tuft, of three triangles each.
    this.buffer(0, 3, new Float32Array([0, 1, 2].flatMap((n) => [[-1, 0], [1, 0], [-1, 0.5], [-1, 0.5], [1, 0], [1, 0.5], [-1, 0.5], [1, 0.5], [0, 1]].flatMap(([x, y]) => [x, y, n]))));

    const { cells } = this, corners: number[] = [], faces: number[] = [];
    for (let y = 0; y <= cells; y++) for (let x = 0; x <= cells; x++) corners.push(x, y);
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      const a = y * (cells + 1) + x, b = a + 1, c = a + cells + 1, d = c + 1;
      faces.push(a, c, d, a, d, b);
    }
    this.count = faces.length;
    this.plane = gl.createVertexArray()!;
    gl.bindVertexArray(this.plane);
    this.buffer(0, 2, new Float32Array(corners));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(faces), gl.STATIC_DRAW);
    this.list = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.list);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    this.screen = gl.createVertexArray()!;
    gl.bindVertexArray(this.screen);
    this.buffer(0, 2, new Float32Array([-1, -1, 3, -1, -1, 3]));

    const tiles = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tiles);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, MIPS, gl.R8, SIDE, SIDE, NEAR_TILES);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.textures.tiles = tiles;
    this.setSlots();
    this.setFog(null);
    this.setHeat(null);
  }

  private program(vertex: string, fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "Shaders do not fit together");
    gl.useProgram(program);
    const places = new Map<string, WebGLUniformLocation | null>();
    const at = (name: string) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name)!;
    };
    UNITS.forEach((name, i) => gl.uniform1i(at(name), i));
    return { program, at };
  }
  private buffer(place: number, size: number, data: Float32Array<ArrayBuffer>) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, 0, 0);
  }
  private texture(unit: Unit, source: ImageBitmap | Uint8Array<ArrayBuffer> | null, format: "RGBA8" | "R8" | "R8UI", filter: "NEAREST" | "LINEAR" | "LINEAR_MIPMAP_LINEAR", side = 0) {
    const { gl } = this;
    if (this.textures[unit]) gl.deleteTexture(this.textures[unit]);
    const texture = (this.textures[unit] = gl.createTexture()!);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const channels = format === "R8" ? gl.RED : format === "R8UI" ? gl.RED_INTEGER : gl.RGBA;
    if (source instanceof ImageBitmap) gl.texImage2D(gl.TEXTURE_2D, 0, gl[format], channels, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl[format], side, side, 0, channels, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl[filter]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === "NEAREST" ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (filter === "LINEAR_MIPMAP_LINEAR") gl.generateMipmap(gl.TEXTURE_2D);
  }

  load = async (land: Land) => {
    const [base, detail, zone] = await Promise.all(["base.webp", "detail.webp", "zone.webp"].map((file) => picture(file)));
    if (this.gone) return;
    this.texture("base", base, "RGBA8", "NEAREST");
    this.texture("detail", detail, "R8", "LINEAR_MIPMAP_LINEAR");
    this.texture("zone", zone, "RGBA8", "LINEAR");
    this.over = { pixels: reds(detail), side: detail.width };
    this.paintLands(land);
    this.texture("light", null, "RGBA8", "LINEAR", GRID);
    this.stale = true;
    this.tree = heightsOf(land);
    this.heights = land;
    this.ready = true;
    this.onChange();
  };

  /** Each region's own colours, running into each other at the borders. */
  private paintLands(land: Land) {
    const side = GRID / 2;
    for (const [unit, which] of [["ground", 0], ["rock", 1]] as const) {
      const raw = new Uint8ClampedArray(side * side * 4), grows = new Uint8ClampedArray(side * side * 4);
      for (let i = 0; i < side * side; i++) {
        const from = Math.floor(i / side) * 2 * GRID + (i % side) * 2;
        const color = (LANDS[land.region[from] >> 4] ?? LANDS[0])[which];
        raw.set([color >> 16, (color >> 8) & 255, color & 255, 255], i * 4);
        grows[i * 4] = land.region[from] & 1 ? growthOf(land.region[from] >> 4) * 255 : 0;
        grows[i * 4 + 3] = 255;
      }
      const soften = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
        const sharp = new OffscreenCanvas(side, side), soft = new OffscreenCanvas(side, side);
        sharp.getContext("2d")!.putImageData(new ImageData(pixels, side, side), 0, 0);
        const pen = soft.getContext("2d", { willReadFrequently: true })!;
        pen.drawImage(sharp, 0, 0);
        pen.filter = "blur(5px)";
        pen.drawImage(sharp, 0, 0);
        return pen.getImageData(0, 0, side, side).data;
      };
      const colors = new Uint8Array(soften(raw)), much = soften(grows);
      // How much grows there goes along with the colour.
      for (let i = 0; i < side * side; i++) colors[i * 4 + 3] = much[i * 4];
      this.texture(unit, colors, "RGBA8", "LINEAR", side);
    }
  }
  private castLight() {
    const { gl } = this;
    gl.useProgram(this.caster.program);
    gl.uniform3f(this.caster.at("sun"), ...this.day.sun);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.textures.light, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures.base);
    gl.viewport(0, 0, GRID, GRID);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.screen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(frame);
    this.stale = false;
  }

  setHour(hour: number) {
    this.day = dayAt(hour);
    this.stale = true;
    this.onChange();
  }
  /** What was explored, or null for everything. */
  setFog(fog: Uint8Array | null) {
    this.saved = !!fog;
    const pixels = new Uint8Array(fog ?? [255]);
    this.texture("fog", pixels, "R8", "LINEAR", Math.sqrt(pixels.length));
    this.onChange();
  }
  /** Squares to light up, from 0 to 1. */
  setHeat(cells: ReadonlyMap<number, number> | null) {
    this.lit = !!cells;
    const side = cells ? YIELD_GRID : 1, pixels = new Uint8Array(side * side);
    if (cells) for (const [cell, n] of cells) pixels[cell] = 40 + 215 * n;
    this.texture("heat", pixels, "R8", "NEAREST", side);
    this.onChange();
  }
  private setSlots() {
    this.texture("slots", new Uint8Array(this.slots), "R8UI", "NEAREST", TILES);
  }

  /** Keeps the fine ground around a place at hand. */
  private stock(x: number, v: number) {
    const now = performance.now();
    if (now < this.retry) return;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const tx = Math.floor(x / TILE) + dx, ty = Math.floor(v / TILE) + dy;
      if (tx < 0 || ty < 0 || tx >= TILES || ty >= TILES) continue;
      const key = `${tx}${ty}`, held = this.near.find((one) => one.key === key);
      if (held) {
        held.used = this.frame;
        continue;
      }
      let layer = this.near.length;
      if (layer >= NEAR_TILES) {
        const old = this.near.filter((one) => one.pixels && one.used !== this.frame).sort((a, b) => a.used - b.used)[0];
        if (!old) return;
        layer = this.near.indexOf(old);
        this.slots[Number(old.key[1]) * TILES + Number(old.key[0])] = NONE;
        this.setSlots();
      }
      const entry = (this.near[layer] = { key, pixels: null as Uint8Array | null, used: this.frame });
      readPicture(`d/${key}.webp`).then(
        (image) => {
          const pixels = reds(image);
          image.close();
          if (this.gone || this.near[layer] !== entry) return;
          const { gl } = this;
          entry.pixels = pixels;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.tiles);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SIDE, SIDE, 1, gl.RED, gl.UNSIGNED_BYTE, pixels);
          gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
          this.slots[ty * TILES + tx] = layer;
          this.setSlots();
          this.onChange();
        },
        () => {
          // The rougher ground stays until the next try.
          this.retry = performance.now() + 3000;
          if (this.near[layer] === entry) entry.pixels = new Uint8Array(0), entry.key = "--";
        },
      );
    }
  }

  /** The ground as it is drawn, as finely as it is known by now. */
  heightAt = (x: number, v: number): number => {
    const { heights, over } = this;
    if (!heights || !over) return 0;
    const slot = x >= 0 && v >= 0 && x < WORLD && v < WORLD ? this.slots[Math.floor(v / TILE) * TILES + Math.floor(x / TILE)] : NONE;
    const fine = slot === NONE ? null : this.near[slot].pixels;
    const d = (fine ? sample(fine, SIDE, (x % TILE) + 0.5, (v % TILE) + 0.5) : sample(over.pixels, over.side, (x / WORLD) * over.side - 0.5, (v / WORLD) * over.side - 0.5)) - 127.5;
    return heights.smoothAt(x, v) + (Math.sign(d) * Math.abs(d) ** 1.5) / 16;
  };

  draw(eye: Eye) {
    const { gl, land, sky } = this;
    const { width, height } = this.canvas;
    if (!this.ready || !this.tree || !width || !height) return;
    this.frame++;
    const above = Math.max(1, eye.y - this.heightAt(eye.x, eye.v));
    if (above < 2600) {
      // Ahead of the eye is what it looks at.
      const lead = Math.min(eye.reach, 700);
      this.stock(eye.x + Math.sin(eye.yaw) * lead, eye.v - Math.cos(eye.yaw) * lead);
    }
    const { right, up, ahead } = axes(eye);
    const lensY = eye.lens, lensX = (lensY * width) / height;
    const near = Math.min(200, Math.max(0.25, above * 0.12)), far = 42000;

    // Planes through the eye, looking inwards.
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([sx, sy]): Vec => {
      const edge = sx ? (1 + sx * eye.shift.x) * lensX : (1 + sy * eye.shift.y) * lensY;
      return [0, 1, 2].map((i) => ahead[i] * edge + sx * right[i] + sy * up[i]) as Vec;
    });
    const at: Vec = [eye.x, eye.y, eye.v];
    const seen = (x0: number, y0: number, v0: number, x1: number, y1: number, v1: number) =>
      sides.every((n) => dot(n, [n[0] > 0 ? x1 : x0, n[1] > 0 ? y1 : y0, n[2] > 0 ? v1 : v0]) >= dot(n, at));
    const list = new Float32Array(squares(this.tree, eye, seen));

    if (this.stale) this.castLight();
    const plants = this.small ? PLANTS_SMALL : PLANTS, high = above < plants.far * 1.3;
    const { day } = this;

    gl.viewport(0, 0, width, height);
    gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    UNITS.forEach((name, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(name === "tiles" ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, this.textures[name]);
    });
    for (const { program, at: place } of [land, sky, this.plants, this.shadows, this.grass]) {
      gl.useProgram(program);
      gl.uniform3f(place("right"), ...right);
      gl.uniform3f(place("up"), ...up);
      gl.uniform3f(place("ahead"), ...ahead);
      gl.uniform4f(place("lens"), lensX, lensY, near, far);
      gl.uniform2f(place("shift"), eye.shift.x, eye.shift.y);
      gl.uniform1f(place("time"), eye.time / 1000);
      gl.uniform3f(place("sun"), ...day.sun);
      gl.uniform3f(place("sunlight"), ...day.sunlight);
      gl.uniform3f(place("zenith"), ...day.zenith);
      gl.uniform3f(place("rim"), ...day.rim);
      gl.uniform1f(place("night"), day.night);
      gl.uniform3f(place("eye"), eye.x, eye.y, eye.v);
      gl.uniform1f(place("haze"), 0.42 / Math.max(6500, eye.reach * 1.9));
      gl.uniform1f(place("flame"), eye.flame);
      gl.uniform1f(place("cover"), eye.cover);
      gl.uniform1i(place("saved"), this.saved ? 1 : 0);
      gl.uniform1i(place("steps"), program === land.program ? (this.small ? 5 : 10) : 3);
      gl.uniform1f(place("trees"), high ? plants.far : 1);
    }
    gl.useProgram(land.program);
    gl.uniform1f(land.at("cells"), this.cells);
    gl.uniform1f(land.at("pixel"), (2 * lensY) / height);
    gl.uniform1i(land.at("lit"), this.lit ? 1 : 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.bindVertexArray(this.plane);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.list);
    gl.bufferData(gl.ARRAY_BUFFER, list, gl.DYNAMIC_DRAW);
    gl.drawElementsInstanced(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0, list.length / 4);
    if (high) this.drawPlants(eye, plants, seen);
    if (above < 45) this.drawGrass(eye);
    gl.useProgram(sky.program);
    gl.bindVertexArray(this.screen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private drawPlants(eye: Eye, { far, near }: typeof PLANTS, seen: (x0: number, y0: number, v0: number, x1: number, y1: number, v1: number) => boolean) {
    const { gl, heights } = this, lists = new Map<string, Float32Array[]>();
    const last = Math.ceil(WORLD / PLOT) - 1, clamp = (n: number) => Math.min(last, Math.max(0, Math.floor(n / PLOT)));
    let fresh = 0;
    for (let y = clamp(eye.v - far); y <= clamp(eye.v + far); y++) for (let x = clamp(eye.x - far); x <= clamp(eye.x + far); x++) {
      const x0 = x * PLOT, v0 = y * PLOT, gap = Math.hypot(Math.max(x0 - eye.x, 0, eye.x - x0 - PLOT), Math.max(v0 - eye.v, 0, eye.v - v0 - PLOT));
      if (gap > far || !seen(x0 - 10, 0, v0 - 10, x0 + PLOT + 10, 2600, v0 + PLOT + 10)) continue;
      const key = `${x} ${y}`;
      let plot = this.plots.get(key);
      if (!plot) {
        // Some with every picture, the closest first, so that none takes long.
        if (fresh >= 24 && gap > PLOT) {
          this.onChange();
          continue;
        }
        fresh++;
        this.plots.set(key, (plot = plant(heights!, x, y)));
      }
      for (const kind of KINDS) if (plot[kind].length) {
        const to = `${kind} ${gap < near ? 0 : 1}`;
        lists.get(to)?.push(plot[kind]) ?? lists.set(to, [plot[kind]]);
      }
    }
    const counts = [...lists].map(([name, parts]) => {
      const [kind, which] = name.split(" ") as [Kind, string], model = this.models[kind][Number(which)];
      const all = new Float32Array(parts.reduce((sum, one) => sum + one.length, 0));
      parts.reduce((at, one) => (all.set(one, at), at + one.length), 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, model.list);
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW);
      return { kind, model, many: all.length / 4 };
    });
    for (const { program, at } of [this.plants, this.shadows]) {
      const dark = program === this.shadows.program;
      gl.useProgram(program);
      gl.uniform1i(at("flat_"), dark ? 1 : 0);
      if (dark) {
        // Where shadows overlap it gets no darker: each pixel is written once.
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.EQUAL, 0, 255);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
        gl.depthMask(false);
      }
      for (const { kind, model, many } of counts) {
        gl.uniform1i(at("kind"), KINDS.indexOf(kind));
        gl.bindVertexArray(model.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, model.count, gl.UNSIGNED_SHORT, 0, many);
      }
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.STENCIL_TEST);
    gl.depthMask(true);
    if (this.plots.size > 2400) for (const key of [...this.plots.keys()].slice(0, 800)) this.plots.delete(key);
  }
  private drawGrass(eye: Eye) {
    const { gl, grass } = this, { apart } = GRASS, side = this.small ? 120 : GRASS.side;
    // Most of it in front of the eye.
    const lead = side * apart * 0.3 * Math.cos(eye.pitch);
    const x = Math.floor((eye.x + Math.sin(eye.yaw) * lead) / apart - side / 2), v = Math.floor((eye.v - Math.cos(eye.yaw) * lead) / apart - side / 2);
    gl.useProgram(grass.program);
    gl.uniform2f(grass.at("from"), x, v);
    gl.uniform1f(grass.at("side"), side);
    gl.uniform1f(grass.at("apart"), apart);
    gl.bindVertexArray(this.blade);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 27, side * side);
  }

  dispose() {
    this.gone = true;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

const reds = (image: ImageBitmap): Uint8Array => {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0);
  const { data } = pen.getImageData(0, 0, image.width, image.height);
  const out = new Uint8Array(image.width * image.height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4];
  return out;
};
const sample = (pixels: Uint8Array, side: number, x: number, y: number) => {
  const a = Math.min(side - 1.001, Math.max(0, x)), b = Math.min(side - 1.001, Math.max(0, y));
  const i = Math.floor(a), k = Math.floor(b), f = a - i, g = b - k, at = k * side + i;
  return (pixels[at] * (1 - f) + pixels[at + 1] * f) * (1 - g) + (pixels[at + side] * (1 - f) + pixels[at + side + 1] * f) * g;
};
