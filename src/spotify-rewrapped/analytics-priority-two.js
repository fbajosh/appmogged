import { formatted } from "./analytics-charts.js";
import { formatNormalizedPlays } from "./format-plays.js";

const percent = (value) => `${formatted(value)}%`;
const hours = (ms) => `${formatted(ms / 3600000)} h`;
const percentFraction = (value) => percent(value * 100);
const groupLabels = ["Personalized", "Linear annualization", "Observed trackplays"];
const datasets = [["validation", "Independent validation"], ["development", "Development"]];
const axisModes = [["linear", "Linear"], ["log", "Logarithmic"]];
const observeWindows = ["7", "14", "30", "60", "90", "180"];
const years = (data, first = "All history") => [["all", first], ...data.years.map((year) => [String(year), String(year)])];
const unavailable = "A fitted personalized model and fully observed evaluation tracks are needed for this chart.";

function metricText(value, format = formatted) {
  return Number.isFinite(value) ? format(value) : "—";
}

function predictionSpec(diagnostics, controls) {
  const dataset = diagnostics?.[controls.dataset];
  const points = dataset?.scatter[controls.window] ?? [];
  const method = Number(controls.method);
  const log = controls.scale === "log";
  const scale = log ? Math.log1p : (value) => value;
  const tick = log ? (value) => formatted(Math.expm1(value)) : formatted;
  const summary = dataset?.summaries[controls.window]?.[method];
  const high = scale(Math.max(1, ...points.map((p) => Math.max(p[2], p[method + 3][0]))));
  return {
    kind: "scatter", square: true, diagonal: [0, high], forceFallback: true,
    xDomain: [0, high], yDomain: [0, high],
    xLabel: "Actual first-year trackplays", yLabel: "Predicted first-year trackplays", xTick: tick,
    yTick: log ? (value) => formatNormalizedPlays(Math.expm1(value)) : formatNormalizedPlays,
    empty: unavailable,
    note: [summary && `${formatted(summary.n)} evaluated tracks${points.length < summary.n ? `, ${formatted(points.length)} shown` : ""}, Mean absolute error ${metricText(summary.mae)}, Mean signed error ${metricText(summary.bias)}, Spearman ${metricText(summary.spearman)}, Top-100 overlap ${metricText(summary.top100, percentFraction)}.`,
      "The diagonal shows a perfect prediction. Points above it were overpredicted.",
      log && "Log axes use log(1 + plays)."].filter(Boolean).join(" "),
    headers: ["Track", "Observed at cutoff", "Actual first year", "Prediction", "Absolute error", "Prediction interval"],
    data: points.map(([id, observed, actual, personalized, linear]) => {
      const [prediction, lower, upper] = method ? linear : personalized;
      const metadata = dataset.metadata[id];
      const label = [metadata.track || "Unknown track", metadata.artist].filter(Boolean).join(", ");
      const error = Math.abs(actual - prediction);
      const interval = lower == null ? "—" : `${formatNormalizedPlays(lower)}–${formatNormalizedPlays(upper)}`;
      return { id, x: scale(actual), y: scale(prediction), group: groupLabels[method],
        cells: [label, observed, actual, formatNormalizedPlays(prediction), formatted(error), interval],
        hint: `${label}, ${observed} observed, ${actual} actual, ${formatNormalizedPlays(prediction)} predicted, ${formatted(error)} absolute error, interval ${interval}` };
    }),
  };
}

const convergenceMetrics = {
  spearman: ["Spearman rank correlation", formatted, [-1, 1]],
  mae: ["Mean absolute error", formatted],
  top100: ["Top-100 overlap", percentFraction, [0, 1]],
  coverage: ["Prediction interval coverage", percentFraction, [0, 1]],
};

function convergenceSpec(diagnostics, controls) {
  const dataset = diagnostics?.[controls.dataset];
  const [yLabel, format, domain] = convergenceMetrics[controls.metric];
  const horizon = Number(controls.range);
  const points = [];
  const previous = new Map();
  const windows = Object.entries(dataset?.summaries ?? {}).map(([day, metrics]) => [Number(day), metrics])
    .filter(([day]) => day <= horizon).sort(([a], [b]) => a - b);
  for (const [index, [day, results]] of windows.entries()) {
    results.forEach((summary, i) => {
      const y = summary[controls.metric];
      if (!Number.isFinite(y)) return;
      const group = groupLabels[i];
      points.push({ x: day, y, group, breakBefore: previous.has(group) && previous.get(group) !== index - 1,
        hint: `${group}, day ${day}, ${format(y)}, ${formatted(summary.n)} tracks`,
        cells: [day, group, format(y), summary.n] });
      previous.set(group, index);
    });
  }
  const xRef = diagnostics?.minimumDays;
  return { kind: "line", data: points, xLabel: "Days observed", yLabel, yTick: format,
    xDomain: [0, horizon], yDomain: domain, xRef: xRef > 0 && xRef <= horizon ? xRef : undefined,
    forceFallback: points.some((point) => point.breakBefore),
    headers: ["Days observed", "Method", yLabel, "Tracks"], empty: unavailable,
    note: [xRef > 0 && `Reference line shows the ${xRef}-day ${diagnostics.provisionalCutoff ? "provisional" : "selected"} minimum.`,
      controls.dataset === "validation" ? "Independent validation checks the fitted model on a separate cohort." : "Development results were used to select the model and cutoff."].filter(Boolean).join(" ") };
}

function concentrationSpec(data, controls) {
  const metric = Number(controls.metric);
  const selected = data.concentration?.[controls.year]?.[controls.entity]?.[metric];
  const other = controls.comparison === "none" || controls.comparison === controls.year
    ? null : data.concentration?.[controls.comparison]?.[controls.entity]?.[metric];
  const label = (year) => year === "all" ? "All history" : year;
  const formatSummary = (year, entry) => `${label(year)}, ${formatted(entry.n)} ${entry.n === 1 ? "entity" : "entities"}, Gini ${formatted(entry.gini)}, Top 1% ${percentFraction(entry.top1)}, Top 10% ${percentFraction(entry.top10)}.`;
  const points = [[controls.year, selected], [controls.comparison, other]].flatMap(([year, entry]) =>
    (entry?.curve ?? []).map(([x, y]) => ({ x, y, group: label(year),
      hint: `${label(year)}, ${percent(x)} of entities, ${percent(y)} of listening`, cells: [label(year), percent(x), percent(y)] })));
  const entity = controls.entity === "track" ? "tracks" : "artist names";
  const metricName = metric ? "listening duration" : "trackplays";
  return { kind: "line", square: true, diagonal: [0, 100], forceFallback: true,
    xDomain: [0, 100], yDomain: [0, 100], xTick: percent, yTick: percent,
    xLabel: `Cumulative share of ${entity}`, yLabel: `Cumulative share of ${metricName}`, data: points,
    headers: ["Period", "Share of entities", "Share of listening"],
    note: [selected && formatSummary(controls.year, selected), other && formatSummary(controls.comparison, other),
      `Includes ${entity} with positive ${metricName}${controls.entity === "artist" ? ", grouped by the artist name in the export" : ""}. The diagonal shows equal listening across entities.`].filter(Boolean).join(" ") };
}

function quantile(values, fraction) {
  const position = (values.length - 1) * fraction;
  const lower = Math.floor(position);
  return values[lower] + (position - lower) * (values[Math.ceil(position)] - values[lower]);
}

export function rotationSpec(data, controls) {
  const { population, from, to } = controls;
  let eligible = data.historical.filter((p) => Number(p.discovery.slice(0, 4)) >= Number(from)
    && Number(p.discovery.slice(0, 4)) <= Number(to) && Number.isFinite(p.span));
  if (population === "repeat") eligible = eligible.filter((p) => p.plays >= 2);
  if (population === "top") eligible = eligible.toSorted((a, b) => b.plays - a.plays || a.id.localeCompare(b.id)).slice(0, 100);
  const byYear = new Map();
  for (const point of eligible) {
    const year = point.discovery.slice(0, 4);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(point.span);
  }
  const boxes = [...byYear].sort(([a], [b]) => a.localeCompare(b)).map(([year, values]) => {
    const ordered = values.toSorted((a, b) => a - b);
    const q1 = quantile(ordered, .25), median = quantile(ordered, .5), q3 = quantile(ordered, .75);
    const fence = (q3 - q1) * 1.5;
    const low = ordered.find((value) => value >= q1 - fence);
    const high = ordered.findLast((value) => value <= q3 + fence);
    const outliers = ordered.filter((value) => value < low || value > high);
    const n = values.length;
    return { x: year, group: year, q1, median, q3, low, high, outliers,
      cells: [year, n, formatted(low), formatted(q1), formatted(median), formatted(q3), formatted(high), outliers.length],
      hint: `${year}, ${formatted(n)} tracks, median ${formatted(median)} days, Q1 ${formatted(q1)}, Q3 ${formatted(q3)}, whiskers ${formatted(low)}–${formatted(high)} days, ${formatted(outliers.length)} outliers` };
  });
  return { kind: "boxplot", data: boxes, nativeData: eligible.map((p) => ({ group: p.discovery.slice(0, 4), value: p.span })),
    positions: boxes.map((box) => box.x), xLabel: "Discovery year", yLabel: "Days until last first-year play",
    yDomain: [0, 365], headers: ["Discovery year", "Tracks", "Lower whisker", "Q1", "Median", "Q3", "Upper whisker", "Outliers"],
    note: "Whiskers extend to the last values within 1.5× the interquartile range. A single play has a span of zero days.",
    empty: "There are no completed first-year lifecycles for this selection." };
}

const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const clockMetrics = ["Trackplays", "Listening duration", "Discoveries"];

function clockSpec(data, controls) {
  const columns = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
  const yearly = controls.year === "all" ? Object.values(data.clock ?? {}) : [data.clock?.[controls.year]].filter(Boolean);
  const metric = Number(controls.metric);
  const average = controls.representation === "average";
  const unit = clockMetrics[metric];
  const cells = yearly.length ? dayNames.flatMap((day, weekday) => columns.flatMap((hour, i) => {
    const [plays, ms, discoveries, occurrences] = yearly.reduce((sum, cells) => {
      const value = cells[weekday * 24 + i];
      return sum.map((n, index) => n + value[index]);
    }, [0, 0, 0, 0]);
    if (!occurrences && !plays && !ms && !discoveries) return [];
    const total = [plays, ms, discoveries][metric];
    const normalized = average ? total / occurrences : total;
    const value = metric === 1 ? normalized / 3600000 : normalized;
    const label = metric === 1 ? hours(normalized) : formatted(normalized);
    return [{ x: hour, y: day, value, cells: [day, `${hour}:00`, plays, hours(ms), discoveries, occurrences, label],
      hint: `${day} at ${hour}:00, ${plays} trackplays, ${hours(ms)}, ${discoveries} discoveries, ${occurrences} observed hours, ${label} ${average ? "per observed hour" : "total"}` }];
  })) : [];
  return { kind: "heatmap", data: cells, columns, cohorts: dayNames, rowHeading: "Weekday", yLabel: "Day of week",
    forceFallback: new Set(cells.map((cell) => cell.x)).size < 24 || new Set(cells.map((cell) => cell.y)).size < 7,
    xLabel: "Local hour", unit: unit + (average ? " per observed hour" : ""),
    headers: ["Day", "Hour", "Trackplays", "Duration", "Discoveries", "Observed hours", unit] };
}

function monthlyVarietySpec(data, controls) {
  const months = data.months.filter(({ month }) => controls.year === "all" || month.startsWith(controls.year));
  let previous = -1;
  const points = months.flatMap((month, x) => {
    if (month.distinctTracks == null || month.activity == null) return [];
    const breakBefore = x > previous + 1;
    previous = x;
    const coverage = month.incomplete ? "Partial month" : "Complete month";
    return [["Distinct tracks", month.distinctTracks], ["Effective tracks", month.effectiveTracks]].map(([group, y]) => ({
      x, y, group, breakBefore,
      hint: `${month.month}, ${group}: ${formatted(y)} (${coverage.toLowerCase()})`,
      cells: [month.month, group, formatted(y), coverage],
    }));
  });
  return {
    kind: "line", data: points, xLabel: "Month", yLabel: "Tracks",
    xDomain: [0, Math.max(4, months.length - 1)], xTick: (value) => months[Math.round(value)]?.month ?? "",
    forceFallback: points.length <= 2 || points.some((point) => point.breakBefore),
    headers: ["Month", "Measure", "Tracks", "Coverage"],
    note: "Effective tracks is the number of equally played tracks that would give the same listening mix. A larger gap between the lines means more plays went to a smaller set of tracks. Partial months use the available history.",
  };
}

export function distributionCards(data, timezone) {
  const historicalYears = [...new Set(data.historical.map((row) => row.discovery.slice(0, 4)))].sort();
  const yearOptions = historicalYears.map((year) => [year, year]);
  return [
    ["Listening concentration", "See how much of your listening goes to a small share of your tracks or artists.", {
      entity: ["Entity", [["track", "Tracks"], ["artist", "Artists"]]],
      metric: ["Metric", [["0", "Trackplays"], ["1", "Listening duration"]]],
      year: ["Reporting year", years(data)],
      comparison: ["Compare with", [["none", "No comparison"], ...years(data)]],
    }, (controls) => concentrationSpec(data, controls), null],
    ["How long do discoveries stay in rotation?", "Compare the span from discovery to the last qualifying play within the first year.", {
      population: ["Population", [["all", "Completed first years"], ["repeat", "Tracks played at least twice"], ["top", "Historical top 100"]]],
      from: ["First discovery year", yearOptions], to: ["Last discovery year", yearOptions.toReversed()],
    }, (controls) => rotationSpec(data, controls), null],
    ["Monthly listening variety", "See how many different tracks you played and how evenly you spread your listening across them.", {
      year: ["Listening year", years(data)],
    }, (controls) => monthlyVarietySpec(data, controls), null],
    ["Listening clock", `Times use ${timezone}. Duration is assigned to the hour in which playback ended.`, {
      metric: ["Metric", clockMetrics.map((label, i) => [String(i), label])],
      year: ["Reporting year", years(data)],
      representation: ["Representation", [["total", "Total"], ["average", "Average per observed hour"]]],
    }, (controls) => clockSpec(data, controls), null],
  ];
}

export function diagnosticsCards(data, openTrack) {
  return [
    ["Predicted vs. actual first-year trackplays", "Compare first-year predictions with completed historical outcomes at the same simulated track age.", {
      dataset: ["Evaluation dataset", datasets],
      window: ["Observation window", observeWindows.map((day) => [day, `${day} days`])],
      method: ["Prediction method", [["0", groupLabels[0]], ["1", groupLabels[1]]]],
      scale: ["Axis scale", axisModes],
    }, (controls) => predictionSpec(data.diagnostics, controls), openTrack],
    ["Model convergence", "See how predictions change as more of each track’s first year becomes observable.", {
      dataset: ["Evaluation dataset", datasets],
      metric: ["Metric", Object.entries(convergenceMetrics).map(([value, [label]]) => [value, label])],
      range: ["Observation range", [["365", "Full first year"], ["30", "First 30 days"]]],
    }, (controls) => convergenceSpec(data.diagnostics, controls), null],
  ];
}

export function rankScatter(links, totals, actualKey, normalizedKey, linear) {
  const yLabel = linear ? "Linear estimate rank" : "Normalized rank";
  const labels = { gain: "Gained rank", loss: "Lost rank", same: "Unchanged rank" };
  const points = links.filter((link) => link.delta !== null).map(({ id, a, b, delta, category }) => {
    const name = [b.track || a.track || "Unknown track", b.artist || a.artist].filter(Boolean).join(", ");
    const discovery = (b.discovery ?? a.discovery)?.slice(0, 10) ?? "—";
    return { id, x: a.rank, y: b.rank, group: labels[category], cutoff: normalizedKey.endsWith("NOV") ? "nov" : "annual",
      hint: `${name}, ${discovery}, actual rank ${a.rank}, estimated rank ${b.rank}, ${delta > 0 ? "+" : ""}${delta} places, ${formatted(a.score)} actual-window plays, ${formatNormalizedPlays(b.score)} normalized plays`,
      cells: [name, discovery, a.rank, b.rank, delta, formatted(a.score), formatNormalizedPlays(b.score)] };
  });
  const dates = [actualKey, normalizedKey].map((key) => key.endsWith("NOV") ? "November 15" : "December 31");
  return { kind: "scatter", forceFallback: true, diagonal: [1, 100], xDomain: [1, 100], yDomain: [1, 100],
    xLabel: "Actual rank", yLabel, data: points, xTick: (v) => String(Math.round(v)), yTick: (v) => String(Math.round(v)),
    headers: ["Track", "Discovered", "Actual rank", yLabel, "Places gained", "Actual-window plays", "Normalized plays"],
    note: `Actual through ${dates[0]}. Estimates through ${dates[1]}. ${totals.shared} shared, ${totals.entered} entered, ${totals.exited} exited. Points below the diagonal gained rank.`,
    empty: `No tracks appear on both sides of this comparison. ${totals.entered} entered, ${totals.exited} exited.` };
}


export function rankMovement(links) {
  const bands = ["31+ lost", "16–30 lost", "6–15 lost", "1–5 lost", "No change",
    "1–5 gained", "6–15 gained", "16–30 gained", "31+ gained"];
  const counts = bands.map(() => 0);
  for (const { delta } of links) {
    if (delta === null) continue;
    const distance = Math.abs(delta);
    const band = distance === 0 ? 0 : distance <= 5 ? 1 : distance <= 15 ? 2 : distance <= 30 ? 3 : 4;
    counts[4 + Math.sign(delta) * band]++;
  }
  if (!counts.some(Boolean)) return { data: [], empty: "No tracks appear in both rankings." };
  return {
    kind: "histogram", forceFallback: true, xDomain: [-4.5, 4.5], yDomain: [0, Math.max(1, ...counts)],
    xLabel: "Places lost or gained", yLabel: "Tracks",
    xTick: (value) => ["Losses", "", "No change", "", "Gains"][Math.round((value + 4.5) / 2.25)],
    note: "Includes tracks ranked in both lists. Hover over a bar for its exact range.",
    data: bands.map((label, i) => {
      const x = i - 4;
      const y = counts[i];
      return { x, y, binStart: x - .5, binEnd: x + .5,
        group: x < 0 ? "Lost rank" : x > 0 ? "Gained rank" : "Same rank",
        hint: `${label}: ${y} ${y === 1 ? "track" : "tracks"}`, cells: [label, y] };
    }),
    headers: ["Rank movement", "Tracks"],
  };
}
