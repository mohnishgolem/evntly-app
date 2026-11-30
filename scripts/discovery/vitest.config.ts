import { defineConfig } from "vitest/config";
import path from "node:path";

// Only for scripts/discovery/*.run.ts (the dry run); not part of `npm test`.
const root = path.resolve(import.meta.dirname, "../..");
export default defineConfig({
  test: { include: ["scripts/discovery/*.run.ts"], environment: "node", root },
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      "server-only": path.resolve(root, "tests/stubs/server-only.ts"),
    },
  },
});
