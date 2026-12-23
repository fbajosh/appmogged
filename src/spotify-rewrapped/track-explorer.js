import { formatted, node, renderChart } from "./analytics-charts.js";
import { trackTitle } from "./spotify.js";
import { formatNormalizedPlays } from "./format-plays.js";

function historyChart(track, mode, unit) {
  const lifetime = mode === "lifetime";
  const frequency = mode === "frequency";
  const terminal = mode === "cumulative" && !track.complete && !track.returning && track.estimate != null;
  let total = 0;
  const rows = [];
  let xTick;
  let xDomain;
  if (lifetime) {
    const start = new Date(`${track.discovery.slice(0, 7)}-01T00:00:00Z`);
    const end = track.through.slice(0, 7);
    const monthly = new Map(track.lifetime);
    const dates = [];
    while (start.toISOString().slice(0, 7) <= end) {
      const period = start.toISOString().slice(0, 7);
      const i = dates.push(period) - 1;
      const count = monthly.get(period) ?? 0;
      total += count;
      const missing = track.gaps.some(({ start, end }) => start.slice(0, 7) <= period && period <= end.slice(0, 7));
      if (!missing) rows.push({ x: i, y: total, breakBefore: rows.at(-1)?.x < i - 1,
        group: "Recorded plays", hint: `${period}, ${total} cumulative trackplays`, cells: [period, total] });
      start.setUTCMonth(start.getUTCMonth() + 1);
    }
    xTick = (value) => dates[Math.round(value)] ?? "";
    xDomain = [0, Math.max(1, dates.length - 1)];
  } else {
    const width = frequency ? Number(unit) : 1;
    const counts = new Map();
    for (const [age, count] of track.firstYear) {
      const key = Math.floor(age / width) * width;
      counts.set(key, (counts.get(key) ?? 0) + count);
    }
    for (let start = 0; start < track.age; start += width) {
      const end = Math.min(start + width, track.age);
      const count = counts.get(start) ?? 0;
      total += count;
      const missing = track.gaps.some((gap) => gap.ageStart < end && gap.ageEnd > start);
      const value = frequency ? count : total;
      if (!missing) rows.push({ x: frequency ? (start + end) / 2 : end, y: value,
        breakBefore: rows.at(-1)?.x < start, group: "Recorded plays",
        hint: `${formatted(start)}–${formatted(end)} days, ${value} ${frequency ? "" : "cumulative "}trackplays`,
        cells: [`${formatted(start)}–${formatted(end)}`, value] });
    }
    xDomain = [0, terminal ? 365 : Math.max(1, track.age)];
    if (terminal) rows.push({ x: 365, y: track.estimate, group: "First-year estimate", terminal: true,
      interval: track.lower != null && track.upper != null ? [track.lower, track.upper] : undefined,
      hint: `Day 365 estimate, ${formatNormalizedPlays(track.estimate)} trackplays`,
      cells: ["365 (estimate)", formatNormalizedPlays(track.estimate)] });
  }
  const maxY = Math.max(1, ...rows.map((row) => Math.max(row.y, row.interval?.[1] ?? 0)));
  return { kind: frequency ? "column" : "line", data: rows, xDomain, yDomain: [0, maxY], xTick,
    xLabel: lifetime ? "Calendar month" : "Days since discovery",
    yLabel: frequency ? "Trackplays per interval" : "Cumulative trackplays",
    note: [terminal ? "The estimate is shown at day 365." : "",
      track.gaps.length ? "Periods affected by gaps in the export are omitted. The totals reflect recorded plays." : ""].filter(Boolean).join(" "),
    forceFallback: terminal || frequency || track.gaps.length > 0 || lifetime,
    headers: [lifetime ? "Calendar month" : "Days since discovery", frequency ? "Trackplays" : "Cumulative trackplays"] };
}

export function createTrackExplorer(loadData) {
  const dialog = document.getElementById("track-explorer");
  const content = document.getElementById("track-explorer-content");
  dialog.querySelector("button").onclick = () => dialog.close();
  let cleanup;
  let version = 0;
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    version++;
    cleanup?.();
    content.replaceChildren();
  });
  return async (id, cutoff = "annual") => {
    if (dialog.open) return;
    const current = ++version;
    const status = node("p", "Reading track history…", "muted");
    status.role = "status";
    content.replaceChildren(status);
    dialog.showModal();
    let track;
    try {
      track = await loadData(id, cutoff);
    } catch (error) {
      if (version === current) status.textContent = error.message;
      return;
    }
    if (current !== version || !dialog.open) return;
    if (!track) {
      status.textContent = "No track history is available for this observation window.";
      return;
    }
    const heading = node("h4");
    heading.append(trackTitle(track.track || "Unknown track", track.spotifyUri));
    const subtitle = node("p", [track.artist, track.album].filter(Boolean).join(", "), "muted");
    const details = node("dl", null, "data-details");
    const estimates = track.complete || track.returning || track.estimate == null ? [] : [
      ["Estimated first-year plays", formatNormalizedPlays(track.estimate)],
      ...(track.lower == null || track.upper == null ? [] : [["Prediction interval", `${formatNormalizedPlays(track.lower)}–${formatNormalizedPlays(track.upper)}`]]),
    ];
    for (const [key, value] of [
      ["First exposure", track.firstExposure], ["Discovery", track.discovery],
      ["Observed first-year plays", formatted(track.plays)], ["First-year listening", `${formatted(track.duration / 3600000)} h`],
      ["First-year active days", track.activeDays], ["Most recent play", track.lastPlay],
      ["Actual rank", track.rawRank], ["Normalized rank", track.normalizedRank], ...estimates,
    ]) {
      const pair = node("div");
      pair.append(node("dt", key), node("dd", value ?? "—"));
      details.append(pair);
    }
    const fields = node("div", null, "analytics-controls");
    const config = [
      ["View", [["cumulative", "First-year cumulative"], ["frequency", "First-year frequency"], ["lifetime", "Lifetime cumulative"]]],
      ["Interval", [["1", "Daily"], ["7", "Weekly"], ["30", "Every 30 days"]]],
    ];
    const selects = config.map(([label, options]) => {
      const field = node("label", label);
      const select = node("select");
      select.append(...options.map(([value, caption]) => new Option(caption, value)));
      field.append(select);
      fields.append(field);
      return select;
    });
    const [mode, unit] = selects;
    const chart = node("div");
    function draw() {
      cleanup?.();
      unit.parentElement.hidden = mode.value !== "frequency";
      cleanup = renderChart(chart, historyChart(track, mode.value, unit.value));
    }
    fields.addEventListener("change", draw);
    content.replaceChildren(heading, subtitle, details, fields, chart);
    draw();
  };
}
