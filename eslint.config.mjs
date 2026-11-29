import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored, minified third-party build (the MapLibre web worker).
    "public/maplibre/**",
    // Standalone Remotion ad projects with their own package.json/tsconfig.
    "marketing/**",
    // Local-only: agent worktrees (with their own .next builds) and Python venvs.
    ".claude/**",
    "**/.next/**",
    "**/.venv/**",
  ]),
]);

export default eslintConfig;
