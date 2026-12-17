import { defineConfig } from "vitest/config";
import path from "path";

// TypeScript tests (npm test). The Python scripts have their own unittest
// suites under scripts/.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
