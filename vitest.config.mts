import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["**/._*", "node_modules/**", ".next/**", ".claude/**"],
    maxWorkers: 3,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
