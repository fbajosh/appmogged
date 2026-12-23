import { formatted } from "./analytics-charts.js";
import { formatNormalizedPlays } from "./format-plays.js";

const percent = (fraction) => `${formatted(fraction * 100)}%`;
const hours = (ms) => `${formatted(ms / 3600000)} h`;
const yearOptions = (data, label = "All history") => [["all", label], ...data.years.map((year) => [String(year), String(year)])];
const yearOf = (track) => track.discovery.slice(0, 4);
const YEAR_DAYS = 365;

function artistLoyalty(data, controls) {
  const artists = data.artistLoyalty?.[controls.year] ?? [];
  const ranked = artists.toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const limit = controls.population === "top" ? 100 : 1600;
  const sampled = controls.population !== "top" && ranked.length > limit;
  const displayed = sampled ? ranked.slice(0, 100).concat(
    Array.from({ length: limit - 100 }, (_, i) => ranked[100 + Math.floor(i * (ranked.length - 100) / (limit - 100))])
  ) : ranked.slice(0, limit);
  const rows = displayed.map(([artist, plays, duration, tracks, days]) => ({
    x: tracks, y: plays, size: days, group: "Artists",
    hint: `${artist}, ${formatted(plays)} trackplays, ${formatted(tracks)} distinct tracks, ${formatted(days)} active days, ${hours(duration)}`,
    cells: [artist, plays, tracks, days, hours(duration)],
  }));
  return {
    kind: "bubble", xLabel: "Distinct tracks", yLabel: "Artist trackplays", data: rows, sizeLabel: "Active days",
    headers: ["Artist", "Trackplays", "Distinct tracks", "Active days", "Listening duration"],
    note: sampled ? `Showing ${formatted(displayed.length)} of ${formatted(ranked.length)} artists, including the 100 most played and a sample across the remaining ranks.`
      : displayed.length < ranked.length ? `Showing the ${formatted(displayed.length)} most-played artists out of ${formatted(ranked.length)}.` : undefined,
    empty: "There are no qualifying artist trackplays for this period.",
  };
}

function rotationTransitions(data, controls) {
  const thresholdIndex = ["90", "180", "365"].indexOf(controls.threshold);
  const groups = ["Discoveries", "Entered dormancy", "Rediscoveries"];
  const periods = new Map();
  for (const month of data.months) {
    const [year, number] = month.month.split("-");
    if (controls.year !== "all" && controls.year !== year) continue;
    const key = controls.granularity === "year" ? year : controls.granularity === "quarter"
      ? `${year} Q${Math.ceil(Number(number) / 3)}` : month.month;
    if (!periods.has(key)) periods.set(key, { counts: [0, 0, 0], incomplete: false, observed: false, months: 0 });
    const bucket = periods.get(key);
    bucket.months++;
    bucket.incomplete ||= month.incomplete;
    bucket.observed ||= Boolean(month.activity);
    const values = [month.discoveries, ...(month.transitions?.[thresholdIndex] ?? [0, 0])];
    values.forEach((value, i) => { bucket.counts[i] += value; });
  }
  const expected = { month: 1, quarter: 3, year: 12 }[controls.granularity];
  let skipped = false;
  const positions = [];
  const points = [];
  for (const [period, bucket] of periods) {
    const label = period + (bucket.incomplete || bucket.months < expected ? "ᴬ" : "");
    const x = positions.push(label) - 1;
    if (!bucket.observed && !bucket.counts.some(Boolean)) {
      skipped = true;
      continue;
    }
    bucket.counts.forEach((value, i) => points.push({ x, y: value, group: groups[i], breakBefore: skipped,
      hint: `${label}, ${groups[i]}, ${formatted(value)} tracks`, cells: [label, groups[i], value] }));
    skipped = false;
  }
  return {
    kind: "line", xDomain: [0, Math.max(1, positions.length - 1)], xTick: (value) => positions[Math.round(value)] ?? "",
    xLabel: "Listening period", yLabel: "Track transitions", data: points, headers: ["Period", "Transition", "Tracks"],
    forceFallback: points.some((point) => point.breakBefore),
    note: "A. Incomplete period. A track can enter dormancy and return more than once. Gaps in the export don’t count as observed silence.",
  };
}

function secondPlay(data, controls) {
  const population = data.historical.filter((track) => controls.year === "all" || yearOf(track) === controls.year);
  const observed = population.map((track) => track.secondPlay).filter(Number.isFinite).sort((a, b) => a - b);
  const n = population.length;
  const share = (through) => percent(observed.filter((day) => day <= through).length / n);
  const middle = Math.floor(observed.length / 2);
  const median = observed.length ? (observed[middle] + observed[Math.floor((observed.length - 1) / 2)]) / 2 : null;
  const width = Number(controls.bin);
  const count = Math.ceil(YEAR_DAYS / width);
  const bins = Array(count).fill(0);
  for (const age of observed) bins[Math.min(count - 1, Math.floor(age / width))]++;
  return {
    kind: "histogram", xLabel: "Days from discovery to second play", yLabel: "Tracks", xDomain: [0, YEAR_DAYS],
    edges: Array.from({ length: count - 1 }, (_, i) => (i + 1) * width),
    headers: ["Days after discovery", "Tracks"],
    nativeData: observed.map((value) => ({ group: "Second plays", x: value })),
    data: n ? bins.map((value, index) => {
      const start = index * width, finish = Math.min(YEAR_DAYS, (index + 1) * width);
      const period = `${start}–${finish}`;
      return { x: (start + finish) / 2, y: value, binStart: start, binEnd: finish, group: "Second plays",
        hint: `${period} days, ${formatted(value)} tracks`, cells: [period, value] };
    }) : [],
    forceFallback: !observed.length,
    note: n ? `${formatted(n)} completed lifecycles, Within 24 hours ${share(1)}, Within 7 days ${share(7)}, Within 30 days ${share(30)}, No second play in year one ${percent((n - observed.length) / n)}.${median == null ? "" : ` Median among tracks with a second play: ${formatted(median)} days.`}` : "",
    empty: "This cohort has no completed first-year histories.",
  };
}

export function persistenceSeries(tracks, group) {
  if (!tracks.length) return [];
  const spans = tracks.map((track) => track.span).sort((a, b) => a - b);
  let first = 0;
  return Array.from({ length: YEAR_DAYS + 1 }, (_, age) => {
    while (first < spans.length && spans[first] < age) first++;
    const fraction = (spans.length - first) / spans.length;
    return { x: age, y: fraction, group, hint: `${group}, day ${age}, ${percent(fraction)}, ${formatted(spans.length - first)} of ${formatted(spans.length)} tracks`,
      cells: [age, group, percent(fraction)] };
  });
}

function persistence(data, controls) {
  const tracks = data.historical.filter((track) => Number.isFinite(track.span));
  const top = tracks.toSorted((a, b) => b.plays - a.plays || a.id.localeCompare(b.id)).slice(0, 100);
  const groups = { all: [tracks, "All completed first years"], top: [top, "Historical top 100"] };
  const pick = (value) => groups[value] ?? [tracks.filter((track) => yearOf(track) === value), `${value} discoveries`];
  const primary = pick(controls.population);
  const comparison = controls.compare === "none" || controls.compare === controls.population ? [] : persistenceSeries(...pick(controls.compare));
  return {
    kind: "line", xLabel: "Days since discovery", yLabel: "Share with a play at or after this day",
    xDomain: [0, YEAR_DAYS], yDomain: [0, 1], yTick: percent, data: [...persistenceSeries(...primary), ...comparison],
    headers: ["Days since discovery", "Population", "Share with a subsequent play"],
    note: "The curve follows qualifying plays through year one. It measures first-year persistence only.",
    empty: "This population has no completed first-year histories.",
  };
}

export function uncertainty(result, controls) {
  const rows = result.tracks.filter((row) => row.model && row.model !== "linear_baseline"
    && [row.lower_trackplays, row.upper_trackplays, row.projected_first_year_trackplays].every(Number.isFinite));
  const width = (row) => row.upper_trackplays - row.lower_trackplays;
  const sort = {
    rank: (a, b) => a.normalized_rank - b.normalized_rank,
    width: (a, b) => width(b) - width(a) || a.normalized_rank - b.normalized_rank,
    relative: (a, b) => width(b) / b.projected_first_year_trackplays - width(a) / a.projected_first_year_trackplays || a.normalized_rank - b.normalized_rank,
    age: (a, b) => a.track_age_days - b.track_age_days || a.normalized_rank - b.normalized_rank,
  };
  const data = rows.toSorted(sort[controls.sort]).map((row) => {
    const label = [row.track || "Unknown track", row.artist].filter(Boolean).join(", ");
    const low = row.lower_trackplays, high = row.upper_trackplays;
    const estimate = row.projected_first_year_trackplays, observed = row.observed_first_year_trackplays;
    return { id: row.canonical_track_id, label, rank: row.normalized_rank, low, high, estimate, observed, age: row.track_age_days,
      hint: `#${row.normalized_rank} ${label}, ${formatted(observed)} observed, ${formatNormalizedPlays(estimate)} estimated, interval ${formatNormalizedPlays(low)}–${formatNormalizedPlays(high)}, ${formatted(row.track_age_days)} days observed`,
      cells: [label, row.normalized_rank, observed, formatNormalizedPlays(estimate), formatNormalizedPlays(low), formatNormalizedPlays(high), formatted(row.track_age_days)] };
  });
  const confidence = result.validation?.intervalTarget;
  return {
    kind: "interval", forceFallback: true, data,
    headers: ["Track", "Normalized rank", "Observed", "Estimated", "Lower bound", "Upper bound", "Days observed"],
    note: `${confidence == null ? "Calibrated" : `${percent(confidence)} nominal`} prediction intervals. The circle marks the estimate and the vertical tick marks observed plays.`,
    empty: "There are no calibrated prediction intervals for projected tracks in this ranking.",
  };
}

function uncertaintyByAge(result) {
  const intervals = uncertainty(result, { sort: "rank" }).data;
  const points = intervals.map((interval) => {
    const x = interval.age;
    const y = 100 * (interval.high - interval.low) / interval.estimate;
    return {
      id: interval.id, x, y, group: "Projected tracks",
      hint: `${interval.label}: ${formatted(x)} days observed, interval width ${formatted(y)}% of estimate`,
      cells: [interval.label, formatted(x), formatNormalizedPlays(interval.estimate), `${formatted(y)}%`],
    };
  });
  return { kind: "scatter", data: points,
    xLabel: "Days observed", yLabel: "Interval width as % of estimate",
    yTick: (value) => `${formatted(value)}%`,
    headers: ["Track", "Days observed", "Estimated plays", "Relative interval width"],
    empty: "There are no calibrated prediction intervals for projected tracks in this ranking." };
}

export function exploratoryCards(data, result, openTrack) {
  const cohorts = [...new Set(data.historical.map(yearOf))].sort().map((year) => [year, `${year} discoveries`]);
  const populations = [["all", "All completed first years"], ["top", "Historical top 100"], ...cohorts];
  return {
    tracks: [
      ["Artist loyalty", "See which artists you revisit across many tracks and listening days. Bubble area represents active days.", {
        year: ["Listening year", yearOptions(data)],
        population: ["Population", [["all", "All artists"], ["top", "Top 100 by trackplays"]]],
      }, (controls) => artistLoyalty(data, controls), null],
    ],
    listening: [
      ["Discovery and rediscovery", "Track when songs first appear, fall out of rotation, or return after a break.", {
        threshold: ["Dormancy threshold", [["180", "180 days"], ["90", "90 days"], ["365", "365 days"]]],
        granularity: ["Period", [["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]]],
        year: ["Listening year", yearOptions(data)],
      }, (controls) => rotationTransitions(data, controls), null],
      ["Time to second play", "See how soon you came back to a new discovery during its first year.", {
        year: ["Discovery year", [["all", "All completed cohorts"], ...cohorts]],
        bin: ["Histogram bin width", [["7", "7 days"], ["1", "1 day"], ["30", "30 days"], ["90", "90 days"]]],
      }, (controls) => secondPlay(data, controls), null],
      ["Listening persistence", "See what share of discovered tracks were played again at or after each point in their first year.", {
        population: ["Population", populations],
        compare: ["Compare with", [["top", "Historical top 100"], ["none", "No comparison"], ...populations.filter(([key]) => key !== "top")]],
      }, (controls) => persistence(data, controls), null],
    ],
    models: [
      ["Prediction uncertainty", "See the range of first-year plays estimated for tracks in the normalized top 100.", {
        sort: ["Sort by", [["rank", "Normalized rank"], ["width", "Widest interval"], ["relative", "Widest relative interval"], ["age", "Least time observed"]]],
      }, (controls) => uncertainty(result, controls), openTrack],
      ["How observation time affects uncertainty", "Compare the width of each prediction interval with its estimated play count. Larger percentages mean more uncertainty.", {},
        () => uncertaintyByAge(result), openTrack],
    ],
  };
}
