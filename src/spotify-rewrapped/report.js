import { spotifyTrackUrl, trackTitle } from "./spotify.js";
import { createHoverTooltip } from "./hover-tooltip.js";
import { artistPortrait } from "./artist-images.js";
import { samplePortraits } from "./sample-portraits.js";
import { unavatarArtwork } from "./unavatar.js";
import { chartExportButton } from "./csv.js";
import { barGradient } from "./bar-gradient.js";
import { formatNormalizedPlays } from "./format-plays.js";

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
      stylesheet.href = "/spotify-rewrapped/charts/carbon.css";
      stylesheet.onload = resolve;
      stylesheet.onerror = () => { stylesheet.remove(); reject(new Error("Carbon stylesheet unavailable")); };
      document.head.append(stylesheet);
    });
    // Carbon is a prebuilt public asset. An absolute URL keeps Vite from adding ?import in dev.
    const url = new URL("/spotify-rewrapped/charts/carbon.mjs", window.location.origin).href;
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
  if (!data) return { activity: [], weekly: [], catalog: [], discoveries: [], model: [] };
  const detail = data.activity;
  const previous = data.previousYearMetrics?.year;
  const monthRows = detail?.monthly ?? data.monthly;
  const weekRows = detail?.weekly ?? [];
  const weekDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  const weekLabel = (row) => weekDate.format(new Date(row.week));
  function periodSpecs(rows, weekly) {
    const label = weekly ? weekLabel : (row) => months(row.month);
    const unit = weekly ? "week" : "month";
    const key = (row) => weekly ? row.week : row.month;
    const reference = (field) => new Map(rows.filter((row) => Number.isFinite(row[field])).map((row) => [key(row), row[field]]));
    return [
      { title: `Plays by ${unit}`,
        description: "Observed plays over 30 seconds, plus projected extra plays grouped by when each track was discovered.",
        graph: "column", unit: "Plays", period: unit, stacked: true, references: reference("previousPlays"), previous,
        points: rows.flatMap((row) => [
          point("Observed plays", key(row), row.plays, label(row)),
          ...(detail ? [point("Additional projected plays", key(row), row.additional, label(row))] : []),
        ]) },
      { title: `Discoveries by ${unit}`, description: "Tracks first played for more than 30 seconds this year.",
        graph: "column", unit: "Tracks", period: unit, references: reference("previousDiscoveries"), previous,
        points: rows.map((row) => point("Discoveries", key(row), row.discoveries, label(row))) },
    ];
  }
  const activity = periodSpecs(monthRows, false);
  const weekly = weekRows.length ? periodSpecs(weekRows, true) : [];
  const artistRows = detail?.artists ?? data.artists;
  const catalog = [
    { title: "Most-played artists", description: "Ranked by normalized plays. The white marker shows observed plays in the comparable period last year when available.",
      graph: "bar", unit: "Plays", limit: 10, previous,
      references: new Map(artistRows.flatMap((row, i) => Number.isFinite(row.previous) ? [[String(i), row.previous]] : [])),
      points: catalogPoints(artistRows, (row) => row.artist, Boolean(detail)) },
    { title: "Most-played albums", description: "Ranked by normalized plays, with observed plays shown alongside.",
      graph: "bar", unit: "Plays", limit: 10,
      points: catalogPoints(detail?.albums ?? data.albums, (row) => [row.album, row.artist].filter(Boolean).join(", "), Boolean(detail)) },
  ];
  const raw = !result.tracks.length;
  const top = (raw ? result.rawTracks : result.tracks).slice(0, 30);
  const discoveries = [
    {
      title: raw ? "Your most-played tracks" : "Observed vs. estimated plays",
      description: raw ? "Actual plays recorded in the selected calendar year."
        : result.validationStatus === "linear"
          ? "Returning tracks keep their actual plays. New discoveries use a linear first-year estimate."
          : "The top normalized tracks, with their observed plays and the projected full-year count.",
      graph: "bar", unit: "Plays", limit: 6, points: top.flatMap((row) => {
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
      graph: "bar", unit: "Places gained", limit: 10, points: data.rankGains.map((row) =>
        point("Places gained", String(row.rank), row.gain, [trackName(row), row.artist].filter(Boolean).join(", "),
          row.spotify_track_uri ?? result.tracks.find((track) => track.normalized_rank === row.rank)?.spotify_track_uri)) },
  ];
  if (discoveries.every((spec) => spec.points.length)) {
    const height = Math.max(barRowHeight(raw ? 1 : 2) * Math.min(6, top.length),
      barRowHeight(1) * Math.min(10, data.rankGains.length));
    for (const spec of discoveries) spec.minPlotHeight = height;
  }
  if (detail) {
    discoveries.push(
      { title: "Top track discoveries", description: "Tracks first played this year, ranked by observed qualifying plays.",
        graph: "bar", unit: "Plays", limit: 10, empty: "No track discoveries this year.",
        points: detail.trackDiscoveries.map((row, i) => point("Plays", String(i), row.trackplays,
          [trackName(row), row.artist].filter(Boolean).join(", "), row.canonical_track_id)) },
      { title: "Top artist discoveries", description: "Artists first played this year, ranked by observed qualifying plays.",
        graph: "bar", unit: "Plays", limit: 10, empty: "No artist discoveries this year.",
        points: catalogPoints(detail.artistDiscoveries, (row) => row.artist) },
    );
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
  return { activity, weekly, catalog, discoveries, model };
}

function catalogPoints(rows, label, normalized = false) {
  return rows.flatMap((row, i) => [
    point(normalized ? "Observed plays" : "Plays", String(i), row.trackplays, label(row)),
    ...(normalized ? [point("Normalized plays", String(i), row.normalized, label(row))] : []),
  ]);
}

function formatValue(value, format, group) {
  if (group === "Normalized plays" || group === "Additional projected plays") return formatNormalizedPlays(value);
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
  const totals = new Map();
  const values = spec.points.map(({ key, value }) => {
    if (!spec.stacked) return value;
    const total = (totals.get(key) ?? 0) + value;
    totals.set(key, total);
    return total;
  });
  for (const key of categories.keys()) {
    if (spec.references?.has(key)) values.push(spec.references.get(key));
  }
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
  const fillBar = spec.graph === "line" ? null : barGradient(svg);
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
      const box = { x: scaleX(Math.min(0, value)), y: center - height / 2,
        width: Math.abs(scaleX(value) - scaleX(0)), height };
      const bar = add("rect", { ...box, class: `series-mark series-${series}` });
      fillBar(bar, `var(--chart-color-${series + 1})`, box);
      bindTooltip(bar, [label, groups.length > 1 ? group : "", formatValue(value, spec.format, group)].filter(Boolean).join(", "));
    }
    for (const [key, value] of spec.references ?? []) {
      if (!indexByCategory.has(key)) continue;
      const x = scaleX(value), center = margin.top + yStep * (indexByCategory.get(key) + .5);
      const marker = add("line", { x1: x, x2: x, y1: center - barThickness, y2: center + barThickness, class: "chart-reference" });
      bindTooltip(marker, `${categories.get(key)}, ${spec.previous}: ${formatValue(value, spec.format)}`);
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
      const bases = new Map();
      const xFor = (key) => margin.left + (indexByCategory.get(key) + .5) * xStep;
      for (const { group, key, value } of spec.points) {
        const base = bases.get(key) ?? 0;
        const x = xFor(key);
        const y = scaleY(base + value);
        const series = groups.indexOf(group);
        const box = { x: x - xStep * .35, y, width: xStep * .7, height: Math.max(0, scaleY(base) - y) };
        const bar = add("rect", { ...box,
          class: `series-mark series-${series}${spec.stacked && series ? " series-additional" : ""}` });
        fillBar(bar, spec.stacked && series ? "var(--chart-additional)" : `var(--chart-color-${series + 1})`, box);
        bindTooltip(bar, `${categories.get(key)}, ${group.toLowerCase()}: ${formatValue(value, spec.format, group)}`);
        if (spec.stacked) bases.set(key, base + value);
      }
      const stride = spec.period === "week" ? Math.ceil(categories.size / 9) : 1;
      for (const [i, [key, label]] of [...categories].entries()) {
        if (i % stride === 0) add("text", { x: xFor(key), y: height - 5, "text-anchor": "middle" }, label);
      }
      for (const [key, value] of spec.references ?? []) {
        const x = xFor(key), y = scaleY(value);
        const marker = add("line", { x1: x - xStep * .43, x2: x + xStep * .43, y1: y, y2: y, class: "chart-reference" });
        bindTooltip(marker, `${categories.get(key)}, ${spec.previous}: ${formatValue(value, spec.format)}`);
      }
    }
  }
  container.append(svg);
}

function drawCarbon(host, spec, groups, carbon) {
  const css = getComputedStyle(document.documentElement);
  const scale = Object.fromEntries(groups.map((group, i) => [group, css.getPropertyValue(`--chart-color-${i + 1}`).trim()]));
  return new carbon.LineChart(host, {
    data: spec.points.map(({ group, key, value }) => ({ group, key, value })),
    options: { theme: "g100", animations: false, height: "250px",
      axes: {
        left: { mapsTo: "value", title: spec.unit, scaleType: "linear", domain: spec.domain,
          ticks: { formatter: (value) => formatValue(value, spec.format) } },
        bottom: { mapsTo: "key", title: "Days since discovery", scaleType: "linear" },
      },
      color: { scale }, legend: { enabled: false }, toolbar: { enabled: false },
      tooltip: { enabled: false }, points: { enabled: false },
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
  const actions = markup("div", "chart-actions");
  footer.append(actions);
  const trackUris = new Map(spec.points.filter(({ spotifyUri }) => spotifyTrackUrl(spotifyUri))
    .map(({ key, spotifyUri }) => [key, spotifyUri]));
  if (groups.length > 1 || spec.references?.size) {
    const legend = markup("ul", "chart-legend");
    for (const [i, group] of groups.entries()) {
      legend.append(markup("li", `series-${i}${spec.stacked && i ? " series-additional" : ""}`, group));
    }
    if (spec.references?.size) legend.append(markup("li", "legend-reference", String(spec.previous)));
    footer.append(legend);
  }
  const host = markup("div", "chart-host");
  if (!trackUris.size) {
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", spec.title);
  }
  panel.append(host);
  const period = spec.period === "week" ? "Week starting" : "Month";
  const headers = [spec.graph === "line" ? "Day" : spec.graph === "column" ? period : "Category", ...groups];
  if (spec.references?.size) headers.push(String(spec.previous));
  const byGroup = new Map(groups.map((group) => [group, new Map()]));
  for (const { group, key, value } of spec.points) byGroup.get(group).set(key, value);
  let visible;
  function drawRows(limit = categories.size) {
    visible = new Map([...categories].slice(0, limit));
    host.replaceChildren();
    drawFallback(host, { ...spec, points: spec.points.filter((p) => visible.has(p.key)) }, groups, visible, trackUris);
  }
  drawRows(spec.limit);
  if (spec.limit && categories.size > spec.limit) {
    const toggle = markup("button", "button button--ghost", "More");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", `More rows for ${spec.title}`);
    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "false";
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? "Less" : "More";
      toggle.setAttribute("aria-label", `${toggle.textContent} rows for ${spec.title}`);
      host.classList.toggle("chart-host--expanded", expanded);
      drawRows(expanded ? 30 : spec.limit);
    });
    actions.append(toggle);
  }
  actions.append(chartExportButton(spec.title, headers, () => [...visible].map(([key, label]) => {
    const row = [spec.period === "week" || spec.graph === "line" ? key : label, ...groups.map((group) => byGroup.get(group).get(key))];
    if (spec.references?.size) row.push(spec.references.get(key));
    return row;
  })));
  panel.append(footer);
  if (spec.graph !== "line" || trackUris.size) return panel;
  loadCarbon().then((carbon) => {
    if (!carbon || version !== generation || !host.isConnected) return;
    try {
      host.replaceChildren();
      displayedCharts.push(drawCarbon(host, spec, groups, carbon));
    } catch {
      host.replaceChildren();
      drawFallback(host, spec, groups, categories, trackUris);
    }
  });
  return panel;
}

export function renderReadout(result, { sample = false } = {}) {
  clearReport();
  const data = result.dashboard;
  const metrics = document.getElementById("report-metrics");
  const summary = document.getElementById("validation-summary");
  const coverage = document.getElementById("data-coverage");
  for (const id of ["report-metrics", "listening", "weekly-listening", "artists-albums", "method"]) {
    document.getElementById(id).hidden = !data;
  }
  document.getElementById("superlatives").hidden = !data?.activity;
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
  if (data.activity) {
    const activity = data.activity;
    const peakLabel = (peak) => peak ? `${number.format(peak.plays)} plays` : "—";
    const peakDate = (peak) => peak ? peak.day : "No qualifying plays";
    const cards = [
      ["Longest listening streak", `${activity.longestStreak} days`, "Consecutive days with at least one qualifying play in the report year.", `All time: ${activity.lifetimeStreak} days`],
      ["Average plays per day", number.format(activity.averagePlays), "Qualifying plays divided by the number of calendar days covered, including quiet days.",
        comparison(previous?.year, activity.averagePlays, previous?.averagePlays, "")],
      ["Busiest listening day", peakLabel(activity.busiestDay), "The day with the highest play count in the report year.", peakDate(activity.busiestDay)],
      ["Busiest day of all time", peakLabel(activity.lifetimeBusiestDay), "The day with the highest play count across the imported history. Ties go to the day with more listening time.", peakDate(activity.lifetimeBusiestDay)],
    ];
    for (const [title, value, description, note] of cards) {
      metrics.append(metric(title, value, description, note, bindTooltip));
    }
    renderSuperlatives(activity.awards, sample);
  }
  document.getElementById("weekly-listening").hidden = !data.activity;
  const charts = chartSpecs(result);
  for (const [key, id] of [["activity", "activity-charts"], ["weekly", "weekly-charts"],
    ["catalog", "catalog-charts"], ["discoveries", "discovery-charts"], ["model", "model-charts"]]) {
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

function portraitCard(artist, sample, samplePortrait) {
  const entry = markup("li", "rushmore-artist");
  const figure = markup("figure", "rushmore-portrait");
  const initials = artist.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
  const placeholder = markup("div", "rushmore-placeholder", initials);
  placeholder.setAttribute("aria-hidden", "true");
  const imageFrame = markup("div", "rushmore-image-frame");
  imageFrame.append(placeholder);
  figure.append(imageFrame);
  entry.append(markup("p", "rushmore-name", artist), figure);

  function makeImage() {
    const image = markup("img", "rushmore-image");
    image.alt = "";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    return image;
  }

  function reveal(image) {
    placeholder.hidden = true;
    image.classList.add("is-loaded");
  }

  async function showFallback() {
    if (sample || !entry.isConnected) return;
    const artwork = await unavatarArtwork(artist);
    if (!artwork || !entry.isConnected) return;
    const image = makeImage();
    const url = URL.createObjectURL(artwork);
    image.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      image.remove();
    }, { once: true });
    image.addEventListener("load", () => {
      URL.revokeObjectURL(url);
      reveal(image);
      figure.append(markup("figcaption", "rushmore-credit muted", "Apple Music artwork"));
    }, { once: true });
    imageFrame.append(image);
    image.src = url;
  }

  const lookup = sample ? Promise.resolve(samplePortrait) : artistPortrait(artist);
  lookup.then((portrait) => {
    if (!entry.isConnected) return;
    if (!portrait) return showFallback();
    const image = makeImage();
    if (sample) image.alt = `Sample photo of ${portrait.subject}`;
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.remove();
      showFallback();
    }, { once: true });
    image.addEventListener("load", () => {
      reveal(image);
      const caption = markup("figcaption", "rushmore-credit muted");
      const credits = markup("details", "rushmore-credit-details");
      const summary = markup("summary", "", "Image credits");
      summary.setAttribute("aria-label", `Image credits for ${portrait.subject ?? artist}’s photo`);
      const attribution = markup("p");
      if (portrait.credit) attribution.append(`Photo by ${portrait.credit}. `);
      const source = markup("a", "", "Wikimedia Commons");
      source.href = portrait.source;
      attribution.append(source, ", ");
      if (portrait.terms) {
        const license = markup("a", "", portrait.license);
        license.href = portrait.terms;
        attribution.append(license);
      } else {
        attribution.append(portrait.license);
      }
      attribution.append(". Cropped to square.");
      credits.append(summary, attribution);
      caption.append(credits);
      figure.append(caption);
    }, { once: true });
    imageFrame.append(image);
    image.src = portrait.thumbnail;
  });
  return entry;
}

function renderSuperlatives(awards, sample) {
  const host = document.getElementById("superlative-metrics");
  host.replaceChildren();
  const add = (title, value, note) => {
    const card = markup("article", "metric superlative");
    card.append(markup("h4", "metric-title", title));
    const name = markup("div", "superlative-value");
    name.append(value);
    card.append(name, markup("p", "metric-note", note));
    host.append(card);
  };
  const track = (row) => trackTitle(trackName(row), row.canonical_track_id);
  const hours = (row) => `${number.format(row.total_ms_played / 3600000)} hours listened`;
  const trackNote = (row, detail) => [row.artist, detail].filter(Boolean).join(", ");
  if (awards.track) add("Favorite song", track(awards.track), trackNote(awards.track, `${number.format(awards.track.trackplays)} plays`));
  if (awards.artist) add("Favorite artist", awards.artist.artist, hours(awards.artist));
  if (awards.album) add("Favorite album", awards.album.album, trackNote(awards.album, hours(awards.album)));
  if (awards.mostDays) add("Most days played", track(awards.mostDays), trackNote(awards.mostDays, `${awards.mostDays.days} different days`));
  for (const [row, title, age] of [
    [awards.consistentNew, "Most consistent newer track", "First played less than two years ago"],
    [awards.consistentOld, "Most consistent longtime favorite", "First played at least two years ago"],
  ]) {
    if (row) add(title, track(row), trackNote(row, `${row.weeks} active weeks this year. ${age}.`));
  }
  if (awards.comeback) add("Biggest comeback", track(awards.comeback), trackNote(awards.comeback, `${number.format(awards.comeback.daysAway)} days between plays`));
  const skipped = awards.mostSkipped;
  add("Most skipped song", skipped ? track(skipped) : "—",
    skipped ? trackNote(skipped, `${number.format(skipped.skips)} recorded skips`) : "No skips recorded this year.");
  const { artists, listeningMs, totalMs } = awards.rushmore;
  if (artists.length) {
    const card = markup("article", "metric superlative superlative--wide");
    const list = markup("ul", "rushmore-list");
    list.append(...artists.map((artist, index) => portraitCard(artist, sample, samplePortraits[index])));
    card.append(markup("h4", "metric-title", "Artist Mount Rushmore"), list);
    if (sample) card.append(markup("p", "metric-note", "Sample photos are illustrative."));
    if (totalMs > 0) {
      const subject = artists.length === 4 ? "These four artists" : artists.length === 1 ? "This artist" : "These artists";
      const hours = `${number.format(listeningMs / 3600000)} of ${number.format(totalMs / 3600000)} hours`;
      card.append(markup("p", "rushmore-share muted",
        `${subject} made up ${percentage.format(listeningMs / totalMs)} of your listening this year (${hours}).`));
    }
    host.append(card);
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
