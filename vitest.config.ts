import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@shared": "/src/shared",
      "@client": "/src/client",
      "@worker": "/src/worker",
    },
  },
  test: {
    globals: true,
    environment: "node",
  },
});
