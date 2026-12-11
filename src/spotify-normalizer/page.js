import { renderRankFlow } from "./rank-flow.js";
import { mountAnalytics } from "./analytics.js";
import { createTrackExplorer } from "./track-explorer.js";
import { createHoverTooltip } from "./hover-tooltip.js";
import { clearReport, renderReadout } from "./report.js";
import { orderedUris, spotifyTrackUrl, trackTitle } from "./spotify.js";
import { buildSampleHistory } from "./sample-history.js";

const el = (id) => document.getElementById(id);
const set = (id, value) => { el(id).textContent = value; };
const show = (id, visible = true) => { el(id).hidden = !visible; };
const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const rankingCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const date = (value) => value?.slice(0, 10) || "—";
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const maxBytes = 256 * 1024 * 1024;
let files = [];
let sample = false;
let worker;
let pending;
let nextId = 0;
let result;
let ready = false;
let historySummary;
let exportPending = false;
const footerButtons = [...document.querySelectorAll(".footer-actions button")];
for (const button of footerButtons) {
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") !== "true";
    for (const control of footerButtons) {
      const expanded = control === button && open;
      control.setAttribute("aria-expanded", String(expanded));
      show(control.getAttribute("aria-controls"), expanded);
    }
  });
}
let unmountAnalytics;
const openTrack = createTrackExplorer((trackId, cutoff) => {
  if (!ready || !worker || pending) throw new Error("Read your listening history to explore this track.");
  return request("track", { trackId, cutoff });
});

function error(message = "") {
  set("error", message);
  show("error", Boolean(message));
}

function busy(value) {
  show("progress", value);
  el("files").disabled = value;
  el("year").disabled = value;
  el("generate").disabled = value;
  el("import").disabled = value || !files.length;
  el("sample").disabled = value;
  for (const button of el("selected").querySelectorAll("button")) button.disabled = value;
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  pending?.reject(new DOMException("Cancelled", "AbortError"));
  pending = undefined;
}

function request(method, payload) {
  if (!worker) {
    worker = new Worker("/spotify-normalizer/engine/worker.js", { name: "spotify-normalizer", type: "module" });
    worker.onmessage = ({ data }) => {
      if (!pending || data.id !== pending.id) return;
      if (data.stage) {
        set("stage", data.stage);
        return;
      }
      const job = pending;
      pending = undefined;
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      pending?.reject(new Error("The local engine stopped. Try a smaller export and read the files again."));
      pending = undefined;
      stopWorker();
      ready = false;
      show("settings", false);
    };
  }
  return new Promise((resolve, reject) => {
    pending = { id: ++nextId, resolve, reject };
    worker.postMessage({ id: nextId, method, ...payload });
  });
}

function clearResults() {
  result = undefined;
  clearReport();
  unmountAnalytics?.();
  el("ranking").replaceChildren();
  el("warnings").replaceChildren();
  show("results", false);
  el("export-dialog").close();
  el("export-links").value = "";
}

function renderFiles() {
  el("selected").replaceChildren(...files.map((file, index) => {
    const item = document.createElement("li");
    item.textContent = file.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.addEventListener("click", () => selectFiles(files.filter((_, i) => i !== index)));
    item.append(remove);
    return item;
  }));
  el("import").disabled = !files.length;
  show("reset", Boolean(files.length || result));
}

function selectFiles(selected, isSample = false) {
  if (pending || exportPending) return;
  stopWorker();
  ready = false;
  sample = isSample;
  clearResults();
  show("settings", false);
  const candidates = selected.filter((file) => /\.(zip|json)$/i.test(file.name));
  if (candidates.length > 512 || candidates.reduce((sum, file) => sum + file.size, 0) > maxBytes) {
    error("Select up to 512 files and 256 MB of history. For a large ZIP, you can extract it and select a smaller set of JSON files.");
    files = [];
  } else {
    files = candidates.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    error(files.length !== selected.length ? "Choose ZIP or JSON files from an Extended Streaming History export." : "");
  }
  renderFiles();
}

async function importFiles() {
  if (exportPending || pending) return;
  error();
  clearResults();
  show("settings", false);
  ready = false;
  set("stage", "Starting the local engine");
  busy(true);
  try {
    const summary = await request("import", { files, timezone });
    if (!summary.years.length) {
      error("This export has no qualifying trackplays longer than 30 seconds.");
      return;
    }
    ready = true;
    historySummary = summary;
    const coverage = el("coverage");
    coverage.replaceChildren();
    const stats = [
      ["History files", formatter.format(summary.filesImported)],
      ["Coverage", `${date(summary.coverageStart)} to ${date(summary.coverageEnd)}`],
      ["Music events", formatter.format(summary.playbackEvents)],
      ["Qualifying plays", formatter.format(summary.qualifyingTrackplays)],
      ["Tracks", formatter.format(summary.uniqueTracks)],
    ];
    if (summary.ignoredFiles) stats.push(["Files skipped", formatter.format(summary.ignoredFiles)]);
    for (const [label, value] of stats) {
      const row = coverage.insertRow();
      const header = document.createElement("th");
      header.scope = "row";
      header.textContent = label;
      row.append(header);
      fieldCell(row, value);
    }
    const options = summary.fullYears.length ? [...summary.fullYears].reverse() : [summary.defaultYear];
    el("year").replaceChildren(...options.map((year) => new Option(
      summary.fullYears.length ? year : `${year} (partial)`, year, false, year === summary.defaultYear)));
    renderTimeline();
    show("settings");
    el("year").focus();
    return true;
  } catch (exception) {
    if (exception.name !== "AbortError") error(exception.message);
  } finally {
    busy(false);
  }
}

const timeline = el("report-timeline");
const exportControl = el("export-spotify-control");
const exportButton = el("export-spotify");
const sampleExportNote = "Spotify export is disabled for sample reports.";
createHoverTooltip(exportControl)(exportControl, sampleExportNote, () => exportButton.disabled);
const descriptions = {
  washout: "Establishes prior listening history. Incomplete years are also excluded from model fitting.",
  training: "Complete years used to learn how your listening changes after you discover a track.",
  validation: "The most recent complete year available outside washout and reporting, held out to check model performance.",
  reporting: "The selected year you’re generating a listening report for.",
  unused: "Complete years outside the training, validation, and reporting windows.",
};
const timelineLegend = el("timeline-legend");
const bindCategoryTooltip = createHoverTooltip(timelineLegend.parentElement);
for (const item of timelineLegend.children) {
  const button = document.createElement("button");
  const description = descriptions[item.dataset.role];
  button.type = "button";
  button.textContent = item.textContent;
  button.setAttribute("aria-description", description);
  item.replaceChildren(button);
  bindCategoryTooltip(button, description);
}

function updateTimelineDensity() {
  if (!timeline.firstElementChild || !timeline.clientWidth) return;
  const height = timeline.firstElementChild.getBoundingClientRect().height;
  const gap = parseFloat(getComputedStyle(timeline).columnGap);
  const compact = height * timeline.children.length + gap * (timeline.children.length - 1) > timeline.clientWidth;
  timeline.classList.toggle("timeline-compact", compact);
  for (const item of timeline.children) {
    const label = compact ? item.dataset.year.slice(-2) : item.dataset.year;
    if (item.textContent !== label) item.textContent = label;
  }
}

new ResizeObserver(updateTimelineDensity).observe(timeline);

function renderTimeline() {
  const { fullYears, coveredYears, reportingPlans } = historySummary;
  const reporting = Number(el("year").value);
  const plan = reportingPlans[reporting];
  const labels = { washout: "Washout", training: "Training", validation: "Validation", reporting: "Reporting", unused: "Unused" };
  timeline.replaceChildren(...coveredYears.map((year) => {
    const complete = fullYears.includes(year);
    const role = !complete || year === plan.washout ? "washout" : year === reporting ? "reporting"
      : year === plan.validation ? "validation" : plan.training.includes(year) ? "training" : "unused";
    const item = document.createElement("li");
    item.dataset.role = role;
    item.dataset.year = year;
    item.textContent = year;
    item.title = `${year}, ${labels[role]}${complete ? "" : " (incomplete coverage)"}`;
    item.setAttribute("aria-label", item.title);
    return item;
  }));
  updateTimelineDensity();
  set("timeline-note", plan.personalized ? "Incomplete years are excluded."
    : fullYears.length ? "Linear estimates. Personalized normalization requires four full years in the export."
      : "No full years in this export. The latest partial year is available as a linear preview.");
}

async function generate() {
  if (!ready || exportPending || pending) return;
  error();
  clearResults();
  set("stage", "Preparing the selected year");
  busy(true);
  try {
    renderResult(await request("normalize", { year: Number(el("year").value) }));
    el("results-title").focus();
  } catch (exception) {
    if (exception.name !== "AbortError") error(exception.message);
  } finally {
    busy(false);
  }
}

function fieldCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";
  row.append(cell);
}

function renderResult(value) {
  result = value;
  const raw = !value.tracks.length;
  const linear = value.validationStatus === "linear";
  const tracks = raw ? value.rawTracks : value.tracks;
  set("results-title", `${sample ? "Sample " : ""}${value.reportingYear} Listening Report`);
  set("model-summary", `Observed through ${value.observedThrough || date(value.observationCutoff)}${linear ? ". Uses linear estimates" : ""}.`);
  set("ranking-title", raw ? "Calendar-year ranking" : linear ? `Top ${tracks.length} by linear estimate` : `Normalized top ${tracks.length}`);
  set("normalized-label", linear ? "Linear estimate" : "Normalized plays");
  set("ranking-description", raw ? "Ranked by actual plays in the selected calendar year."
    : "Tracks first discovered this year have their playcount extrapolated to a full year. Known tracks contribute as normal.");
  el("warnings").replaceChildren(...value.warnings.map((message) => {
    const item = document.createElement("li");
    item.textContent = message;
    return item;
  }));
  show("normalized-col", !raw);
  show("explore-col", Boolean(value.visualizations));
  renderRanking(tracks, raw, Boolean(value.visualizations));
  show("results");
  renderReadout(value, { sample });
  unmountAnalytics?.();
  unmountAnalytics = mountAnalytics(value, openTrack);
  renderRankFlow(value, value.visualizations ? openTrack : undefined);
  show("flow-nav", Boolean(value.rankingComparison));
  show("reset");
  el("csv").disabled = !tracks.length;
  exportButton.disabled = sample;
  if (sample) {
    exportControl.tabIndex = 0;
    exportControl.setAttribute("aria-description", sampleExportNote);
  } else {
    exportControl.removeAttribute("tabindex");
    exportControl.removeAttribute("aria-description");
  }
  show("export-spotify-control", sample || orderedUris(value).length > 0);
}

function listeningMs(track) {
  return track.calendar_year_ms ?? track.total_ms_played;
}

function listeningTime(ms) {
  if (!Number.isFinite(ms)) return "—";
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const clock = [minutes % 60, seconds % 60].map((value) => String(value).padStart(2, "0")).join(":");
  return `${hours}:${clock}`;
}

function renderRanking(tracks, raw, history) {
  const columns = {
    rank: (track) => track.normalized_rank ?? track.rank,
    track: (track) => track.track,
    artist: (track) => track.artist,
    discovery: (track) => track.discovery_date ?? track.discovery_utc?.slice(0, 10),
    observed: (track) => raw ? track.trackplays : track.observed_first_year_trackplays,
    normalized: (track) => track.projected_first_year_trackplays,
    duration: listeningMs,
  };
  const buttons = [...el("ranking-columns").querySelectorAll("button[data-sort]")];
  let column = "rank";
  let descending = false;
  function draw() {
    for (const button of buttons) {
      if (button.dataset.sort === column) button.parentElement.setAttribute("aria-sort", descending ? "descending" : "ascending");
      else button.parentElement.removeAttribute("aria-sort");
    }
    const read = columns[column];
    const rows = tracks.toSorted((left, right) => {
      const a = read(left), b = read(right);
      const byRank = columns.rank(left) - columns.rank(right);
      if (a == null || b == null) return Number(a == null) - Number(b == null) || byRank;
      const order = typeof a === "number" ? a - b : rankingCollator.compare(a, b);
      return (descending ? -order : order) || byRank;
    });
    el("ranking").replaceChildren(...rows.map((track) => {
      const row = document.createElement("tr");
      fieldCell(row, columns.rank(track));
      row.insertCell().append(trackTitle(track.track ?? "—", track.spotify_track_uri ?? track.canonical_track_id));
      for (const field of ["artist", "discovery", "observed"]) fieldCell(row, columns[field](track));
      if (!raw) {
        const normalized = columns.normalized(track);
        fieldCell(row, normalized == null ? null : formatter.format(normalized));
      }
      fieldCell(row, listeningTime(listeningMs(track)));
      if (history) {
        const button = document.createElement("button");
        button.className = "button button--ghost analytics-track-button";
        button.type = "button";
        button.textContent = "Explore";
        button.setAttribute("aria-label", `Explore ${track.track ?? "track"}`);
        button.onclick = () => openTrack(track.canonical_track_id);
        row.onclick = (event) => {
          if (!event.target.closest("a, button")) openTrack(track.canonical_track_id);
        };
        row.insertCell().append(button);
      }
      return row;
    }));
  }
  for (const button of buttons) {
    button.onclick = () => {
      const key = button.dataset.sort;
      descending = key === column ? !descending : ["duration", "observed", "normalized"].includes(key);
      column = key;
      draw();
    };
  }
  draw();
}

function csvValue(value) {
  const text = value == null ? "" : String(value);
  // Spreadsheet apps may interpret user-supplied text as formulas.
  const safe = typeof value === "string" && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function download(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el("files").addEventListener("change", (event) => {
  selectFiles(Array.from(event.target.files));
  event.target.value = "";
});
for (const type of ["dragenter", "dragover"]) el("drop").addEventListener(type, (event) => {
  event.preventDefault();
  if (!pending && !exportPending) el("drop").classList.add("active");
});
for (const type of ["dragleave", "drop"]) el("drop").addEventListener(type, (event) => {
  event.preventDefault();
  el("drop").classList.remove("active");
  if (type === "drop") selectFiles(Array.from(event.dataTransfer.files));
});
el("import").addEventListener("click", importFiles);
el("sample").addEventListener("click", async () => {
  if (pending || exportPending) return;
  const file = new File([JSON.stringify(buildSampleHistory())], "Sample listening history.json", { type: "application/json" });
  selectFiles([file], true);
  if (await importFiles()) await generate();
});
el("generate").addEventListener("click", generate);
el("year").addEventListener("change", renderTimeline);
el("cancel").addEventListener("click", () => {
  stopWorker();
  ready = false;
  show("settings", false);
  busy(false);
  error("Processing cancelled. Read the selected files again to restart.");
});
el("reset").addEventListener("click", () => {
  stopWorker();
  ready = false;
  files = [];
  sample = false;
  clearResults();
  error();
  show("settings", false);
  busy(false);
  renderFiles();
  el("files").focus();
});
el("csv").addEventListener("click", () => {
  const normalized = Boolean(result.tracks.length);
  const rankingType = !normalized ? "raw" : result.validationStatus === "linear" ? "linear" : "normalized";
  const rows = normalized ? result.tracks : result.rawTracks;
  const uriField = "spotify_track_uri";
  const durationField = "total_listening_time_seconds";
  const rowFields = Object.keys(rows[0]).filter((field) => field !== uriField);
  rowFields.push(durationField);
  if (normalized || rows.some((row) => Object.hasOwn(row, uriField))) rowFields.push(uriField);
  const fields = ["reporting_year", "timezone", "ranking_type", "validation_status", "observation_cutoff", ...rowFields];
  const csv = [fields, ...rows.map((row) => [result.reportingYear, result.timezone,
    rankingType, result.validationStatus, result.observationCutoff, ...rowFields.map((field) => field === durationField ? listeningMs(row) / 1000 : row[field])])]
    .map((line) => line.map(csvValue).join(",")).join("\r\n");
  download(`${sample ? "sample-" : ""}${rankingType}-${result.reportingYear}.csv`, csv, "text/csv;charset=utf-8");
});
el("download-report").addEventListener("click", () => window.print());

exportButton.addEventListener("click", () => {
  if (exportPending || el("export-dialog").open) return;
  const urls = orderedUris(result).map(spotifyTrackUrl);
  el("export-links").value = urls.join("\n");
  show("export-links", false);
  set("export-status", "");
  set("export-disclosure", `You’ll give Soundiiz ${urls.length} Spotify track ${urls.length === 1 ? "link" : "links"} in rank order. The links identify the tracks. AppMogged includes no play counts, dates, listening history, or Spotify account information. Soundiiz will ask you to connect Spotify separately.`);
  el("export-dialog").showModal();
});
el("export-cancel").addEventListener("click", () => el("export-dialog").close());
el("export-continue").addEventListener("click", async () => {
  if (exportPending) return;
  exportPending = true;
  el("export-continue").disabled = true;
  try {
    await navigator.clipboard.writeText(el("export-links").value);
    set("export-status", "Track links copied.");
    window.open("https://soundiiz.com/tutorial/import-text-to-spotify", "_blank", "noopener,noreferrer");
  } catch {
    show("export-links");
    el("export-links").select();
    set("export-status", "Copy the selected links, then open Soundiiz using the link below.");
  } finally {
    el("export-continue").disabled = false;
    exportPending = false;
  }
});
