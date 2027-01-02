// Trees, bushes and grass for the landscape, made here from scratch. They
// dress the land; they are not where the game has its own.
import { GRID, WORLD, type Land } from "./data";

/** Corners of [x, y, z, nx, ny, nz, leaf, dim]: leaf 0 is wood, dim is how little light gets in. */
export type Mesh = { corners: Float32Array<ArrayBuffer>; faces: Uint16Array<ArrayBuffer> };
export const KINDS = ["fir", "broad", "bare", "bush"] as const;
export type Kind = (typeof KINDS)[number];
/** How much grows in a region by number, and how much of it is of each kind. */
const GROWTH: readonly (readonly number[])[] = [
  [0, 1, 0, 0, 0], [0.62, 0.3, 0.55, 0, 0.15], [0.14, 0, 0.1, 0.25, 0.65], [0.85, 0.45, 0.4, 0, 0.15], [0.26, 0, 0.35, 0.1, 0.55],
  [0.9, 0.1, 0.75, 0, 0.15], [0.42, 1, 0, 0, 0], [0.55, 0.1, 0.1, 0.65, 0.15], [0.16, 0, 0, 0.9, 0.1],
];
export const growthOf = (region: number): number => (GROWTH[region] ?? GROWTH[0])[0];

const fract = (n: number) => n - Math.floor(n);
/** The same numbers the shaders get, so that woods are where the ground is dark with them. */
export const hash = (x: number, y: number): number => {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
};
const noise = (x: number, y: number) => {
  const i = Math.floor(x), k = Math.floor(y), f = x - i, g = y - k, u = f * f * (3 - 2 * f), w = g * g * (3 - 2 * g);
  return (hash(i, k) * (1 - u) + hash(i + 1, k) * u) * (1 - w) + (hash(i, k + 1) * (1 - u) + hash(i + 1, k + 1) * u) * w;
};
/** How wooded a place is, from 0 to 1; WOODS below says the same. */
export const woods = (x: number, v: number, much: number): number => {
  const n = noise(x / 140, v / 140) * 0.65 + noise(x / 43, v / 43) * 0.35, t = Math.min(1, Math.max(0, (n - (0.72 - much * 0.42)) / 0.16));
  return much > 0.01 ? t * t * (3 - 2 * t) : 0;
};
export const WOODS = `
float woods(vec2 w, float much) {
  float n = noise(w / 140.0) * 0.65 + noise(w / 43.0) * 0.35;
  return much > 0.01 ? smoothstep(0.0, 1.0, (n - (0.72 - much * 0.42)) / 0.16) : 0.0;
}`;

// ---- shapes

const build = () => {
  const corners: number[] = [], faces: number[] = [];
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, leaf: number, dim: number) => {
    const n = Math.hypot(nx, ny, nz) || 1;
    corners.push(x, y, z, nx / n, ny / n, nz / n, leaf, dim);
    return corners.length / 8 - 1;
  };
  /** A branch or trunk from here to there. */
  const limb = (a: readonly number[], b: readonly number[], thick: number, thin: number, around: number) => {
    const d = b.map((n, i) => n - a[i]), size = Math.hypot(...d), [x, y, z] = d.map((n) => n / size);
    const s = Math.abs(y) < 0.9 ? [z, 0, -x] : [0, -z, y], k = Math.hypot(...s), u = s.map((n) => n / k), w = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
    const first = corners.length / 8;
    for (let i = 0; i <= around; i++) {
      const c = Math.cos((i / around) * 2 * Math.PI), e = Math.sin((i / around) * 2 * Math.PI), n = [0, 1, 2].map((q) => u[q] * c + w[q] * e);
      put(a[0] + n[0] * thick, a[1] + n[1] * thick, a[2] + n[2] * thick, n[0], n[1], n[2], 0, 0.45);
      put(b[0] + n[0] * thin, b[1] + n[1] * thin, b[2] + n[2] * thin, n[0], n[1], n[2], 0, 0.25);
    }
    for (let i = 0; i < around; i++) faces.push(first + i * 2, first + i * 2 + 1, first + i * 2 + 2, first + i * 2 + 2, first + i * 2 + 1, first + i * 2 + 3);
  };
  /** A lump of leaves, uneven all round. */
  const lump = (x: number, y: number, z: number, wide: number, high: number, rows: number, around: number, seed: number) => {
    const first = corners.length / 8;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= around; i++) {
      const a = (i / around) * 2 * Math.PI, b = (j / rows) * Math.PI, nx = Math.sin(b) * Math.cos(a), ny = Math.cos(b), nz = Math.sin(b) * Math.sin(a);
      const r = 0.8 + 0.38 * (j % rows ? hash(seed + (i % around) * 7.3, j * 3.1) : 0.5);
      put(x + nx * wide * r, y + ny * high * r, z + nz * wide * r, nx, ny + 0.25, nz, 1, 0.5 - 0.5 * ny);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < around; i++) {
      const a = first + j * (around + 1) + i, b = a + around + 1;
      faces.push(a, a + 1, b, b, a + 1, b + 1);
    }
  };
  /** One skirt of a fir: hanging, with a ragged hem. */
  const skirt = (y: number, high: number, wide: number, around: number, seed: number) => {
    const first = corners.length / 8;
    for (let i = 0; i <= around; i++) {
      const a = ((i % around) / around) * 2 * Math.PI, out = i % 2 ? 1 : 0.68, r = wide * out * (0.86 + 0.28 * hash(seed, i % around)), c = Math.cos(a), s = Math.sin(a);
      put(c * wide * 0.06, y + high, s * wide * 0.06, c, 0.8, s, 1, 0.5);
      put(c * r, y - (i % 2 ? high * 0.14 : 0), s * r, c, 0.55, s, 1, i % 2 ? 0 : 0.45);
    }
    for (let i = 0; i < around; i++) faces.push(first + i * 2, first + i * 2 + 2, first + i * 2 + 1, first + i * 2 + 1, first + i * 2 + 2, first + i * 2 + 3);
  };
  return { limb, lump, skirt, done: (): Mesh => ({ corners: new Float32Array(corners), faces: new Uint16Array(faces) }) };
};
/** About a metre high each, near and far. */
export const shapes = (): Record<Kind, [near: Mesh, far: Mesh]> => {
  const make = (draw: (b: ReturnType<typeof build>) => void) => {
    const b = build();
    draw(b);
    return b.done();
  };
  const fir = (rows: number, around: number) => make(({ limb, skirt }) => {
    limb([0, -0.06, 0], [0, 0.5, 0], 0.022, 0.012, 5);
    for (let i = 0; i < rows; i++) {
      const t = i / rows;
      skirt(0.13 + t * 0.72, (1.55 / rows) * (1 - t * 0.35), 0.235 * (1 - t) ** 0.85 + 0.025, around, i * 5.7 + 1);
    }
  });
  const LUMPS = [[0, 0.7, 0, 0.25, 0.23], [0.17, 0.56, 0.06, 0.19, 0.16], [-0.16, 0.58, 0.09, 0.18, 0.16], [0.02, 0.55, -0.18, 0.19, 0.16], [-0.07, 0.83, -0.05, 0.16, 0.14], [0.1, 0.77, 0.13, 0.15, 0.13]] as const;
  const broad = (many: number, rows: number, around: number) => make(({ limb, lump }) => {
    limb([0, -0.06, 0], [0.01, 0.5, 0.01], 0.034, 0.018, 6);
    if (many > 1) for (const [x, y, z] of LUMPS.slice(1, 4)) limb([0, 0.34, 0], [x, y, z], 0.016, 0.007, 4);
    if (many > 1) LUMPS.slice(0, many).forEach(([x, y, z, w, h], i) => lump(x, y, z, w, h, rows, around, i * 13 + 2));
    else lump(0, 0.67, 0, 0.32, 0.29, rows, around, 4);
  });
  const bare = (many: number) => make(({ limb }) => {
    limb([0, -0.05, 0], [0.03, 0.45, 0.02], 0.034, 0.022, 6);
    limb([0.03, 0.45, 0.02], [-0.03, 0.95, -0.03], 0.022, 0.004, 5);
    for (let i = 0; i < many; i++) {
      const a = i * 2.4, from = 0.3 + (i / many) * 0.5, out = 0.34 * (1 - from * 0.65), y = from + 0.12 + 0.1 * hash(i, 3);
      const tip = [Math.cos(a) * out, y, Math.sin(a) * out];
      limb([0.02, from, 0.01], tip, 0.012, 0.005, 3);
      limb(tip, [tip[0] * 1.35, y + 0.12, tip[2] * 1.35 + 0.04], 0.005, 0.002, 3);
    }
  });
  const bush = (rows: number, around: number) => make(({ lump }) => {
    lump(0, 0.38, 0, 0.5, 0.42, rows, around, 8);
    lump(0.34, 0.26, 0.16, 0.32, 0.3, rows, around, 21);
  });
  return { fir: [fir(8, 14), fir(4, 8)], broad: [broad(6, 6, 9), broad(1, 4, 7)], bare: [bare(9), bare(5)], bush: [bush(5, 9), bush(3, 6)] };
};

// ---- where they stand

export const PLOT = 128;
const APART = 8;
/** [x, v, height, tint] of each, kind by kind. */
export type Plot = Record<Kind, Float32Array<ArrayBuffer>>;
export const plant = (land: Pick<Land, "smoothAt" | "region">, px: number, pv: number): Plot => {
  const out: Record<Kind, number[]> = { fir: [], broad: [], bare: [], bush: [] };
  const many = PLOT / APART;
  for (let j = 0; j < many; j++) for (let i = 0; i < many; i++) {
    const a = px * many + i, b = pv * many + j;
    const x = (a + 0.1 + 0.8 * hash(a, b + 0.5)) * APART, v = (b + 0.1 + 0.8 * hash(a + 0.5, b)) * APART;
    if (x >= WORLD || v >= WORLD) continue;
    const raw = land.region[Math.floor((v / WORLD) * GRID) * GRID + Math.floor((x / WORLD) * GRID)];
    if (!(raw & 1)) continue;
    const growth = GROWTH[raw >> 4] ?? GROWTH[0], here = woods(x, v, growth[0]);
    const roll = hash(a + 31, b + 77);
    // Now and then one stands alone.
    if (roll > here * 0.62 + growth[0] * 0.035) continue;
    const y = land.smoothAt(x, v), steep = Math.hypot(land.smoothAt(x + 6, v) - y, land.smoothAt(x, v + 6) - y) / 6;
    if (steep > 0.62 || y > 1720) continue;
    let pick = hash(a + 91, b + 13), kind = 0;
    while (kind < 3 && pick > growth[kind + 1]) pick -= growth[++kind];
    const name = KINDS[kind], size = { fir: 13, broad: 10.5, bare: 8.5, bush: 2 }[name] * (0.6 + 0.75 * hash(a + 17, b + 53)) * (0.75 + 0.25 * here);
    out[name].push(x, v, size, hash(a + 3, b + 29));
  }
  return Object.fromEntries(KINDS.map((kind) => [kind, new Float32Array(out[kind])])) as Plot;
};
