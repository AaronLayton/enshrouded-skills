// The voxel world is a page of its own, which only the site on the player's own
// machine has: see tools/voxels.ts. It counts metres north, like the game.
import { WORLD } from "./data";
import type { Pose } from "./stage";

export const HAS_VOXELS = __VOXELS__;
const AT = "/world3d";
/** From further off than this on the map, all of the world is shown. */
const NEAR = 1.5;
/** How far ahead of the eye the place is that it looks at. */
const AHEAD = 170;

/** The page for a place on the map, or for all of the world. */
export const viewerUrl = (at: { x: number; v: number } | null) =>
  `${AT}/world.html?embed${at ? `&x=${Math.round(at.x)}&z=${Math.round(WORLD - at.v)}` : ""}`;
export const placeOf = ({ x, v, zoom }: Pose) => (zoom < NEAR ? null : { x, v });

/** Waits for the page's server, which starts together with the site. */
export const viewerRuns = async (signal: AbortSignal, tries = 12): Promise<boolean> => {
  for (let i = 0; i < tries && !signal.aborted; i++) {
    if (i) await new Promise((done) => setTimeout(done, 500));
    if (await fetch(`${AT}/api/ping`, { signal }).then((r) => r.ok, () => false)) return true;
  }
  return false;
};

type Eye = { position: { x: number; y: number; z: number }; matrixWorld: { elements: ArrayLike<number> } };
/** The place on the map that the voxel world's eye looks at. Nothing from high up, where that says little. */
export const lookedAt = (eye: Eye | undefined): { x: number; v: number } | null => {
  if (!eye || eye.position.y > 3000) return null;
  const { elements: e } = eye.matrixWorld, flat = Math.hypot(e[8], e[10]) || 1;
  const within = (n: number) => Math.min(WORLD, Math.max(0, n));
  // North is towards less, in the scene as on the map.
  return { x: within(eye.position.x - (e[8] / flat) * AHEAD), v: within(WORLD + eye.position.z - (e[10] / flat) * AHEAD) };
};
