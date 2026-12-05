import { defineConfig } from "tsup";

// Bundle the app + workspace packages (which ship as TS source) into one ESM file.
// Third-party deps stay external and are installed in the runtime image.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  noExternal: [/^@pulse\//],
  external: ["@prisma/client", ".prisma/client"],
});
