import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Browsers keep the data for a week, so its address changes when it does.
const version = (folder: string) => JSON.stringify(createHash("sha256").update(readFileSync(`public/${folder}/data.json`)).digest("hex").slice(0, 8));

export default defineConfig({
  plugins: [react()],
  define: { __ITEMS__: version("items"), __FIGURE__: version("figure"), __MAP__: version("map") },
  build: { target: "es2023" },
  test: { environment: "node", include: ["src/**/*.test.ts", "api/**/*.test.ts"] },
});
