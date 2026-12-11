import { createHoverTooltip } from "./hover-tooltip.js";
import { loadCarbon } from "./report.js";

const namespace = "http://www.w3.org/2000/svg";
const palette = ["#ec407a", "#78a9ff", "#42be65", "#be95ff", "#ff832b", "#a8a8a8"];
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatted = (value) => number.format(value);

export function node(tag, text, css) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (css) element.className = css;
  return element;
}

function svgNode(parent, tag, attrs, text) {
  const element = document.createElementNS(namespace, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

function escapedTooltip(text) {
  return node("div", text, "analytics-carbon-tooltip").outerHTML;
}

function carbonTooltip(items, html, datum) {
  const values = [datum, ...[].concat(items ?? [])];
  const tooltip = values.find((item) => item?.hint)?.hint;
  return tooltip ? escapedTooltip(tooltip) : html;
}

function drawCarbon(host, spec, carbon, colors, openTrack) {
  const Chart = { bubble: carbon.BubbleChart, scatter: carbon.ScatterChart,
    line: carbon.LineChart,
    column: carbon.SimpleBarChart, boxplot: carbon.BoxplotChart, histogram: carbon.HistogramChart }[spec.kind];
  if (!Chart || spec.forceFallback) return null;
  const labels = spec.kind === "boxplot";
  const options = {
    theme: "g100", height: `${parseFloat(getComputedStyle(host.parentElement).minHeight) || 330}px`, animations: false, toolbar: { enabled: false },
    legend: { enabled: false }, color: { scale: colors },
    axes: {
      bottom: { mapsTo: spec.kind === "boxplot" ? "group" : "x", title: spec.xLabel, scaleType: labels ? "labels" : "linear",
        domain: spec.xDomain, ticks: { formatter: spec.xTick ?? (labels ? String : formatted) },
        thresholds: spec.xRef == null ? undefined : [{ value: spec.xRef }] },
      left: { mapsTo: spec.kind === "boxplot" ? "value" : "y", title: spec.yLabel, scaleType: "linear",
        domain: spec.yDomain, ticks: { formatter: spec.yTick ?? formatted },
        thresholds: spec.yRef == null ? undefined : [{ value: spec.yRef }],
        stacked: spec.kind === "area" },
    },
    tooltip: { enabled: spec.kind !== "column", showTotal: false, customHTML: carbonTooltip },
    ...(spec.kind === "bubble" ? { bubble: { radiusMapsTo: "size", radiusLabel: spec.sizeLabel ?? "Trackplays", fillOpacity: .65 } } : {}),
  };
  if (spec.kind === "histogram") {
    options.axes.bottom.bins = spec.edges;
    Object.assign(options.axes.left, { binned: true, stacked: true });
  }
  const chart = new Chart(host, { data: spec.nativeData ?? spec.data, options });
  if (openTrack) chart.services.events.addEventListener("scatter-click", ({ detail }) => {
    const point = detail?.datum ?? detail?.data ?? detail;
    if (point?.id) openTrack(point.id, point.cutoff);
  });
  return chart;
}

function drawHeatmap(host, spec) {
  const table = node("table", null, "data-table analytics-heatmap");
  const label = `${spec.unit} by ${spec.xLabel.toLowerCase()}`;
  table.append(node("caption", label));
  const headers = table.createTHead().insertRow();
  headers.append(node("th", spec.rowHeading ?? "Discovery year"));
  for (const column of spec.columns) headers.append(node("th", column));
  const body = table.createTBody();
  const bind = createHoverTooltip(host);
  const entries = new Map(spec.data.map((row) => [`${row.y}/${row.x}`, row]));
  const max = spec.unit === "Track retention" ? 100 : Math.max(1, ...spec.data.map((row) => row.value));
  for (const cohort of spec.cohorts) {
    const row = body.insertRow();
    const heading = node("th", cohort);
    heading.scope = "row";
    row.append(heading);
    for (const column of spec.columns) {
      const entry = entries.get(`${cohort}/${column}`);
      const cell = row.insertCell();
      if (!entry) {
        cell.textContent = "—";
        cell.setAttribute("aria-label", "Unavailable");
        continue;
      }
      cell.textContent = entry.cells.at(-1);
      cell.style.setProperty("--heat", .18 + .62 * entry.value / max);
      cell.className = "analytics-heat-cell";
      bind(cell, entry.hint);
    }
  }
  const scroll = node("div", null, "analytics-heat-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", label);
  scroll.append(table);
  host.append(scroll);
}

function drawIntervals(host, spec, openTrack) {
  const left = 205, right = 595, width = 620, rowHeight = 24;
  const max = Math.max(1, ...spec.data.map((point) => Math.max(point.high, point.estimate, point.observed)));
  const x = (value) => left + value / max * (right - left);
  const axis = svgNode(host, "svg", { viewBox: `0 0 ${width} 34`, class: "analytics-svg analytics-interval-axis", "aria-hidden": "true" });
  svgNode(axis, "text", { x: left, y: 12 }, "First-year trackplays");
  for (let i = 0; i <= 4; i++) {
    const value = max * i / 4;
    svgNode(axis, "text", { x: x(value), y: 29, "text-anchor": "middle" }, formatted(value));
  }
  const scroll = node("div", null, "analytics-interval-scroll");
  host.append(scroll);
  const svg = svgNode(scroll, "svg", { viewBox: `0 0 ${width} ${rowHeight * spec.data.length}`, class: "analytics-svg",
    role: "group", "aria-label": "Calibrated first-year prediction intervals by track" });
  const bind = createHoverTooltip(host);
  spec.data.forEach((point, index) => {
    const y = (index + .5) * rowHeight;
    const row = svgNode(svg, "g", { class: "analytics-selectable analytics-interval-row" });
    svgNode(row, "rect", { x: 0, y: y - rowHeight / 2, width, height: rowHeight, fill: "transparent" });
    const name = `#${point.rank} ${point.label}`;
    svgNode(row, "text", { x: 6, y: y + 4 }, name.length > 28 ? name.slice(0, 27) + "…" : name);
    svgNode(row, "line", { x1: x(point.low), x2: x(point.high), y1: y, y2: y, class: "analytics-interval-range" });
    svgNode(row, "line", { x1: x(point.observed), x2: x(point.observed), y1: y - 7, y2: y + 7, class: "analytics-interval-observed" });
    svgNode(row, "circle", { cx: x(point.estimate), cy: y, r: 4, class: "analytics-interval-estimate" });
    bind(row, point.hint);
    row.addEventListener("click", () => openTrack?.(point.id));
  });
}

function drawFallback(host, spec, colors, openTrack) {
  if (spec.kind === "heatmap") return drawHeatmap(host, spec);
  if (spec.kind === "interval") return drawIntervals(host, spec, openTrack);
  const { data, kind } = spec;
  const width = 600, height = 330;
  const fullWidth = kind === "area" && spec.edgeToEdge;
  const left = fullWidth ? 0 : 70, right = fullWidth ? width : 580, top = fullWidth ? 0 : 16;
  const bottom = 270;
  const positions = spec.positions ?? [...new Set(data.map((point) => point.x))];
  const positionIndex = new Map(positions.map((position, i) => [position, i]));
  const [xmin, xmax] = spec.xDomain ?? [0, Math.max(1, ...data.map((p) => p.x))];
  const [ymin, ymax] = spec.yDomain ?? [0, Math.max(1, ...data.map((p) => p.y))];
  const x = (value) => left + (kind === "boxplot" ? (positionIndex.get(value) + .5) / positions.length
    : kind === "area" ? positionIndex.get(value) / Math.max(1, positions.length - 1) :
    (value - xmin) / (xmax - xmin || 1)) * (right - left);
  const y = (value) => bottom - (value - ymin) / (ymax - ymin || 1) * (bottom - top);
  const bind = createHoverTooltip(host);
  const svg = svgNode(host, "svg", { viewBox: `0 0 ${width} ${height}`, class: fullWidth ? "analytics-svg analytics-svg--full" : "analytics-svg", preserveAspectRatio: fullWidth ? "none" : "xMidYMid meet", role: "group",
    "aria-label": `${spec.xLabel} by ${spec.yLabel}` });
  const ticks = svgNode(svg, "g", { class: fullWidth ? "area-ticks" : "" });
  for (let i = 0; i <= 4; i++) {
    const value = ymin + (ymax - ymin) * i / 4;
    const line = y(value);
    svgNode(svg, "line", { x1: left, y1: line, x2: right, y2: line, class: "analytics-gridline" });
    svgNode(ticks, "text", { x: fullWidth ? 5 : left - 7, y: fullWidth ? Math.max(13, line - 3) : line + 4, "text-anchor": fullWidth ? "start" : "end" }, (spec.yTick ?? formatted)(value));
    if (kind === "boxplot") continue;
    const key = kind === "area" ? positions[Math.round((positions.length - 1) * i / 4)] : xmin + (xmax - xmin) * i / 4;
    if (i && kind === "area" && key === positions[Math.round((positions.length - 1) * (i - 1) / 4)]) continue;
    const anchor = fullWidth && x(key) === left ? "start" : fullWidth && x(key) === right ? "end" : "middle";
    svgNode(svg, "text", { x: x(key), y: bottom + 18, "text-anchor": anchor }, (spec.xTick ?? formatted)(key));
  }
  svgNode(svg, "text", { x: (left + right) / 2, y: bottom + 40, "text-anchor": "middle" }, spec.xLabel);
  if (!fullWidth) svgNode(svg, "text", { x: 15, y: (top + bottom) / 2, transform: `rotate(-90 15 ${(top + bottom) / 2})`,
    "text-anchor": "middle" }, spec.yLabel);
  if (spec.xRef != null) svgNode(svg, "line", { x1: x(spec.xRef), y1: top, x2: x(spec.xRef), y2: bottom, class: "analytics-reference" });
  if (spec.yRef != null) svgNode(svg, "line", { x1: left, y1: y(spec.yRef), x2: right, y2: y(spec.yRef), class: "analytics-reference" });
  if (spec.diagonal) {
    const [from, to] = spec.diagonal;
    svgNode(svg, "line", { x1: x(from), y1: y(from), x2: x(to), y2: y(to), class: "analytics-reference" });
  }
  if (kind === "boxplot") {
    const half = Math.min(19, (right - left) / (positions.length * 3));
    for (const box of data) {
      const center = x(box.x);
      const group = svgNode(svg, "g", { class: "analytics-box" });
      svgNode(group, "line", { x1: center, x2: center, y1: y(box.low), y2: y(box.high) });
      for (const value of [box.low, box.high]) {
        svgNode(group, "line", { x1: center - half / 2, x2: center + half / 2, y1: y(value), y2: y(value) });
      }
      svgNode(group, "rect", { x: center - half, y: y(box.q3), width: 2 * half, height: Math.max(2, y(box.q1) - y(box.q3)) });
      svgNode(group, "line", { x1: center - half, x2: center + half, y1: y(box.median), y2: y(box.median) });
      for (const value of new Set(box.outliers)) svgNode(group, "circle", { cx: center, cy: y(value), r: 2 });
      bind(group, box.hint);
      svgNode(svg, "text", { x: center, y: bottom + 18, "text-anchor": "middle" }, box.x);
    }
    return;
  }
  if (kind === "area") {
    const stacks = new Map(positions.map((period) => [period, 0]));
    for (const group of Object.keys(colors)) {
      const values = data.filter((point) => point.group === group);
      let segment = [];
      function paint() {
        if (!segment.length) return;
        if (segment.length === 1) {
          const [point] = segment;
          svgNode(svg, "rect", { x: positions.length === 1 && fullWidth ? left : point.x - 4, y: point.high, width: positions.length === 1 && fullWidth ? right - left : 8, height: point.low - point.high,
            fill: colors[group], opacity: .7 });
          segment = [];
          return;
        }
        const edge = segment.map((p) => `${p.x},${p.high}`).concat(segment.toReversed().map((p) => `${p.x},${p.low}`));
        svgNode(svg, "polygon", { points: edge.join(" "), fill: colors[group], opacity: .7 });
        segment = [];
      }
      for (const point of values) {
        if (segment.length && positionIndex.get(point.x) !== segment.at(-1).index + 1) paint();
        const base = stacks.get(point.x);
        stacks.set(point.x, base + point.y);
        segment.push({ x: x(point.x), high: y(base + point.y), low: y(base), index: positionIndex.get(point.x) });
      }
      paint();
    }
    const hits = new Map();
    for (const point of data) {
      if (!hits.has(point.x)) hits.set(point.x, []);
      hits.get(point.x).push(point.hint);
    }
    const hitWidth = (right - left) / Math.max(1, positions.length - 1);
    for (const [period, tips] of hits) {
      const hit = svgNode(svg, "rect", { x: x(period) - hitWidth / 2, y: top, width: hitWidth, height: bottom - top, fill: "transparent" });
      bind(hit, tips.join("\n"));
    }
    svg.append(ticks);
    return;
  }
  if (kind === "line") {
    for (const group of Object.keys(colors)) {
      const values = data.filter((point) => point.group === group && !point.terminal);
      const path = values.map((p, i) => `${!i || p.breakBefore ? "M" : "L"}${x(p.x)},${y(p.y)}`).join(" ");
      if (path) svgNode(svg, "path", { d: path, fill: "none", stroke: colors[group], "stroke-width": 1.5, "stroke-opacity": .85 });
    }
  }
  const largest = Math.max(1, ...data.map(({ size }) => size ?? 0));
  for (const point of data) {
    const cx = x(point.x), cy = y(point.y);
    const circle = kind === "histogram"
      ? svgNode(svg, "rect", { x: x(point.binStart), y: cy, width: Math.max(.5, x(point.binEnd) - x(point.binStart) - .5),
          height: bottom - cy, fill: colors[point.group] })
      : kind === "column"
      ? svgNode(svg, "rect", { x: cx - 2, y: cy, width: 4, height: bottom - cy, fill: colors[point.group] })
      : svgNode(svg, "circle", { cx, cy, r: kind === "bubble" ? Math.sqrt(point.size / largest) * 13 : 4,
          fill: colors[point.group], opacity: .75 });
    if (point.interval) svgNode(svg, "line", { x1: cx, x2: cx, y1: y(point.interval[0]), y2: y(point.interval[1]),
      stroke: colors[point.group], "stroke-width": 2, "pointer-events": "none" });
    bind(circle, point.hint);
    if (point.id && openTrack) {
      circle.classList.add("analytics-selectable");
      circle.addEventListener("click", () => openTrack(point.id, point.cutoff));
    }
  }
}

function dataTable(spec, openTrack) {
  const details = node("details", null, "chart-data disclosure");
  details.append(node("summary", "View chart data"));
  const wrap = node("div", null, "table-scroll");
  if (spec.kind === "heatmap") wrap.classList.add("analytics-cell-data");
  const table = node("table", null, "data-table");
  const header = table.createTHead().insertRow();
  for (const label of spec.headers) {
    const cell = node("th", label);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  let offset = 0;
  const more = node("button", "Show more rows", "button button--ghost");
  more.type = "button";
  function appendRows() {
    for (const point of spec.data.slice(offset, offset + 50)) {
      const row = body.insertRow();
      for (const [index, value] of point.cells.entries()) {
        const cell = row.insertCell();
        if (index === 0 && point.id && openTrack) {
          const button = node("button", value, "button button--ghost analytics-track-button");
          button.type = "button";
          button.onclick = () => openTrack(point.id, point.cutoff);
          cell.append(button);
        } else cell.textContent = value;
      }
    }
    offset += 50;
    more.hidden = offset >= spec.data.length;
  }
  more.onclick = appendRows;
  details.addEventListener("toggle", () => { if (details.open && offset === 0) appendRows(); });
  wrap.append(table, more);
  details.append(wrap);
  return details;
}

export function renderChart(container, spec, openTrack) {
  let active = true;
  let chart;
  container.replaceChildren();
  if (!spec.data.length) {
    container.append(node("p", spec.empty ?? "There is no data for this selection.", "muted chart-empty"));
    return () => {};
  }
  const groups = [...new Set(spec.data.map((point) => point.group).filter(Boolean))];
  const colors = Object.fromEntries(groups.map((group, i) => [group, palette[i % palette.length]]));
  const footer = node("div", null, "chart-footer");
  if (groups.length > 1 && !["heatmap", "boxplot"].includes(spec.kind)) {
    const legend = node("ul", null, "chart-legend");
    legend.setAttribute("aria-label", "Chart series");
    for (const group of groups) {
      const item = node("li", group);
      item.style.setProperty("--series-color", colors[group]);
      legend.append(item);
    }
    footer.append(legend);
  }
  const host = node("div", null, "analytics-chart");
  footer.prepend(dataTable(spec, openTrack));
  if (spec.note) footer.append(node("p", spec.note, "muted analytics-note"));
  container.append(host, footer);
  drawFallback(host, spec, colors, openTrack);
  if (!spec.forceFallback && spec.kind !== "heatmap") loadCarbon().then((carbon) => {
    if (!active || !host.isConnected || !carbon) return;
    const nativeHost = node("div", null, "chart-host");
    host.append(nativeHost);
    try {
      chart = drawCarbon(nativeHost, spec, carbon, colors, openTrack);
      if (chart) host.replaceChildren(nativeHost);
      else nativeHost.remove();
    } catch {
      nativeHost.remove();
    }
  });
  return () => { active = false; chart?.destroy(); };
}
