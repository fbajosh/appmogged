import { formatted, node, renderChart } from "./analytics-charts.js";
import { diagnosticsCards, distributionCards } from "./analytics-priority-two.js";
import { exploratoryCards } from "./analytics-priority-three.js";
import { formatNormalizedPlays } from "./format-plays.js";

const MAX_POINTS = 1600;
const TOP = 100;
const hours = (ms) => `${formatted(ms / 3600000)} h`;
const trackName = (p) => [p.track || "Unknown track", p.artist].filter(Boolean).join(", ");
const percent = (p) => `${formatted(p)}%`;
const yearOf = (p) => p.discovery.slice(0, 4);
const logTick = (value) => formatted(Math.expm1(value));
const axisScale = (mode) => mode === "log" ? Math.log1p : (value) => value;
const COUNT_FORMAT = ["Track retention", "Trackplays", "Listening duration"];
const AGE_SERIES = ["Under 1 year", "1–2 years", "2–3 years", "3–4 years", "4+ years", "Age unknown / before discovery"];

function scopeYear(rows, year) {
  return year === "all" ? rows : rows.filter((row) => yearOf(row) === year);
}

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[i] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : 0;
}

function topTracks(rows, score) {
  return rows.toSorted((a, b) => score(b) - score(a) || a.id.localeCompare(b.id)).slice(0, TOP);
}

function sample(rows) {
  if (rows.length <= MAX_POINTS) return rows;
  const extremes = new Set([...topTracks(rows, (r) => r.x), ...topTracks(rows, (r) => r.y),
    ...topTracks(rows, (r) => r.size ?? 0), ...rows.filter((r) => r.rank && r.rank <= TOP)]);
  const remainder = rows.filter((row) => !extremes.has(row)).sort((a, b) => a.id.localeCompare(b.id));
  const slots = MAX_POINTS - extremes.size;
  for (let i = 0; i < slots; i++) extremes.add(remainder[Math.floor(i * remainder.length / slots)]);
  return [...extremes];
}

function pointSpec(settings, rows) {
  const plotted = sample(rows);
  const note = [settings.note, plotted.length < rows.length
    ? `Showing ${formatted(plotted.length)} of ${formatted(rows.length)} tracks. Top-ranked tracks and extreme values are retained.`
    : null].filter(Boolean).join(" ");
  const bounds = (key) => {
    let low = 0, high = 0;
    for (const row of rows) {
      low = Math.min(low, row[key]);
      high = Math.max(high, row[key]);
    }
    return low === high ? [low, low + 1] : [low, high];
  };
  return { ...settings, xDomain: settings.xDomain ?? bounds("x"), yDomain: bounds("y"), data: plotted, note };
}

function discoveryBias(data, controls) {
  const rows = data.bias[controls.cutoff].filter((p) => controls.population === "all" || (controls.population === "sixDays" ? p.days >= 6 : p.rank <= TOP));
  const multiplier = controls.measure === "multiplier";
  const points = rows.filter((p) => !multiplier || Number.isFinite(p.multiplier)).map((p) => {
    const remaining = Math.max(0, p.estimate - p.observed);
    const label = trackName(p);
    return { id: p.id, rank: p.rank, cutoff: controls.cutoff, x: Date.parse(p.discovery),
      y: multiplier ? p.multiplier : remaining, size: p.observed,
      group: p.rank <= TOP ? "Top 100" : "Other discoveries",
      hint: `${label}, ${p.discovery}, ${formatted(p.age)} days observed, ${formatted(p.observed)} observed, ${formatNormalizedPlays(p.estimate)} estimated, +${formatNormalizedPlays(remaining)} remaining, ${formatted(p.multiplier)}×, rank ${p.rank}`,
      cells: [label, p.discovery, formatted(p.age), p.observed, formatNormalizedPlays(p.estimate), formatNormalizedPlays(remaining), `${formatted(p.multiplier)}×`, p.rank] };
  });
  const dateTick = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  const extent = points.reduce(([start, end], p) => [Math.min(p.x, start), Math.max(p.x, end)], [Infinity, -Infinity]);
  if (extent[0] === extent[1]) extent[1] += 86400000;
  return pointSpec({ kind: "bubble", xDomain: extent, xLabel: "Discovery date",
    yLabel: multiplier ? "Normalization multiplier" : "Additional estimated trackplays",
    yTick: multiplier ? formatted : formatNormalizedPlays,
    xTick: (value) => dateTick.format(new Date(value)),
    headers: ["Track", "Discovery", "Age (days)", "Observed", "Estimated", "Remaining", "Multiplier", "Rank"],
    empty: "There are no eligible first-year estimates for this cutoff." }, points);
}

export function interestChart(data, controls) {
  const index = ["7", "14", "30", "60"].indexOf(controls.window);
  const scale = axisScale(controls.scale);
  let population = scopeYear(data.historical, controls.year);
  if (controls.population === "top") population = topTracks(population, (p) => p.plays);
  if (controls.population === "sixDays") population = population.filter((p) => p.days >= 6);
  const initial = median(population.map((p) => p.initial[index]));
  const later = median(population.map((p) => p.plays - p.initial[index]));
  const points = population.map((p) => {
    const a = p.initial[index], b = p.plays - a;
    const group = a > initial ? b > later ? "Lasting favorites" : "Short-lived obsessions"
      : b > later ? "Slow burns" : "Passing interests";
    return { id: p.id, x: scale(a), y: scale(b), group,
      hint: `${trackName(p)}, ${p.discovery}, ${a} initial, ${b} later, ${p.plays} total, ${p.days} active days, ${group}`,
      cells: [trackName(p), p.discovery, a, b, p.plays, p.days, group] };
  });
  const uninformative = new Set(points.map((p) => p.group)).size < 4;
  const logged = controls.scale === "log";
  return pointSpec({ kind: "scatter", xRef: scale(initial), yRef: scale(later),
    xLabel: `Trackplays in first ${controls.window} days`, yLabel: "Trackplays after initial window",
    xTick: logged ? logTick : undefined, yTick: logged ? logTick : undefined,
    note: `Median thresholds are ${formatted(initial)} initial and ${formatted(later)} later plays.${logged ? " Log scale uses log(1 + plays)." : ""}${uninformative ? " Ties and discrete counts leave some quadrants empty." : ""}`,
    headers: ["Track", "Discovery", "Initial", "Later", "Total", "Active days", "Category"],
    empty: "This selection has no tracks with a complete first year." }, points);
}

function intensityChart(data, controls, reportingYear) {
  const historical = controls.scope === "firstYear";
  const scale = axisScale(controls.scale);
  let population = scopeYear(historical ? data.historical : data.calendar, controls.year);
  if (controls.population === "top") population = topTracks(population, (p) => p.plays);
  if (controls.population === "sixDays") population = population.filter((p) => p.days >= 6);
  const rows = population.map((p) => {
    const average = p.plays / p.days;
    const year = yearOf(p);
    const group = year === String(reportingYear) ? `Discovered in ${reportingYear}`
      : year >= String(reportingYear - 2) ? "Discovered 1–2 years earlier" : "Discovered 3+ years earlier";
    return { id: p.id, x: scale(p.days), y: scale(average), size: p.plays, group,
      hint: `${trackName(p)}, ${p.plays} trackplays, ${p.days} active days, ${formatted(average)} plays per active day, ${p.first} to ${p.last}, ${group}`,
      cells: [trackName(p), p.plays, p.days, formatted(average), p.first, p.last, group] };
  });
  const logged = controls.scale === "log";
  return pointSpec({ kind: "bubble", xLabel: "Active listening days", yLabel: "Trackplays per active day",
    xTick: logged ? logTick : undefined, yTick: logged ? logTick : undefined,
    note: logged ? "Log scale uses log(1 + value)." : undefined,
    headers: ["Track", "Trackplays", "Active days", "Plays per active day", "First play", "Last play", "Discovery cohort"] }, rows);
}

function retentionChart(data, controls) {
  const title = COUNT_FORMAT[Number(controls.metric)];
  const cohortLabel = (year) => year <= data.firstObservedThrough ? `${year}ᴬ` : String(year);
  const yearLabel = (year) => data.completeYears.includes(year) ? String(year) : `${year}ᴮ`;
  const ageAxis = controls.axis === "age";
  const observed = new Set(data.months.filter((m) => m.activity).map((m) => Number(m.month.slice(0, 4))));
  const population = data.retention[Number(controls.population)];
  const rows = population.filter((p) => observed.has(p.listening)).map((p) => {
    const rate = 100 * p.played / p.size;
    const value = [rate, p.plays, p.duration / 3600000][Number(controls.metric)];
    const label = [percent(rate), formatted(p.plays), hours(p.duration)][Number(controls.metric)];
    const completeness = data.completeYears.includes(p.listening) ? "Complete" : "Incomplete";
    const x = ageAxis ? String(p.listening - p.discovery) : yearLabel(p.listening);
    return { x, y: cohortLabel(p.discovery), value, hint: `${cohortLabel(p.discovery)} → ${p.listening}, ${p.played} of ${p.size} tracks, ${percent(rate)}, ${p.plays} trackplays, ${hours(p.duration)}, ${completeness}`,
      cells: [cohortLabel(p.discovery), p.listening, p.size, p.played, percent(rate), p.plays, hours(p.duration), completeness, label] };
  });
  const columns = ageAxis ? data.years.map((_, i) => String(i)) : data.years.map(yearLabel);
  return { kind: "heatmap", data: rows, columns,
    cohorts: [...new Set(population.map((p) => cohortLabel(p.discovery)))],
    xLabel: ageAxis ? "Years since discovery" : "Listening year", yLabel: "Discovery year", unit: title,
    note: "A. First observed in the available history. B. Incomplete listening year. An empty cell means the period was unavailable.",
    headers: ["Cohort", "Listening year", "Cohort size", "Played", "Retention", "Trackplays", "Duration", "Coverage", title] };
}

export function libraryEvolution(data, controls) {
  const duration = controls.metric === "duration";
  const relative = controls.representation === "share";
  const periods = new Map();
  for (const month of data.months) {
    const [year, monthNumber] = month.month.split("-");
    const key = controls.granularity === "year" ? year : controls.granularity === "quarter"
      ? `${year} Q${Math.ceil(Number(monthNumber) / 3)}` : month.month;
    if (!periods.has(key)) periods.set(key, { incomplete: false, months: 0, recorded: false, values: AGE_SERIES.map(() => [0, 0]) });
    const bucket = periods.get(key);
    bucket.incomplete ||= month.incomplete;
    bucket.months++;
    if (!month.activity) continue;
    bucket.recorded = true;
    month.activity.forEach(([plays, ms], i) => {
      bucket.values[i][0] += plays;
      bucket.values[i][1] += ms;
    });
  }
  const periodMonths = { month: 1, quarter: 3, year: 12 }[controls.granularity];
  let max = 1;
  const position = (period, bucket) => period + (bucket.incomplete || bucket.months < periodMonths ? "ᴬ" : "");
  const rows = [...periods].flatMap(([period, bucket]) => {
    const { values } = bucket;
    if (!bucket.recorded) return [];
    const sums = values.map(([plays, ms]) => duration ? ms / 3600000 : plays);
    const total = sums.reduce((sum, value) => sum + value, 0);
    if (relative && !total) return [];
    max = Math.max(max, total);
    const x = position(period, bucket);
    return values.map(([plays, ms], i) => {
      const share = total ? 100 * sums[i] / total : 0;
      const group = AGE_SERIES[i];
      return { x, group, y: relative ? share : sums[i], hint: `${x}, ${group}, ${plays} trackplays, ${hours(ms)}, ${percent(share)}`,
        cells: [x, group, plays, hours(ms), percent(share)] };
    });
  });
  return { kind: "area", data: rows, xLabel: "Listening period",
    yLabel: relative ? "Share of listening" : duration ? "Listening hours" : "Trackplays",
    xTick: (value) => value, yTick: relative ? percent : formatted, yDomain: [0, relative ? 100 : max],
    positions: [...periods].map(([period, bucket]) => position(period, bucket)),
    forceFallback: true, edgeToEdge: true,
    note: "A. Incomplete period. Tracks first observed before the end of washout are grouped with unknown discovery age.",
    headers: ["Period", "Track age at playback", "Trackplays", "Duration", "Share"] };
}

const choices = (label, values) => [label, values];
const population = choices("Population", [["all", "All eligible tracks"], ["sixDays", "Played on 6+ days"], ["top", "Top 100"]]);
const scale = choices("Axis scale", [["linear", "Linear"], ["log", "Logarithmic"]]);

function card(title, description, controls, build, openTrack, observer) {
  const panel = node("article", null, "panel chart-panel analytics-panel");
  const heading = node("header", null, "chart-heading");
  heading.append(node("h4", title), node("p", description, "chart-description muted"));
  panel.append(heading);
  const form = node("div", null, "analytics-controls");
  const inputs = {};
  for (const [key, [label, options]] of Object.entries(controls)) {
    const hasPopulationNote = key === "population" && options.some(([value]) => value === "sixDays");
    const caption = node("span", label);
    if (hasPopulationNote) caption.append(node("sup", "1"));
    const field = node("label");
    field.append(caption);
    const select = node("select");
    select.setAttribute("aria-label", label);
    select.append(...options.map(([value, text]) => new Option(text, value)));
    field.append(select);
    form.append(field);
    inputs[key] = select;
  }
  const chart = node("div", null, "analytics-content");
  panel.append(form, chart);
  let cleanup;
  function draw() {
    cleanup?.();
    const spec = build(Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])));
    if (inputs.population?.querySelector('[value="sixDays"]')) {
      spec.note = [spec.note, "1. Played on 6+ days means at least one qualifying play on each of six distinct days in the selected window."]
        .filter(Boolean).join(" ");
    }
    cleanup = renderChart(chart, spec, openTrack);
  }
  form.addEventListener("change", () => {
    observer.unobserve(panel);
    draw();
  });
  observer.observe(panel);
  return { panel, draw, cleanup: () => cleanup?.() };
}

export function mountAnalytics(result, openTrack) {
  const listening = document.getElementById("listening-analytics");
  const tracks = document.getElementById("track-analytics");
  const models = document.getElementById("model-analytics");
  listening.replaceChildren();
  tracks.replaceChildren();
  models.replaceChildren();
  const data = result.visualizations;
  for (const id of ["advanced-activity", "advanced-tracks", "advanced-activity-nav", "advanced-tracks-nav"]) {
    document.getElementById(id).hidden = !data;
  }
  if (!data) return () => {};
  const cards = new Map();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting && cards.has(entry.target)) {
      observer.unobserve(entry.target);
      cards.get(entry.target).draw();
    }
  }, { rootMargin: "200px" });
  const add = (section, ...args) => {
    const chart = card(...args, observer);
    cards.set(chart.panel, chart);
    section.append(chart.panel);
  };
  const years = choices("Discovery year", [["all", "All years"], ...data.years.map((year) => [String(year), String(year)])]);
  add(tracks, "Discovery-date bias", "See how much first-year listening is still estimated for tracks discovered late. Bubble area represents observed plays.", {
    cutoff: choices("Observation cutoff", [["annual", "Annual cutoff"], ["nov", "November 15"]]),
    population: choices("Population", [["all", "All eligible discoveries"], ["sixDays", "Played on 6+ days"], ["top", "Top 100"]]),
    measure: choices("Y-axis", [["remaining", "Additional estimated trackplays"], ["multiplier", "Normalization multiplier"]]),
  }, (controls) => discoveryBias(data, controls), openTrack);
  add(tracks, "Infatuation vs. longevity", "Compare early enthusiasm with later listening in completed first-year histories.", {
    window: choices("Initial window", ["7", "14", "30", "60"].map((n) => [n, `${n} days`])), year: years, population, scale,
  }, (controls) => interestChart(data, controls), openTrack);
  add(tracks, "Listening intensity vs. persistence", "Compare repeat listening on active days with how many days a track returns. Bubble area represents trackplays.", {
    scope: choices("Listening window", [["calendar", String(result.reportingYear)], ["firstYear", "Completed first years"]]),
    year: years, population, scale,
  }, (controls) => intensityChart(data, controls, result.reportingYear), openTrack);
  add(listening, "Discovery cohort retention", "See how much of each year’s new music returns in later years.", {
    metric: choices("Metric", COUNT_FORMAT.map((label, index) => [String(index), label])),
    axis: choices("Horizontal axis", [["calendar", "Calendar year"], ["age", "Years since discovery"]]),
    population: choices("Population", [["0", "All discoveries"], ["1", "Tracks played at least twice"]]),
  }, (controls) => retentionChart(data, controls), null);
  add(listening, "Evolution of your music library", "Compare listening to new discoveries and established favorites. Track age is measured at each play.", {
    metric: choices("Metric", [["plays", "Trackplays"], ["duration", "Listening duration"]]),
    granularity: choices("Period", [["year", "Year"], ["quarter", "Quarter"], ["month", "Month"]]),
    representation: choices("Representation", [["share", "Percentage"], ["volume", "Absolute volume"]]),
  }, (controls) => libraryEvolution(data, controls), null);

  for (const settings of diagnosticsCards(data, openTrack)) add(models, ...settings);
  const exploratory = exploratoryCards(data, result, openTrack);
  for (const [section, charts] of [[listening, exploratory.listening], [tracks, exploratory.tracks], [models, exploratory.models]]) {
    for (const settings of charts) add(section, ...settings);
  }
  for (const settings of distributionCards(data, result.timezone)) add(listening, ...settings);
  listening.lastElementChild.classList.add("chart-panel--wide");
  const preparePrint = () => {
    for (const [panel, chart] of cards) {
      if (!panel.querySelector(".chart-footer, .analytics-chart, .chart-empty")) {
        observer.unobserve(panel);
        chart.draw();
      }
    }
  };
  window.addEventListener("beforeprint", preparePrint);
  return () => {
    window.removeEventListener("beforeprint", preparePrint);
    observer.disconnect();
    for (const chart of cards.values()) chart.cleanup();
    listening.replaceChildren();
    tracks.replaceChildren();
    models.replaceChildren();
  };
}
