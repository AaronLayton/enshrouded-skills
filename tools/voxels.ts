// The voxel world: the game's real land, above and under the ground, as a mode of the map.
// Its pages and some gigabytes of data unpacked from the game stay in a folder of their own
// beside this one. `npm run dev` starts the server there and shows it under /world3d/.
// Builds have none of it.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const FOLDER = resolve(process.env.ENSHROUDED_EXTRACT ?? "../enshrouded-extract");
const PORT = Number(process.env.ENSHROUDED_EXTRACT_PORT ?? 8765);
const AT = "/world3d";
const SERVER = `http://127.0.0.1:${PORT}`;

export const hasVoxels = existsSync(resolve(FOLDER, "serve_viewer.py"));

const answers = () => fetch(`${SERVER}/api/ping`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

export const voxels = (): Plugin => ({
  name: "voxels",
  apply: (_, { command, isPreview }) => command === "serve" && !isPreview && hasVoxels && !process.env.VITEST,
  config: () => ({ server: { proxy: { [`${AT}/`]: { target: SERVER, rewrite: (path) => path.slice(AT.length) } } } }),
  async configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const [path, query] = (req.url ?? "").split("?");
      if (path !== AT && path !== `${AT}/`) return next();
      res.writeHead(302, { location: `${AT}/world.html${query ? `?${query}` : ""}` }).end();
    });
    // A restart of the site opens the new one before the old one closes, so its server
    // is kept for both and ends with the process. One started by hand will do as well.
    const kept = globalThis as { voxelServer?: ChildProcess };
    if ((kept.voxelServer && kept.voxelServer.exitCode === null) || await answers()) return;
    const child = spawn("python", ["serve_viewer.py"], { cwd: FOLDER, env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
    child.on("error", (error) => server.config.logger.error(`The voxel world could not be started: ${error.message}`));
    kept.voxelServer = child;
    process.once("exit", () => void child.kill());
  },
});
