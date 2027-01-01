// The figure's bones: the game's rest pose, turned into an easy stance.

/** [parent, orientation xyzw, position xyz, scale xyz], parents first. */
export type Bone = number[];
/** Three rows of a 3×4 matrix. */
type Matrix = Float64Array;

const multiply = (a: Matrix, b: Matrix): Matrix => {
  const m = new Float64Array(12);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) m[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0);
  return m;
};
const local = ([, x, y, z, w, px, py, pz, sx, sy, sz]: Bone): Matrix =>
  Float64Array.of(
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, px,
    2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, py,
    2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, pz,
  );
const invert = (m: Matrix): Matrix => {
  const [a, b, c, x, d, e, f, y, g, h, i, z] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  const r = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v * k);
  return Float64Array.of(
    r[0], r[1], r[2], -(r[0] * x + r[1] * y + r[2] * z),
    r[3], r[4], r[5], -(r[3] * x + r[4] * y + r[5] * z),
    r[6], r[7], r[8], -(r[6] * x + r[7] * y + r[8] * z),
  );
};
/** A turn about an axis through a point, in degrees. */
const turn = ([x, y, z]: readonly number[], degrees: number, [px, py, pz]: readonly number[]): Matrix => {
  const s = Math.sin((degrees * Math.PI) / 360), w = Math.cos((degrees * Math.PI) / 360);
  const m = local([0, x * s, y * s, z * s, w, 0, 0, 0, 1, 1, 1]);
  m[3] = px - (m[0] * px + m[1] * py + m[2] * pz);
  m[7] = py - (m[4] * px + m[5] * py + m[6] * pz);
  m[11] = pz - (m[8] * px + m[9] * py + m[10] * pz);
  return m;
};

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
export type Turn = readonly [bone: number, axis: readonly number[], degrees: number];
/** Arms down from the modelling pose, elbows bent, weight on one leg. */
export const STANCE: readonly Turn[] = [
  [40, Z, 30], [70, Z, -30], [42, X, -14], [72, X, -18], [42, Z, 6], [72, Z, -6],
  [2, Y, -10], [6, Y, 14], [6, Z, 5], [6, X, -5], [7, X, 9], [13, Y, 4], [17, Y, 10],
];

export class Skeleton {
  private rest: Matrix[] = [];
  private back: Matrix[];
  /** Twelve floats for each bone, ready for the shader. */
  readonly out: Float32Array;

  constructor(private bones: readonly Bone[]) {
    bones.forEach((bone, i) => (this.rest[i] = bone[0] < 0 ? local(bone) : multiply(this.rest[bone[0]], local(bone))));
    this.back = this.rest.map(invert);
    this.out = new Float32Array(bones.length * 12);
  }

  at = (bone: number) => [this.rest[bone][3], this.rest[bone][7], this.rest[bone][11]] as const;

  /** Applies turns about world axes; each carries every bone below it. */
  pose(turns: readonly Turn[]) {
    const moved: Matrix[] = [];
    this.bones.forEach((bone, i) => {
      let m = bone[0] < 0 ? this.rest[i] : multiply(moved[bone[0]], local(bone));
      for (const [b, axis, degrees] of turns) if (b === i) m = multiply(turn(axis, degrees, [m[3], m[7], m[11]]), m);
      moved[i] = m;
      this.out.set(multiply(m, this.back[i]), i * 12);
    });
  }
}
