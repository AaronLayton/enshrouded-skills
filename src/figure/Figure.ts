// The character in the middle of the Character page, wearing the build's armour.
import { FRAGMENT, VERTEX } from "./shaders";
import { STANCE, Skeleton, type Bone, type Turn } from "./skeleton";

type Model = { p: [vertices: number, indices: number, material: number][]; o: number[]; s: number[] };
type Data = {
  /** [model, body parts it hides, three colours as 0xBBGGRR] */
  items: Record<string, number[]>;
  body: number[][];
  /** What a character can look like: [head, which body], the bodies, hair and beards. */
  faces: Record<string, [head: number, body: number]>;
  bodies: number[][][];
  hairs: Record<string, number>;
  /** A tint, or for hair its eight shades. */
  colors: Record<string, number | number[]>;
  models: Model[];
  /** [u scale, v scale, tinted, cut out, two-sided] */
  materials: [number, number, 0 | 1, 0 | 1, 0 | 1][];
  bones: Bone[];
};
type Part = { vao: WebGLVertexArrayObject; count: number; material: number };
type Look = { albedo: WebGLTexture; surface: WebGLTexture; rough: WebGLTexture; tint: WebGLTexture };
/** Who wears it, as a save names it. */
export type Person = { face: number; hair: number; beard: number; colors: [hair: number, beard: number, skin: number, brow: number, eye: number] };
type Dressed = { base: number; shades: number[] | null; piece: number[] };
type Worn = { base: Float32Array; shades: Float32Array | null; model: Model; parts: Part[]; looks: Look[]; colors: Float32Array };

const TILE = 256, MASK = 512;
const WHITE = 0xffffff;
const HEAD = 0, HAIR = 1, BEARD = 3;
/** Skin and hair come white, for the player to colour. Linear, like all tints. */
const SKIN_COLOR = 0x4a68a0, HAIR_COLOR = 0x0c1a38;
const FACING = 0.3;

const rgb = (...colors: number[]) => Float32Array.from(colors.flatMap((c) => [0, 8, 16].map((shift) => ((c >> shift) & 255) / 255)));
const once = <K, V>(make: (key: K) => Promise<V>) => {
  const made = new Map<K, Promise<V>>();
  return (key: K): Promise<V> => {
    let value = made.get(key);
    if (!value) {
      value = make(key);
      made.set(key, value);
      value.catch(() => made.delete(key));
    }
    return value;
  };
};
const fetched = async (path: string) => {
  const response = await fetch(`/figure/${path}?v=${__FIGURE__}`);
  if (!response.ok) throw new Error(`Could not load ${path}: ${response.status}`);
  return response;
};

export class Figure {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private at: Record<string, WebGLUniformLocation | null> = {};
  private bones: WebGLBuffer;
  private skeleton: Skeleton | null = null;
  private data: Promise<Data>;
  private worn: Worn[] = [];
  private wanted = 0;
  private frame = 0;
  private angle = FACING;
  private spin = 0;
  private held = false;
  private last = 0;
  private gone = false;
  private still = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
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
    ["aPosition", "aNormal", "aUv", "aJoints", "aWeights"].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    this.program = program;
    for (const name of ["uView", "uProjection", "uLow", "uSpan", "uScale", "uColors", "uCut", "uAlbedo", "uSurface", "uRough", "uTint", "uBase", "uHair", "uFade", "uShades"]) this.at[name] = gl.getUniformLocation(program, name);
    gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, "Bones"), 0);
    this.bones = gl.createBuffer()!;
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.bones);
    gl.bufferData(gl.UNIFORM_BUFFER, 306 * 16, gl.DYNAMIC_DRAW);
    this.data = fetched("data.json").then((r) => r.json());
  }

  /** Dresses the figure. The old clothes stay on until the new ones are in. */
  async wear(ids: readonly number[], person: Person | null = null) {
    const turn = ++this.wanted;
    const data = await this.data;
    this.skeleton ??= new Skeleton(data.bones);
    const pieces = ids.flatMap((id) => (data.items[id] ? [data.items[id]] : []));
    const hidden = pieces.reduce((bits, [, hides]) => bits | hides, 0);
    // The game squeezes hair under a hat; here it goes.
    const hat = pieces.some(([model]) => data.models[model].o[1] > 1.4);
    const body = this.body(data, person).filter(({ part }) => !(hidden & (1 << part)) && !(hat && part === HAIR));
    const all: Dressed[] = [...body, ...pieces.map((piece) => ({ base: WHITE, shades: null, piece }))];
    const worn = await Promise.all(
      all.map(async ({ base, shades, piece: [number, , ...colors] }): Promise<Worn> => {
        const model = data.models[number];
        const [parts, looks] = await Promise.all([this.mesh(number), Promise.all(model.p.map(([, , material]) => this.look(material)))]);
        return { model, parts, looks, shades: shades && rgb(...shades), base: rgb(base), colors: rgb(...[0, 1, 2].map((i) => colors[i] ?? WHITE)) };
      }),
    );
    if (this.gone || turn !== this.wanted) return;
    this.worn = worn;
    this.materials = data.materials;
    this.draw();
  }
  private materials: Data["materials"] = [];

  /** The body of whoever wears it: the save's character, or someone plain. */
  private body(data: Data, person: Person | null): (Dressed & { part: number })[] {
    const face = person && data.faces[person.face];
    if (!face) return data.body.map(([model, part]) => ({ part, base: part === HAIR ? HAIR_COLOR : WHITE, shades: null, piece: [model, 0, SKIN_COLOR] }));
    const [hair, beard, skin, brow, eye] = person.colors.map((id) => data.colors[id]);
    const one = (color: number | number[] | undefined, other: number) => (typeof color === "number" ? color : other);
    const tints = [one(skin, SKIN_COLOR), one(brow, HAIR_COLOR), one(eye, WHITE)];
    const grown = (part: number, id: number, color: number | number[] | undefined) =>
      data.hairs[id] === undefined ? [] : [{ part, base: one(color, WHITE), shades: Array.isArray(color) ? color : null, piece: [data.hairs[id], 0] }];
    return [
      { part: HEAD, base: WHITE, shades: null, piece: [face[0], 0, ...tints] },
      ...data.bodies[face[1]].map(([part, model]) => ({ part, base: WHITE, shades: null, piece: [model, 0, ...tints] })),
      ...grown(HAIR, person.hair, hair),
      ...grown(BEARD, person.beard, beard),
    ];
  }

  private mesh = once(async (number: number): Promise<Part[]> => {
    const { gl } = this;
    const [{ models }, file] = await Promise.all([this.data, fetched(`m/${number}.bin`)]);
    const bytes = await new Response(file.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    let from = 0;
    const take = (size: number) => new Uint8Array(bytes, (from += size) - size, size);
    // Stored one component after another; the GPU wants them side by side.
    const weave = (size: number, parts: number, width: number) => {
      const flat = take(size * parts * width);
      const woven = new Uint8Array(flat.length);
      for (let i = 0; i < size; i++) for (let p = 0; p < parts; p++) for (let b = 0; b < width; b++) woven[(i * parts + p) * width + b] = flat[(p * size + i) * width + b];
      return woven;
    };
    return models[number].p.map(([vertices, count, material]) => {
      const position = weave(vertices, 3, 2), uv = take(vertices * 4), index = take(count * 2);
      const normal = weave(vertices, 3, 1), joints = weave(vertices, 4, 1), weights = weave(vertices, 4, 1);
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const attribute = (i: number, data: Uint8Array, size: number, type: number, scaled = true) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        if (i === 3) gl.vertexAttribIPointer(i, size, type, 0, 0);
        else gl.vertexAttribPointer(i, size, type, scaled, 0, 0);
      };
      attribute(0, position, 3, gl.UNSIGNED_SHORT);
      attribute(1, normal, 3, gl.BYTE);
      attribute(2, uv, 2, gl.HALF_FLOAT, false);
      attribute(3, joints, 4, gl.UNSIGNED_BYTE);
      attribute(4, weights, 4, gl.UNSIGNED_BYTE);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, count, material };
    });
  });

  private look = once(async (number: number): Promise<Look> => {
    const picture = async (name: string) => createImageBitmap(await (await fetched(`t/${name}.webp`)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const [, , tinted] = (await this.data).materials[number];
    const [albedo, grey, masks] = await Promise.all([picture(`${number}a`), picture(`${number}b`), tinted ? picture(`${number}c`) : null]);
    // Grey tiles lie side by side in a picture; the shader wants them as channels.
    const join = (source: ImageBitmap, size: number, tiles: readonly number[]) => {
      const sheet = new OffscreenCanvas(source.width, size).getContext("2d", { willReadFrequently: true })!;
      sheet.drawImage(source, 0, 0);
      const pixels = new Uint32Array(sheet.getImageData(0, 0, source.width, size).data.buffer);
      const out = new Uint8Array(size * size * 4);
      tiles.forEach((tile, channel) => {
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out[(y * size + x) * 4 + channel] = pixels[y * source.width + tile * size + x] & 255;
      });
      return this.texture(out, size);
    };
    return { albedo: this.texture(albedo), surface: join(grey, TILE, [0, 1, 4, 2]), rough: join(grey, TILE, [3]), tint: masks ? join(masks, MASK, [0, 1, 2]) : this.texture(new Uint8Array(4), 1) };
  });

  private texture(source: ImageBitmap | Uint8Array, size = 1): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (source instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return texture;
  }

  hold(held: boolean) {
    this.held = held;
  }
  turn(radians: number) {
    this.angle += radians;
    this.spin = radians * 60;
    if (this.still.matches) this.draw();
  }

  start() {
    if (this.frame || this.gone) return;
    const step = (now: number) => {
      const passed = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (!this.held) {
        this.angle += this.spin * passed;
        this.spin *= Math.exp(-passed * 5);
      }
      this.draw(now);
      this.frame = this.still.matches && Math.abs(this.spin) < 0.01 && !this.held ? 0 : requestAnimationFrame(step);
    };
    this.last = performance.now();
    this.frame = requestAnimationFrame(step);
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
  dispose() {
    this.gone = true;
    this.stop();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private draw(now = 0) {
    const { gl, canvas, skeleton } = this;
    const scale = Math.min(2, devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * scale), height = Math.round(canvas.clientHeight * scale);
    if (!width || !height || !skeleton || gl.isContextLost()) return;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.frontFace(gl.CW);

    const breath = this.still.matches ? 0 : Math.sin(now / 1100);
    skeleton.pose([...STANCE, ...BREATH.map(([bone, axis, degrees]): Turn => [bone, axis, degrees * breath])]);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.bones);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, skeleton.out);

    // Framed like the game: the whole figure, seen from chest height.
    const away = 7.2, tall = 2.32, centre = 1.06;
    const f = (away * 2) / tall, near = 3, far = 12;
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.at.uView, false, [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, -centre, -away, 1]);
    gl.uniformMatrix4fv(this.at.uProjection, false, [(f * height) / width, 0, 0, 0, 0, f, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0]);
    gl.uniform1i(this.at.uAlbedo, 0);
    gl.uniform1i(this.at.uSurface, 1);
    gl.uniform1i(this.at.uRough, 2);
    gl.uniform1i(this.at.uTint, 3);
    for (const { model, parts, looks, base, shades, colors } of this.worn) {
      gl.uniform1i(this.at.uHair, shades ? 1 : 0);
      if (shades) gl.uniform3fv(this.at.uShades, shades);
      gl.uniform3fv(this.at.uLow, model.o);
      gl.uniform3fv(this.at.uSpan, model.s);
      gl.uniform3fv(this.at.uColors, colors);
      gl.uniform3fv(this.at.uBase, base);
      parts.forEach(({ vao, count, material }, i) => {
        const [u, v, , cut, both] = this.materials[material];
        gl.uniform2f(this.at.uScale, u, v);
        gl.uniform1i(this.at.uCut, cut);
        (both ? gl.disable : gl.enable).call(gl, gl.CULL_FACE);
        [looks[i].albedo, looks[i].surface, looks[i].rough, looks[i].tint].forEach((texture, unit) => {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, texture);
        });
        gl.bindVertexArray(vao);
        const draw = () => gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
        if (!cut || !shades) return draw();
        // Strands and stubble cover part of a pixel. That leaves the canvas
        // itself see-through, so what was drawn is made solid again.
        gl.uniform1i(this.at.uFade, 1);
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        draw();
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.uniform1i(this.at.uFade, 0);
        gl.colorMask(false, false, false, true);
        gl.depthFunc(gl.EQUAL);
        draw();
        gl.depthFunc(gl.LESS);
        gl.colorMask(true, true, true, true);
      });
    }
    gl.bindVertexArray(null);
  }
}
const BREATH: readonly Turn[] = [[13, [1, 0, 0], 0.5], [17, [1, 0, 0], -0.5]];
