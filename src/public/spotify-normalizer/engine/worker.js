/* Python and listening history stay in this worker's memory. */
let engine;
let session;
const runtime = new URL("../runtime/", self.location.href);

async function initialize(progress) {
  if (engine) return engine;
  progress("Loading the local Python runtime");
  const { loadPyodide } = await import(new URL("pyodide.mjs", runtime).href);
  const py = await loadPyodide({ indexURL: runtime.href });
  py.FS.mkdir("/normalizer");
  py.FS.mkdir("/normalizer/spotify_normalizer");
  py.FS.mkdir("/session");
  const snapshot = await fetch(new URL("snapshot.json", self.location.href));
  const tzdata = await fetch(new URL("tzdata.zip", runtime));
  if (!snapshot.ok || !tzdata.ok) throw new Error("The local engine assets could not be loaded.");
  for (const [name, content] of Object.entries((await snapshot.json()).files)) {
    py.FS.writeFile(`/normalizer/${name}`, content);
  }
  py.FS.writeFile("/normalizer/tzdata.zip", new Uint8Array(await tzdata.arrayBuffer()));
  await py.runPythonAsync(`
import sys
sys.path.insert(0, "/normalizer")
from zipfile import ZipFile
with ZipFile("/normalizer/tzdata.zip") as archive:
    archive.extractall("/normalizer")
from pathlib import Path
Path("/normalizer/tzdata.zip").unlink()
from spotify_normalizer.browser import BrowserSession, encode
import json
`);
  engine = py;
  return py;
}

self.onmessage = async ({ data }) => {
  const { id, method } = data;
  const progress = (stage) => self.postMessage({ id, stage });
  const paths = [];
  let py;
  try {
    py = await initialize(progress);
    py.globals.set("report_progress", progress);
    if (method === "import") {
      progress("Reading local files");
      const entries = [];
      for (const [index, file] of data.files.entries()) {
        const path = `/session/${index}`;
        paths.push(path);
        py.FS.writeFile(path, new Uint8Array(await file.arrayBuffer()), { canOwn: true });
        entries.push({ path, name: file.name });
      }
      py.globals.set("request_json", JSON.stringify({ files: entries, timezone: data.timezone }));
      session?.destroy();
      session = null;
      if (py.globals.has("session")) py.globals.delete("session");
      session = await py.runPythonAsync("BrowserSession(**json.loads(request_json), progress=report_progress)");
      py.globals.set("session", session);
      self.postMessage({ id, result: JSON.parse(py.runPython("encode(session.summary)")) });
    } else if (method === "normalize" && session) {
      if (!Number.isInteger(data.year)) throw new Error("Choose a reporting year.");
      py.globals.set("year", data.year);
      const result = await py.runPythonAsync("encode(session.normalize(year, report_progress))");
      self.postMessage({ id, result: JSON.parse(result) });
    } else if (method === "track" && session) {
      py.globals.set("request_json", JSON.stringify([data.trackId, data.cutoff]));
      const result = await py.runPythonAsync("encode(session.explore_track(*json.loads(request_json)))");
      self.postMessage({ id, result: JSON.parse(result) });
    }
  } catch (error) {
    let message = "The local engine could not process these files. Try a smaller export or reset and retry.";
    if (!engine) message = "The Python runtime could not load. Check the connection and try again.";
    else if (/no valid music events/.test(error.message)) message = "No usable music events were found. Select an Extended Streaming History export.";
    else if (/BadZipFile|invalid size|encrypted/.test(error.message)) message = "The ZIP is invalid or encrypted. Download a fresh export from Spotify.";
    else if (/import limit/.test(error.message)) message = "The selected history exceeds the browser import limit.";
    self.postMessage({ id, error: message });
  } finally {
    if (py) {
      for (const path of paths) {
        if (py.FS.analyzePath(path).exists) py.FS.unlink(path);
      }
      for (const key of ["request_json", "report_progress", "year"]) {
        if (py.globals.has(key)) py.globals.delete(key);
      }
    }
  }
};
