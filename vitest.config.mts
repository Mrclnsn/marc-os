import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Tests van de geldmodule (overgenomen uit het Huishoudboekje), op een PGlite-database in het geheugen.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["src/lib/hb/test/**/*.test.ts", "src/lib/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: "forks",
  },
});
