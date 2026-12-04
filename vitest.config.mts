import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // CLI end-to-end tests spawn real servers and wait up to 8s for them under parallel load.
    testTimeout: 20_000,
    // Spawned `avw` commands need a license; the license tests clear this explicitly.
    env: { AVW_PRO: "1" },
  },
});
