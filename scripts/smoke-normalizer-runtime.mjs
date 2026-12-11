import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const runtime = new URL("../src/public/spotify-normalizer/runtime/", import.meta.url);
const { loadPyodide } = await import(new URL("pyodide.mjs", runtime));
const py = await loadPyodide({ indexURL: fileURLToPath(runtime) });
const snapshot = JSON.parse(await readFile(new URL("../src/public/spotify-normalizer/engine/snapshot.json", import.meta.url)));
py.FS.mkdir("/normalizer");
py.FS.mkdir("/normalizer/spotify_normalizer");
for (const [name, source] of Object.entries(snapshot.files)) py.FS.writeFile(`/normalizer/${name}`, source);
py.FS.writeFile("/normalizer/tzdata.zip", await readFile(new URL("tzdata.zip", runtime)));
py.FS.writeFile("/history.json", JSON.stringify([
  { ts: "2026-01-03T00:00:00Z", ms_played: 32000, spotify_track_uri: "spotify:track:Example" },
]));
const response = await py.runPythonAsync(`
import sys
from zipfile import ZipFile
sys.path.insert(0, "/normalizer")
with ZipFile("/normalizer/tzdata.zip") as archive:
    archive.extractall("/normalizer")
from spotify_normalizer.browser import BrowserSession, encode
session = BrowserSession([{"path": "/history.json", "name": "history.json"}], "America/New_York", lambda _: None)
encode(session.normalize(2026, lambda _: None))
`);
const result = JSON.parse(response);
assert.equal(result.validationStatus, "linear");
assert.equal(result.tracks[0].observed_first_year_trackplays, 1);
assert.equal(result.tracks[0].model, "linear_baseline");
console.log("Pyodide engine processed a local fixture without network requests.");
