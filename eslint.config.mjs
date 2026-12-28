import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // All logging in src/ goes through the structured logger (src/lib/log.ts, ARCHITECTURE.md §4.5).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/log.ts"],
    rules: { "no-console": "error" },
  },
  {
    // Playwright fixtures hand their value to a callback named `use`, which the React rule
    // mistakes for React's use(). Nothing under e2e/ is React code.
    files: ["e2e/**/*.ts"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Simulations started by hand (ARCHITECTURE.md §9), no part of `npm run check`:
    "tests/load/**",
    // Playwright output (npm run test:e2e).
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
