import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // CLI end-to-end tests spawn real servers and wait up to 8s for them under parallel load.
    testTimeout: 20_000,
  },
});
