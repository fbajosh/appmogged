import { renderRankFlow } from "./rank-flow.js";
import { mountAnalytics } from "./analytics.js";
import { createTrackExplorer } from "./track-explorer.js";
import { createHoverTooltip } from "./hover-tooltip.js";
import { clearReport, renderReadout } from "./report.js";
import { clearSession, createPlaylist, loadSession, orderedUris, spotifyEnabled, startAuthorization, trackTitle } from "./spotify.js";

const el = (id) => document.getElementById(id);
const set = (id, value) => { el(id).textContent = value; };
const show = (id, visible = true) => { el(id).hidden = !visible; };
const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const date = (value) => value?.slice(0, 10) || "—";
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const maxBytes = 256 * 1024 * 1024;
let files = [];
let worker;
let pending;
let nextId = 0;
let result;
let ready = false;
let historySummary;
let spotifyBusy = false;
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
  show("playlist", false);
  set("playlist-status", "");
  el("playlist-name").value = "";
  clearSession();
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

function selectFiles(selected) {
  if (pending || spotifyBusy) return;
  stopWorker();
  ready = false;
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
  if (spotifyBusy || pending) return;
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
  } catch (exception) {
    if (exception.name !== "AbortError") error(exception.message);
  } finally {
    busy(false);
  }
}

const timeline = el("report-timeline");
const descriptions = {
  washout: "Establishes prior listening history. Incomplete years are also excluded from model fitting.",
  training: "Complete years used to learn how your listening changes after you discover a track.",
  validation: "The most recent complete year before reporting, held out to check model performance.",
  reporting: "The selected year you’re generating a listening report for.",
  unused: "Complete years after the reporting year, outside this report’s model window.",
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
    item.title = `${year} · ${labels[role]}${complete ? "" : " (incomplete coverage)"}`;
    item.setAttribute("aria-label", item.title);
    return item;
  }));
  updateTimelineDensity();
  set("timeline-note", plan.personalized ? "Incomplete years are excluded from model fitting."
    : fullYears.length ? "Linear estimates. Personalized normalization requires four full years through the selected year."
      : "No full years in this export. The latest partial year is available as a linear preview.");
}

async function generate() {
  if (!ready || spotifyBusy || pending) return;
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

function renderResult(value, session = null) {
  result = value;
  const raw = !value.tracks.length;
  const linear = value.validationStatus === "linear";
  const tracks = raw ? value.rawTracks : value.tracks;
  const status = { validated: "Validated", provisional: "Provisional", insufficient: "Insufficient history", linear: "Linear estimates" }[value.validationStatus];
  set("results-title", `${value.reportingYear} Listening Report`);
  set("model-summary", `Observed through ${value.observedThrough || date(value.observationCutoff)} · Discovery cutoff ${value.discoveryCutoffLabel} · ${value.timezone}`);
  set("validation-status", status);
  el("validation-status").dataset.status = value.validationStatus;
  set("ranking-title", raw ? "Calendar-year ranking" : linear ? `Top ${tracks.length} by linear estimate` : `Normalized top ${tracks.length}`);
  set("normalized-col", linear ? "Linear first-year estimate" : "First-year estimate");
  set("ranking-description", raw ? "Ranked by actual plays in the selected calendar year."
    : "Ranked by estimated first-year plays. The observed column shows qualifying plays recorded so far.");
  el("warnings").replaceChildren(...value.warnings.map((message) => {
    const item = document.createElement("li");
    item.textContent = message;
    return item;
  }));
  show("normalized-col", !raw);
  show("explore-col", Boolean(value.visualizations));
  set("observed-col", raw ? "Calendar-year plays" : "Observed first-year plays");
  el("ranking").replaceChildren(...tracks.map((track) => {
    const row = document.createElement("tr");
    fieldCell(row, track.normalized_rank ?? track.rank);
    row.insertCell().append(trackTitle(track.track ?? "—", track.spotify_track_uri ?? track.canonical_track_id));
    for (const field of [track.artist, track.discovery_date ?? date(track.discovery_utc),
      raw ? track.trackplays : track.observed_first_year_trackplays]) fieldCell(row, field);
    if (!raw) fieldCell(row, formatter.format(track.projected_first_year_trackplays));
    if (value.visualizations) {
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
  show("results");
  renderReadout(value);
  unmountAnalytics?.();
  unmountAnalytics = mountAnalytics(value, openTrack);
  renderRankFlow(value, value.visualizations ? openTrack : undefined);
  show("flow-nav", Boolean(value.rankingComparison));
  show("reset");
  show("uris", !raw && orderedUris(value).length > 0);
  el("csv").disabled = !tracks.length;
  show("connect", spotifyEnabled && !raw && !linear && Boolean(orderedUris(value).length) && !session?.accessToken && !session?.phase);
  renderPlaylist(session);
}

function renderPlaylist(session) {
  const safeToRetry = !["creating", "inserting", "complete"].includes(session?.phase);
  show("playlist", Boolean(session?.accessToken || session?.playlistId || session?.phase));
  if (!session) return;
  const count = orderedUris(session.result).length;
  const omitted = session.result.tracks.length - count;
  set("playlist-summary", `${count} tracks from the ${session.result.reportingYear} annual normalized ranking, observed through ${session.result.observedThrough || date(session.result.observationCutoff)}. ${omitted ? `${omitted} ranked tracks lack a unique usable Spotify URI. ` : ""}${session.result.validationStatus === "provisional" ? "These rankings are provisional." : ""}`);
  el("playlist-name").value ||= `Normalized 100 - ${session.result.reportingYear}`;
  el("playlist-name").disabled = Boolean(session.playlistId || !safeToRetry);
  el("create").disabled = !session.accessToken || !safeToRetry;
  show("connect", spotifyEnabled && !session.accessToken && safeToRetry && count > 0);
  if (session.phase === "complete") set("playlist-status", `Spotify accepted ${count} tracks. Availability can vary by market.`);
  if (session.phase === "creating" || session.phase === "inserting") set("playlist-status", "Spotify’s last response was interrupted. Check your Spotify library before starting another playlist.");
  show("playlist-link", Boolean(session.playlistId));
  if (session.playlistId) el("playlist-link").href = `https://open.spotify.com/playlist/${session.playlistId}`;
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
  if (!pending && !spotifyBusy) el("drop").classList.add("active");
});
for (const type of ["dragleave", "drop"]) el("drop").addEventListener(type, (event) => {
  event.preventDefault();
  el("drop").classList.remove("active");
  if (type === "drop") selectFiles(Array.from(event.dataTransfer.files));
});
el("import").addEventListener("click", importFiles);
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
  clearResults();
  error();
  show("settings", false);
  busy(false);
  set("playlist-status", "");
  el("playlist-name").value = "";
  renderFiles();
  el("files").focus();
});
el("csv").addEventListener("click", () => {
  const normalized = Boolean(result.tracks.length);
  const rankingType = !normalized ? "raw" : result.validationStatus === "linear" ? "linear" : "normalized";
  const rows = normalized ? result.tracks : result.rawTracks;
  const fields = ["reporting_year", "timezone", "ranking_type", "validation_status", "observation_cutoff", ...Object.keys(rows[0])];
  const csv = [fields, ...rows.map((row) => [result.reportingYear, result.timezone,
    rankingType, result.validationStatus, result.observationCutoff, ...Object.values(row)])]
    .map((line) => line.map(csvValue).join(",")).join("\r\n");
  download(`${rankingType}-${result.reportingYear}.csv`, csv, "text/csv;charset=utf-8");
});
el("uris").addEventListener("click", () => download(`normalized-${result.reportingYear}-uris.txt`, orderedUris(result).join("\n") + "\n", "text/plain"));
el("connect").addEventListener("click", async () => {
  el("connect").disabled = true;
  try {
    window.location.assign(await startAuthorization(result));
  } catch {
    error("Could not prepare the Spotify sign-in. Check that this tab has session storage enabled.");
    el("connect").disabled = false;
  }
});
el("create").addEventListener("click", async () => {
  spotifyBusy = true;
  el("create").disabled = true;
  el("reset").disabled = true;
  set("playlist-status", "Creating the private playlist in Spotify…");
  try {
    renderPlaylist(await createPlaylist(el("playlist-name").value));
  } catch (exception) {
    renderPlaylist(loadSession());
    set("playlist-status", exception.message);
  } finally {
    spotifyBusy = false;
    el("reset").disabled = false;
  }
});
try {
  const session = loadSession();
  if (session?.result) {
    renderResult(session.result, session);
    if (session.notice) error(session.notice);
  }
} catch {
  error("This browser could not restore a saved session.");
}
