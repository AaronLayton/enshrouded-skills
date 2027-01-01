// Draws the map itself the way the game does: land coloured by its height,
// contour lines every ten metres, shroud tinted by how deep and how deadly it
// is, and a dark cloud over what was not explored.
import { GRID, WORLD, picture, readPicture } from "./data";

/** Pixels per metre at a zoom of 1, on a screen 1440 pixels high. */
export const PER_ZOOM = 4 / 15;
const TILES = 10;
const TILE = WORLD / TILES;
/** Tiles are drawn from here on; further out the whole world's picture is as sharp. */
const SHARP_FROM = 0.3;
const MOST_TILES = 36;

const VERTEX = `#version 300 es
layout(location=0) in vec2 corner;
uniform vec4 box; // world x, v, width, height
uniform vec4 view; // centre x, v, and half the screen in metres
out vec2 world;
out vec2 tileUv;
void main() {
  world = box.xy + corner * box.zw;
  tileUv = (corner * 1024.0 + 1.0) / 1026.0;
  vec2 p = (world - view.xy) / view.zw;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D base, detail, zone, ramps, shroud, deadly, noise, fog;
uniform bool sharp;
uniform float zoom;     // the game's zoom scale
uniform float line;     // how wide a contour is, in pixels
uniform float flame;    // the Flame level
uniform float pulse;    // 0-1
uniform float cover;    // how much the cloud hides
uniform bool saved;     // whether a save says what was explored
uniform vec3 drift;
in vec2 world;
in vec2 tileUv;
out vec4 result;
const float WORLD = ${WORLD}.0;
const float GRID = ${GRID}.0;

float heightAt(ivec2 p) {
  vec4 t = texelFetch(base, clamp(p, ivec2(0), ivec2(int(GRID) - 1)), 0);
  return (t.r * 255.0 * 256.0 + t.g * 255.0) / 16.0;
}
vec3 ramp(float at, float length, int row) {
  float x = clamp(at, 0.0, 1.0) * length - 0.5;
  int a = int(clamp(floor(x), 0.0, length - 1.0)), b = int(clamp(floor(x) + 1.0, 0.0, length - 1.0));
  return mix(texelFetch(ramps, ivec2(a, row), 0).rgb, texelFetch(ramps, ivec2(b, row), 0).rgb, clamp(fract(x), 0.0, 1.0));
}
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toScreen(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

// How dark a line of this rank is: 0 is the finest shown at this zoom.
float weight(float rank) {
  return rank < -1.0 ? 0.0 : rank < 0.0 ? mix(0.0, 0.3, rank + 1.0) : rank < 1.0 ? mix(0.3, 0.5, rank) : rank < 2.0 ? mix(0.5, 0.9, rank - 1.0) : 0.9;
}
void main() {
  vec2 at = world / WORLD;
  vec2 cell = at * GRID - 0.5;
  ivec2 c = ivec2(floor(cell));
  vec2 f = fract(cell);
  float low = mix(mix(heightAt(c), heightAt(c + ivec2(1, 0)), f.x), mix(heightAt(c + ivec2(0, 1)), heightAt(c + ivec2(1, 1)), f.x), f.y);
  float d = texture(detail, sharp ? tileUv : at).r * 255.0 - 127.5;
  float h = low + sign(d) * pow(abs(d), 1.5) / 16.0;

  vec3 color = ramp(h / 1024.0, 151.0, 0);
  float slope = length(vec2(dFdx(h), dFdy(h))); // metres per pixel
  float ink = 0.0;
  float finest = max(0.0, log2(6.0 / zoom));
  for (int i = 0; i < 9; i++) {
    float every = 10.0 * exp2(float(i));
    float w = weight(float(i) - finest);
    // Lines closer than this would run into one dark patch.
    float room = every / max(slope, 1e-4);
    w *= smoothstep(1.5, 5.0, room);
    if (w <= 0.0) continue;
    float off = abs(fract((h - 0.5) / every + 0.5) - 0.5) * every;
    float px = off / max(slope, 0.004);
    ink = max(ink, w * (1.0 - smoothstep(line * 0.5 - 0.5, line * 0.5 + 0.5, px)));
  }
  color = mix(color, ramp(h / 1024.0, 128.0, 1), ink);

  float depth = texture(zone, at).r;
  float level = floor(texelFetch(zone, ivec2(at * vec2(textureSize(zone, 0))), 0).g * 17.0 + 0.5);
  bool outside = (level > 15.5 && depth > 0.99) || at != clamp(at, 0.0, 1.0);
  if (depth > 0.0) {
    // Two copies of one pattern, each a quarter of the world wide, drift over each other.
    vec2 one = world / (WORLD / 4.0) + vec2(0.094, 0.169) + drift.xy, two = world / (WORLD / 4.0) + vec2(0.61, 0.43) - drift.yx;
    vec3 edge = ramp(depth, 32.0, 2);
    vec3 land = toLinear(color), tinted = level > flame + 0.5
      ? mix(land, (toLinear(texture(deadly, one).rgb) + toLinear(texture(deadly, two).rgb)) * 0.5, mix(0.25, 0.35, pulse))
      : land * 0.94 + (toLinear(texture(shroud, one).rgb) + toLinear(texture(shroud, two).rgb)) * mix(0.085, 0.105, pulse) + vec3(0.004, 0.019, 0.016);
    color = toScreen(mix(land, tinted, edge));
  }

  float cloud = texture(noise, world / 620.0 + drift.xy).r * texture(noise, world.yx / 540.0 - drift.yx).r;
  // The save keeps how clearly each place was seen, and the game shows just that.
  // Past the edge is nothing but deadly shroud, and cloud where nobody went.
  float hidden = (1.0 - texture(fog, at).r) * (outside ? 1.0 : cover);
  if (outside && !saved) hidden = 1.0;
  result = vec4(mix(color, vec3(0.165 + 0.13 * cloud), hidden), 1.0);
}`;

export type View = {
  /** The middle of the screen, in metres. */
  x: number;
  v: number;
  /** Screen pixels (real ones) per metre, and the game's zoom scale that is. */
  scale: number;
  zoom: number;
  /** How many real pixels one of the game's 1440p pixels is. */
  unit: number;
  flame: number;
  cover: number;
  time: number;
};

const UNITS = ["base", "detail", "zone", "ramps", "shroud", "deadly", "noise", "fog"] as const;

export class Ground {
  private gl: WebGL2RenderingContext;
  private uniform: (name: string) => WebGLUniformLocation | null;
  private textures = {} as Record<(typeof UNITS)[number], WebGLTexture>;
  private tiles = new Map<string, { texture: WebGLTexture | null; used: number }>();
  private frame = 0;
  private gone = false;
  private saved = false;
  ready = false;

  constructor(private canvas: HTMLCanvasElement, private onChange: () => void) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.gl = gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    const places = new Map<string, WebGLUniformLocation | null>();
    this.uniform = (name) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name)!;
    };
    UNITS.forEach((name, i) => gl.uniform1i(this.uniform(name), i));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.setFog(null);
  }

  load = async () => {
    const { gl } = this;
    const [base, detail, zone, ramps, shroud, deadly, noise] = await Promise.all(
      ["base.webp", "detail.webp", "zone.webp", "ramps.webp", "shroud.webp", "deadly.webp", "noise.webp"].map((file) => picture(file)),
    );
    if (this.gone) return;
    this.textures.base = this.texture(base, gl.RGBA8, gl.NEAREST);
    this.textures.ramps = this.texture(ramps, gl.RGBA8, gl.NEAREST);
    this.textures.zone = this.texture(zone, gl.RGBA8, gl.LINEAR);
    this.textures.detail = this.texture(detail, gl.R8, gl.LINEAR_MIPMAP_LINEAR);
    this.textures.noise = this.texture(noise, gl.R8, gl.LINEAR_MIPMAP_LINEAR, true);
    this.textures.shroud = this.texture(shroud, gl.RGBA8, gl.LINEAR_MIPMAP_LINEAR, true);
    this.textures.deadly = this.texture(deadly, gl.RGBA8, gl.LINEAR_MIPMAP_LINEAR, true);
    this.ready = true;
    this.onChange();
  };

  private texture(source: ImageBitmap | Uint8Array, format: number, filter: number, repeat = false): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const channels = format === gl.R8 ? gl.RED : gl.RGBA;
    if (source instanceof Uint8Array) {
      const side = Math.sqrt(source.length);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, side, side, 0, channels, gl.UNSIGNED_BYTE, source);
    } else gl.texImage2D(gl.TEXTURE_2D, 0, format, channels, gl.UNSIGNED_BYTE, source);
    const mips = filter === gl.LINEAR_MIPMAP_LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  }

  /** What was explored, or null for everything. */
  setFog(fog: Uint8Array | null) {
    this.saved = !!fog;
    if (this.textures.fog) this.gl.deleteTexture(this.textures.fog);
    this.textures.fog = this.texture(fog ?? new Uint8Array([255]), this.gl.R8, this.gl.LINEAR);
    this.onChange();
  }

  private tile(x: number, y: number): WebGLTexture | null {
    const key = `${x}${y}`;
    const tile = this.tiles.get(key);
    if (tile) {
      tile.used = this.frame;
      return tile.texture;
    }
    const entry: { texture: WebGLTexture | null; used: number } = { texture: null, used: this.frame };
    this.tiles.set(key, entry);
    readPicture(`d/${key}.webp`).then(
      (image) => {
        if (!this.gone && this.tiles.get(key) === entry) entry.texture = this.texture(image, this.gl.R8, this.gl.LINEAR_MIPMAP_LINEAR);
        image.close();
        this.onChange();
      },
      // Tried again once it is next looked at; the overview shows until then.
      () => setTimeout(() => this.tiles.delete(key), 3000),
    );
    return null;
  }

  draw(view: View) {
    const { gl, uniform } = this;
    const { width, height } = this.canvas;
    if (!this.ready || !width || !height) return;
    this.frame++;
    gl.viewport(0, 0, width, height);
    const halfX = width / 2 / view.scale, halfY = height / 2 / view.scale;
    gl.uniform4f(uniform("view"), view.x, view.v, halfX, halfY);
    gl.uniform1f(uniform("zoom"), view.zoom);
    gl.uniform1f(uniform("line"), Math.max(1, 1.5 * view.unit));
    gl.uniform1f(uniform("flame"), view.flame);
    gl.uniform1f(uniform("pulse"), 0.5 - 0.5 * Math.cos((view.time / 3000) * 2 * Math.PI));
    gl.uniform1f(uniform("cover"), view.cover);
    gl.uniform1i(uniform("saved"), this.saved ? 1 : 0);
    gl.uniform3f(uniform("drift"), view.time / 260000, view.time / 410000, 0);
    UNITS.forEach((name, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[name]);
    });
    gl.uniform1i(uniform("sharp"), 0);
    // A little past the edges, where there is only cloud.
    gl.uniform4f(uniform("box"), view.x - halfX, view.v - halfY, halfX * 2, halfY * 2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (view.scale < SHARP_FROM) return;
    gl.uniform1i(uniform("sharp"), 1);
    gl.activeTexture(gl.TEXTURE1);
    const first = (at: number) => Math.max(0, Math.floor(at / TILE)), last = (at: number) => Math.min(TILES - 1, Math.floor(at / TILE));
    for (let y = first(view.v - halfY); y <= last(view.v + halfY); y++) {
      for (let x = first(view.x - halfX); x <= last(view.x + halfX); x++) {
        const texture = this.tile(x, y);
        if (!texture) continue;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform4f(uniform("box"), x * TILE, y * TILE, TILE, TILE);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    if (this.tiles.size > MOST_TILES) {
      const old = [...this.tiles].filter(([, t]) => t.texture && t.used !== this.frame).sort((a, b) => a[1].used - b[1].used);
      for (const [key, { texture }] of old.slice(0, this.tiles.size - MOST_TILES)) {
        gl.deleteTexture(texture);
        this.tiles.delete(key);
      }
    }
  }

  dispose() {
    this.gone = true;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
