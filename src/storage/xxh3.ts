// XXH3 (64 bit, no seed) for inputs over 240 bytes: a save keeps the low half of
// it for every block, and the game turns down a file where one does not fit.
// https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md
const SECRET = Uint8Array.from(
  ("b8fe6c3923a44bbe7c01812cf721ad1cded46de9839097db7240a4a4b7b3671fcb79e64eccc0e578825ad07dccff7221b8084674f743248ee03590e6813a264c" +
    "3c2852bb91c300cb88d0658b1b532ea371644897a20df94e3819ef46a9deacd8a8fa763fe39c343ff9dcbbc7c70b4f1d8a51e04bcdb45931c89f7ec9d9787364" +
    "eac5ac8334d3ebc3c581a0fffa1363eb170ddd51b7f0da49d316552629d4689e2b16be587d47a1fc8ff8b8d17ad031ce45cb3a8f95160428afd7fbcabb4b407e")
    .match(/../g)!, (hex) => parseInt(hex, 16));
const P32 = [0x9e3779b1n, 0x85ebca77n, 0xc2b2ae3dn];
const P64 = [0x9e3779b185ebca87n, 0xc2b2ae3d27d4eb4fn, 0x165667b19e3779f9n, 0x85ebca77c2b2ae63n, 0x27d4eb2f165667c5n];
const ALL = 0xffffffffffffffffn, LOW = 0xffffffffn;
const STRIPE = 64, LANES = 8, STRIPES = (SECRET.length - STRIPE) / 8, BLOCK = STRIPE * STRIPES;
const secret = new DataView(SECRET.buffer);
export const SHORTEST = 241;

const fold = (a: bigint, b: bigint) => {
  const product = a * b;
  return (product & ALL) ^ (product >> 64n);
};

export const xxh3low = (bytes: Uint8Array): number => {
  if (bytes.length < SHORTEST) throw new RangeError("xxh3: too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const acc = [P32[2], P64[0], P64[1], P64[2], P64[3], P32[1], P64[4], P32[0]];
  const stripe = (at: number, key: number) => {
    for (let i = 0; i < LANES; i++) {
      const data = view.getBigUint64(at + i * 8, true);
      const mixed = data ^ secret.getBigUint64(key + i * 8, true);
      acc[i ^ 1] = (acc[i ^ 1] + data) & ALL;
      acc[i] = (acc[i] + (mixed & LOW) * (mixed >> 32n)) & ALL;
    }
  };
  const blocks = Math.floor((bytes.length - 1) / BLOCK);
  for (let b = 0; b < blocks; b++) {
    for (let s = 0; s < STRIPES; s++) stripe(b * BLOCK + s * STRIPE, s * 8);
    for (let i = 0; i < LANES; i++) acc[i] = ((acc[i] ^ (acc[i] >> 47n) ^ secret.getBigUint64(SECRET.length - STRIPE + i * 8, true)) * P32[0]) & ALL;
  }
  const rest = Math.floor((bytes.length - 1 - blocks * BLOCK) / STRIPE);
  for (let s = 0; s < rest; s++) stripe(blocks * BLOCK + s * STRIPE, s * 8);
  stripe(bytes.length - STRIPE, SECRET.length - STRIPE - 7);

  let hash = (BigInt(bytes.length) * P64[0]) & ALL;
  for (let i = 0; i < 4; i++) hash = (hash + fold(acc[i * 2] ^ secret.getBigUint64(11 + i * 16, true), acc[i * 2 + 1] ^ secret.getBigUint64(19 + i * 16, true))) & ALL;
  hash ^= hash >> 37n;
  hash = (hash * 0x165667919e3779f9n) & ALL;
  hash ^= hash >> 32n;
  return Number(hash & LOW);
};
