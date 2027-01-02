// The voxel viewer is a tool of its own that runs on the player's machine and
// shows the real world, above and under the ground. Nothing of it is in here.
import { WORLD } from "./data";

const VIEWER = "http://127.0.0.1:8765";
const PATIENCE = 800;
const FRESH = 5000;

/** The viewer's page for a place on the map. It counts metres north, like the game. */
export const viewerUrl = (x: number, v: number) => `${VIEWER}/world.html?x=${Math.round(x)}&z=${Math.round(WORLD - v)}`;

let last: { at: number; runs: Promise<boolean> } | null = null;
/** Whether the viewer answers, asked again only after a few seconds. */
export const viewerRuns = (): Promise<boolean> => {
  if (!last || Date.now() - last.at > FRESH)
    last = { at: Date.now(), runs: fetch(`${VIEWER}/api/ping`, { mode: "no-cors", signal: AbortSignal.timeout(PATIENCE) }).then(() => true, () => false) };
  return last.runs;
};
