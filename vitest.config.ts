import { existsSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrationsDir = "packages/db/migrations";

export default defineConfig(async () => {
  const testMigrations = existsSync(migrationsDir) ? await readD1Migrations(migrationsDir) : [];

  return {
    plugins: [
      // The standalone PDF library plus its generated map exceeds 11 MB on
      // the test pool WebSocket. Vite only applies an empty map to changed
      // code, so append one newline. Keep application source maps intact.
      {
        name: "omit-pdfkit-test-sourcemap",
        enforce: "pre",
        transform(code: string, id: string) {
          if (id.endsWith("/pdfkit/js/pdfkit.standalone.js"))
            return { code: code + "\n", map: { mappings: "" } };
        },
      },
      cloudflareTest({
        main: "./workers/runtime/test/runtime-main.ts",
        config: "./workers/runtime/cloudflare.config.ts",
        remoteBindings: false,
        miniflare: {
          d1Databases: ["DRILL_RESTORE"],
          r2Buckets: ["DRILL_CONTENT"],
          bindings: {
            DRILL_PDF: process.env.QFLOW_DRILL_PDF ?? "no",
            DRILL_SIZE: process.env.QFLOW_DRILL_SIZE ?? "2",
            TEST_MIGRATIONS: testMigrations,
          },
        },
      }),
    ],
    test: {
      include: ["workers/**/*.spec.ts"],
    },
  };
});
