import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const directory = await mkdtemp(join(tmpdir(), "appmogged-carbon-"));
const destination = fileURLToPath(new URL("../src/public/spotify-normalizer/charts/", import.meta.url));
try {
  execFileSync("npm", ["install", "--prefix", directory, "--ignore-scripts", "--no-fund", "--no-audit",
    "--fetch-retries=0", "--save-exact", "@carbon/charts@1.27.27"], { stdio: "inherit" });
  const input = join(directory, "index.mjs");
  await writeFile(input, `
import "@carbon/charts/dist/styles.css";
export { BoxplotChart, BubbleChart, GroupedBarChart, HeatmapChart, HistogramChart, LineChart, ScatterChart, SimpleBarChart, StackedAreaChart } from "@carbon/charts";
`);
  const output = join(directory, "dist");
  await build({
    configFile: false, root: directory, publicDir: false,
    build: {
      outDir: output, lib: { entry: input, formats: ["es"], fileName: () => "carbon.mjs", cssFileName: "carbon" },
    },
  });
  await mkdir(destination, { recursive: true });
  await cp(output, destination, { recursive: true });
  await cp(join(directory, "node_modules/@carbon/charts/LICENSE"), join(destination, "LICENSE"));
} finally {
  await rm(directory, { recursive: true, force: true });
}
