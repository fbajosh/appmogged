import { spotifyTrackUrl, trackTitle } from "./spotify.js";
import { createHoverTooltip } from "./hover-tooltip.js";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const correlation = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });
const signedNumber = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 1 });
const signedPercent = new Intl.NumberFormat(undefined, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const monthName = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
const months = (month) => monthName.format(new Date(Date.UTC(2000, month - 1, 1)));
const day = (value) => value?.slice(0, 10) ?? "—";
const markup = (name, className, text) => {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const point = (group, key, value, label = String(key), spotifyUri) =>
  ({ group, key, value, label, ...(spotifyUri ? { spotifyUri } : {}) });
const trackName = (row) => row.track || "Unknown track";
const svgNamespace = "http://www.w3.org/2000/svg";
const barThickness = 14;
const barRowHeight = (seriesCount) => barThickness * seriesCount + 10;
let displayedCharts = [];
let generation = 0;
let carbonAssets;

export function loadCarbon() {
  if (!carbonAssets) {
    const css = new Promise((resolve, reject) => {
      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = "/spotify-normalizer/charts/carbon.css";
      stylesheet.onload = resolve;
      stylesheet.onerror = () => { stylesheet.remove(); reject(new Error("Carbon stylesheet unavailable")); };
      document.head.append(stylesheet);
    });
    const url = "/spotify-normalizer/charts/carbon.mjs";
    carbonAssets = Promise.all([css, import(/* @vite-ignore */ url)])
      .then(([, carbon]) => carbon).catch(() => null);
  }
  return carbonAssets;
}

export function clearReport() {
  generation++;
  for (const chart of displayedCharts) chart.destroy();
  displayedCharts = [];
}

export function chartSpecs(result) {
  const data = result.dashboard;
  if (!data) return { activity: [], discoveries: [], model: [] };
  const catalog = (rows, kind) => rows.map((row, i) => {
    const label = kind === "Artist" ? row.artist : [row.album, row.artist].filter(Boolean).join(", ");
    return point("Plays", String(i + 1), row.trackplays, label);
  }).filter(({ value }) => value > 0);
  const activity = [
    { title: "Plays by month", description: "Calendar-year plays over 30 seconds.",
      graph: "column", unit: "Plays", points: data.monthly.map((row) => point("Plays", months(row.month), row.plays)) },
    { title: "Discoveries by month", description: "Tracks first played for more than 30 seconds this year.",
      graph: "column", unit: "Tracks", points: data.monthly.map((row) => point("Discoveries", months(row.month), row.discoveries)) },
    { title: "Most-played artists", description: "Ranked by actual calendar-year plays.",
      graph: "bar", unit: "Plays", points: catalog(data.artists, "Artist") },
    { title: "Most-played albums", description: "Ranked by actual calendar-year plays.",
      graph: "bar", unit: "Plays", points: catalog(data.albums, "Album") },
  ];
  const raw = !result.tracks.length;
  const top = (raw ? result.rawTracks : result.tracks).slice(0, 6);
  const discoveries = [
    {
      title: raw ? "Your most-played tracks" : "Observed vs. estimated plays",
      description: raw ? "Actual plays recorded in the selected calendar year."
        : result.validationStatus === "linear"
          ? "Returning tracks keep their actual plays. New discoveries use a linear first-year estimate."
          : "The top normalized tracks, with their observed plays and the projected full-year count.",
      graph: "bar", unit: "Plays", points: top.flatMap((row) => {
        const rank = String(row.normalized_rank ?? row.rank);
        const label = [trackName(row), row.artist].filter(Boolean).join(", ");
        const uri = row.spotify_track_uri ?? row.canonical_track_id;
        return raw ? [point("Calendar-year plays", rank, row.trackplays, label, uri)] : [
          point("Observed", rank, row.observed_first_year_trackplays, label, uri),
          point("Normalized plays", rank, row.projected_first_year_trackplays, label, uri),
        ];
      }),
    },
    { title: "Biggest ranking gains",
      description: data.rankGainMinDays
        ? `Places gained over rank by observed plays. Tracks need qualifying plays on at least ${data.rankGainMinDays} different days. These are likely missed in a standard annual Top 100 list.`
        : "Places gained over rank by observed plays in the reporting year.",
      empty: !raw && data.rankGainMinDays ? "No tracks with enough listening history gained rank." : undefined,
      graph: "bar", unit: "Places gained", points: data.rankGains.map((row) =>
        point("Places gained", String(row.rank), row.gain, [trackName(row), row.artist].filter(Boolean).join(", "),
          row.spotify_track_uri ?? result.tracks.find((track) => track.normalized_rank === row.rank)?.spotify_track_uri)) },
  ];
  if (discoveries.every((spec) => spec.points.length)) {
    const height = Math.max(barRowHeight(raw ? 1 : 2) * top.length,
      barRowHeight(1) * data.rankGains.length);
    for (const spec of discoveries) spec.minPlotHeight = height;
  }
  const model = [
    { title: "How quickly tracks pick up plays", description: "Cumulative share of first-year plays in the training sample. The track-weighted curve gives each track equal weight.",
      graph: "line", unit: "Share of first-year plays", format: "fraction", domain: [0, 1],
      points: data.lifecycle.flatMap((row) => [
        point("Weighted by plays", row.day, row.playWeighted), point("Equal weight per track", row.day, row.trackWeighted),
      ]) },
    { title: "Ranking accuracy on past listening", description: "Spearman rank correlation against fully observed first-year ranks. Higher is better.",
      graph: "bar", unit: "Rank correlation", format: "correlation", domain: [-1, 1], points: data.benchmarks
        .filter((row) => Number.isFinite(row.correlation)).map((row) => point("Rank correlation", row.method, row.correlation)) },
  ];
  return { activity, discoveries, model };
}

function formatValue(value, format) {
  if (format === "fraction") return percentage.format(value);
  return (format === "correlation" ? correlation : number).format(value);
}

function drawFallback(container, spec, groups, categories, trackUris) {
  const bindTooltip = spec.graph === "line" ? null : createHoverTooltip(container);
  const width = 540;
  const margin = { top: 10, right: 18, bottom: 24, left: spec.graph === "bar" ? 158 : 42 };
  const height = spec.graph === "bar" ? Math.max(spec.minPlotHeight ?? 0, barRowHeight(groups.length) * categories.size) + margin.top + margin.bottom : 242;
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const values = spec.points.map(({ value }) => value);
  const min = spec.domain?.[0] ?? Math.min(0, ...values);
  const max = spec.domain?.[1] ?? Math.max(1, ...values);
  const scaleX = (value) => margin.left + (value - min) / (max - min) * plotWidth;
  const scaleY = (value) => margin.top + (max - value) / (max - min) * plotHeight;
  const categoriesByPosition = [...categories.keys()];
  const indexByCategory = new Map(categoriesByPosition.map((key, i) => [key, i]));
  const xStep = plotWidth / categories.size;
  const yStep = plotHeight / categories.size;
  const lineX = (value) => margin.left + value / (Math.max(...categoriesByPosition) || 1) * plotWidth;
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "fallback-chart");
  const add = (name, attrs, text) => {
    const node = document.createElementNS(svgNamespace, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    svg.append(node);
    return node;
  };
  const tick = (value) => spec.format ? formatValue(value, spec.format) : compact.format(value);
  const ticks = [min, (min + max) / 2, max];
  if (spec.graph === "bar") {
    for (const value of ticks) {
      const x = scaleX(value);
      add("line", { x1: x, x2: x, y1: margin.top, y2: height - margin.bottom, class: "gridline" });
      add("text", { x, y: height - 5, "text-anchor": "middle" }, tick(value));
    }
    for (const [i, [key, label]] of [...categories].entries()) {
      const text = add("text", { x: margin.left - 8, y: margin.top + yStep * (i + .5) + 4, "text-anchor": "end" },
        label.length > 23 ? label.slice(0, 22) + "…" : label);
      const href = spotifyTrackUrl(trackUris.get(key));
      if (href) {
        const link = add("a", { href, target: "_blank", rel: "noopener noreferrer", "aria-label": label, class: "track-link" });
        link.append(text);
      }
    }
    for (const { group, key, value, label } of spec.points) {
      const i = indexByCategory.get(key);
      const series = groups.indexOf(group);
      const height = barThickness - 2;
      const center = margin.top + yStep * (i + .5) + (series - (groups.length - 1) / 2) * barThickness;
      const bar = add("rect", { x: scaleX(Math.min(0, value)), y: center - height / 2,
        width: Math.abs(scaleX(value) - scaleX(0)), height, class: `series-mark series-${series}` });
      bindTooltip(bar, [label, groups.length > 1 ? group : "", formatValue(value, spec.format)].filter(Boolean).join(", "));
    }
  } else {
    for (const value of ticks) {
      const y = scaleY(value);
      add("line", { x1: margin.left, x2: width - margin.right, y1: y, y2: y, class: "gridline" });
      add("text", { x: margin.left - 8, y: y + 4, "text-anchor": "end" }, tick(value));
    }
    if (spec.graph === "line") {
      const last = Math.max(...categoriesByPosition);
      for (const age of [0, ...[90, 180, 270].filter((value) => value < last), last]) {
        add("text", { x: lineX(age), y: height - 5, "text-anchor": "middle" }, `${age}d`);
      }
      for (const [i, group] of groups.entries()) {
        const points = spec.points.filter((entry) => entry.group === group);
        add("polyline", { points: points.map(({ key, value }) => `${lineX(key)},${scaleY(value)}`).join(" "),
          class: `series-line series-${i}` });
      }
    } else {
      for (const { key, value } of spec.points) {
        const x = margin.left + (indexByCategory.get(key) + .5) * xStep;
        const y = scaleY(value);
        const bar = add("rect", { x: x - xStep * .3, y, width: xStep * .6, height: Math.max(0, scaleY(0) - y),
          class: "series-mark series-0" });
        bindTooltip(bar, `${categories.get(key)}, ${formatValue(value, spec.format)}`);
        add("text", { x, y: height - 5, "text-anchor": "middle" }, categories.get(key));
      }
    }
  }
  container.append(svg);
}

function drawCarbon(host, spec, groups, categories, carbon) {
  const { GroupedBarChart, LineChart, SimpleBarChart } = carbon;
  const Chart = spec.graph === "line" ? LineChart : groups.length > 1 ? GroupedBarChart : SimpleBarChart;
  const category = { mapsTo: "key", scaleType: spec.graph === "line" ? "linear" : "labels",
    ...(spec.graph === "line" ? { title: "Days since discovery" } : { ticks: { formatter: (value) => categories.get(value) ?? value } }) };
  const numeric = { mapsTo: "value", title: spec.unit, scaleType: "linear",
    ticks: { formatter: (value) => formatValue(value, spec.format) }, ... (spec.domain ? { domain: spec.domain } : {}) };
  const css = getComputedStyle(document.documentElement);
  const scale = Object.fromEntries(groups.map((group, i) => [group, css.getPropertyValue(`--chart-color-${i + 1}`).trim()]));
  return new Chart(host, {
    data: spec.points.map(({ group, key, value, label }) => ({ group, key: spec.graph === "line" ? key : label, value })),
    options: { theme: "g100", animations: false,
      height: spec.graph === "bar" ? `${Math.max(120, Math.max(spec.minPlotHeight ?? 0, barRowHeight(groups.length) * categories.size) + 54)}px` : "250px",
      axes: spec.graph === "bar" ? { left: category, bottom: numeric } : { left: numeric, bottom: category },
      color: { scale }, legend: { enabled: false }, toolbar: { enabled: false },
      tooltip: { enabled: spec.graph !== "line", valueFormatter: (value) => typeof value === "number" ? formatValue(value, spec.format) : value },
      ...(spec.graph === "bar" ? { bars: { maxWidth: barThickness } } : {}),
      ...(spec.graph === "line" ? { points: { enabled: false } } : {}),
    },
  });
}

function chartPanel(spec, version) {
  const panel = markup("article", "panel chart-panel");
  const heading = markup("header", "chart-heading");
  heading.append(markup("h4", "", spec.title), markup("p", "chart-description muted", spec.description));
  panel.append(heading);
  if (!spec.points.length) {
    panel.append(markup("p", "muted", spec.empty ?? "There is no data for this chart."));
    return panel;
  }
  const groups = [...new Set(spec.points.map(({ group }) => group))];
  const categories = new Map(spec.points.map(({ key, label }) => [key, label]));
  if (spec.graph === "bar") {
    const order = new Map(spec.points.filter((point) => point.group === groups.at(-1))
      .map(({ key, value }) => [key, value]));
    const sorted = [...categories].sort(([a], [b]) => (order.get(b) ?? 0) - (order.get(a) ?? 0));
    categories.clear();
    for (const entry of sorted) categories.set(...entry);
  }
  const footer = markup("div", "chart-footer");
  const trackUris = new Map(spec.points.filter(({ spotifyUri }) => spotifyTrackUrl(spotifyUri))
    .map(({ key, spotifyUri }) => [key, spotifyUri]));
  if (groups.length > 1) {
    const legend = markup("ul", "chart-legend");
    for (const [i, group] of groups.entries()) legend.append(markup("li", `series-${i}`, group));
    footer.append(legend);
  }
  const host = markup("div", "chart-host");
  if (!trackUris.size) host.setAttribute("aria-hidden", "true");
  drawFallback(host, spec, groups, categories, trackUris);
  panel.append(host);
  const details = markup("details", "chart-data disclosure");
  details.append(markup("summary", "", "View chart data"));
  const scroll = markup("div", "table-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", spec.title);
  const table = markup("table", "data-table");
  const thead = table.createTHead().insertRow();
  for (const label of [spec.graph === "line" ? "Day" : spec.graph === "column" ? "Month" : "Category", ...groups]) {
    const column = markup("th", "", label);
    column.scope = "col";
    thead.append(column);
  }
  const byGroup = new Map(groups.map((group) => [group, new Map()]));
  for (const { group, key, value } of spec.points) byGroup.get(group).set(key, value);
  const tbody = table.createTBody();
  for (const [key, label] of categories) {
    const row = tbody.insertRow();
    row.insertCell().append(trackTitle(label, trackUris.get(key)));
    for (const group of groups) {
      const value = byGroup.get(group).get(key);
      row.insertCell().textContent = value === undefined ? "—" : formatValue(value, spec.format);
    }
  }
  scroll.append(table);
  details.append(scroll);
  footer.prepend(details);
  panel.append(footer);
  if (spec.graph === "bar" || trackUris.size) return panel;
  loadCarbon().then((carbon) => {
    if (!carbon || version !== generation || !host.isConnected) return;
    try {
      host.replaceChildren();
      displayedCharts.push(drawCarbon(host, spec, groups, categories, carbon));
    } catch {
      host.replaceChildren();
      drawFallback(host, spec, groups, categories, trackUris);
    }
  });
  return panel;
}

export function renderReadout(result) {
  clearReport();
  const data = result.dashboard;
  const metrics = document.getElementById("report-metrics");
  const summary = document.getElementById("validation-summary");
  const coverage = document.getElementById("data-coverage");
  const listening = document.getElementById("listening");
  const method = document.getElementById("method");
  for (const element of [metrics, listening, method]) element.hidden = !data;
  document.querySelector(".section-nav").hidden = !data;
  if (!data) return;

  const previous = data.previousYearMetrics;
  const returningShare = data.calendarTrackplays ? data.returningTrackplays / data.calendarTrackplays : null;
  const previousShare = previous?.calendarTrackplays ? previous.returningTrackplays / previous.calendarTrackplays : null;
  const metricsData = [
    ["Qualified plays", number.format(data.calendarTrackplays), "Calendar-year plays over 30 seconds.",
      data.calendarTrackplays, previous?.calendarTrackplays],
    ["Time listened", `${number.format(data.listeningMs / 3600000)} h`, "All recorded music listening this year.",
      data.listeningMs / 3600000, previous?.listeningMs / 3600000, " h"],
    ["Discovery cohort", number.format(result.eligibleDiscoveries),
      `Tracks first discovered in the reporting year.`,
      result.eligibleDiscoveries, previous?.eligibleDiscoveries],
    ["Returning listening", returningShare === null ? "—" : percentage.format(returningShare),
      "Share of plays from tracks discovered before January.", returningShare, previousShare, " pp"],
  ];
  metrics.replaceChildren();
  const bindTooltip = createHoverTooltip(metrics);
  for (const [label, value, description, current, prior, unit = ""] of metricsData) {
    metrics.append(metric(label, value, description, comparison(previous?.year, current, prior, unit), bindTooltip));
  }
  const charts = chartSpecs(result);
  for (const [key, id] of [["activity", "activity-charts"], ["discoveries", "discovery-charts"], ["model", "model-charts"]]) {
    const panels = charts[key].filter((spec) => spec.points.length || spec.empty).map((spec) => chartPanel(spec, generation));
    if (panels.length % 2 === 1) panels.at(-1).classList.add("chart-panel--wide");
    document.getElementById(id).replaceChildren(...panels);
  }

  const validation = result.validation;
  summary.hidden = !validation;
  if (validation) {
    const coverageText = Number.isFinite(validation.trackplayCoverage)
      ? ` ${percentage.format(validation.trackplayCoverage)} of observed outcomes fell in the nominal ${percentage.format(validation.intervalTarget)} prediction intervals.` : "";
    summary.textContent = `${number.format(validation.observed)} of ${number.format(validation.eligible)} tracks in the ${validation.year} discovery cohort had complete first-year outcomes.${coverageText}`;
  }
  const info = data.importSummary;
  coverage.hidden = !info;
  if (info) {
    const details = [
      ["Export coverage", `${day(info.coverageStart)} to ${day(info.coverageEnd)}`],
      ["Files read", number.format(info.filesImported)], ["Files ignored", number.format(info.ignoredFiles)],
      ["Music events", number.format(info.playbackEvents)], ["Duplicate events removed", number.format(info.duplicateEvents)],
      ["Tracks in export", number.format(info.uniqueTracks)], ["Potential coverage gaps", number.format(info.coverageGaps)],
      ["Reporting time zone", result.timezone],
    ];
    document.getElementById("import-details").replaceChildren(...details.map(([label, value]) => {
      const entry = markup("div");
      entry.append(markup("dt", "", label), markup("dd", "", value));
      return entry;
    }));
  }
}

function comparison(year, current, previous, unit) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return "Prior-year comparison unavailable";
  const change = current - previous;
  const absolute = signedNumber.format(unit === " pp" ? change * 100 : change) + unit;
  const relative = previous ? ` (${signedPercent.format(change / previous)})` : "";
  return `vs. ${year}: ${absolute}${relative}`;
}

function metric(label, value, description, note, bindTooltip) {
  const card = markup("div", "metric");
  const title = markup("button", "metric-title", label);
  title.type = "button";
  title.setAttribute("aria-description", description);
  bindTooltip(title, description);
  card.append(title, markup("p", "metric-value", value), markup("p", "metric-note", note));
  return card;
}
