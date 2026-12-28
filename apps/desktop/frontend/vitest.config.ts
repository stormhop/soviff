import vite from "./vite.config.ts";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: vite.resolve,
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    ...(!process.env.CI && { maxWorkers: 1, maxConcurrency: 1 }),
  },
});
