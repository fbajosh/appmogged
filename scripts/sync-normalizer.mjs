import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const destination = new URL("../src/public/spotify-normalizer/engine/", import.meta.url);
const names = ["__init__", "advanced", "analysis", "browser", "core", "exploratory", "io", "model", "report_activity", "visualizations"];
const source = process.argv[2];
const snapshot = new URL("snapshot.json", destination);
const pin = new URL("snapshot.sha256", destination);
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (source) {
  const files = await Promise.all(names.map(async (name) => {
    const path = `spotify_normalizer/${name}.py`;
    return [path, await readFile(resolve(source, path), "utf8")];
  }));
  files.push(["LICENSE", await readFile(resolve(source, "LICENSE"), "utf8")]);
  const bytes = JSON.stringify({ upstream: "fbajosh/spotify-normalizer", files: Object.fromEntries(files) });
  await mkdir(destination, { recursive: true });
  await writeFile(snapshot, bytes + "\n");
  await writeFile(pin, checksum(bytes + "\n") + "\n");
} else {
  const bytes = await readFile(snapshot);
  if (checksum(bytes) !== (await readFile(pin, "utf8")).trim()) {
    throw new Error("Spotify Normalizer engine snapshot has changed. Sync from the upstream repository.");
  }
}
