import { trackTitle } from "./spotify.js";
import { renderChart } from "./analytics-charts.js";
import { rankMovement, rankScatter } from "./analytics-priority-two.js";
import { formatNormalizedPlays } from "./format-plays.js";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const svgNS = "http://www.w3.org/2000/svg";
const categories = { gain: "Gained rank", loss: "Lost rank", same: "Same rank", entered: "Entered", exited: "Exited" };
const fmt = (value) => value == null ? "—" : number.format(value);
let disposeScatter;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function compareFlow(actual, normalized) {
  const left = new Map(actual.tracks.map((row) => [row.id, row]));
  const right = new Map(normalized.tracks.map((row) => [row.id, row]));
  const totals = { shared: 0, gain: 0, loss: 0, same: 0, entered: 0, exited: 0, displacement: 0 };
  const links = [];
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(id);
    const b = right.get(id);
    const delta = a && b ? a.rank - b.rank : null;
    const category = !a ? "entered" : !b ? "exited" : delta > 0 ? "gain" : delta < 0 ? "loss" : "same";
    totals[category]++;
    if (delta !== null) {
      totals.shared++;
      totals.displacement += Math.abs(delta);
    }
    links.push({ id, a, b, delta, category,
      leftState: a ? a.eligibility : actual.states[id],
      rightState: b ? b.eligibility : normalized.states[id] });
  }
  return { links, totals, overlap: links.length ? totals.shared / links.length : null,
    meanDisplacement: totals.shared ? totals.displacement / totals.shared : null };
}

function appendDetail(list, label, value) {
  const pair = element("div");
  pair.append(element("dt", "", label), element("dd", "", value));
  list.append(pair);
}

function renderDetails(node, link) {
  if (!link) {
    node.replaceChildren(element("p", "muted", "Focus or select a track to see its rank, plays, and eligibility."));
    return;
  }
  const track = link.b ?? link.a;
  const title = element("h5");
  title.append(trackTitle(track.track || "Unknown track", track.spotifyUri));
  if (track.artist) title.append(`, ${track.artist}`);
  const details = element("dl", "data-details");
  appendDetail(details, "Discovery date", track.discovery?.slice(0, 10) ?? "—");
  appendDetail(details, "Actual rank", link.a ? `#${link.a.rank}` : link.leftState ?? "Unranked");
  appendDetail(details, "Normalized rank", link.b ? `#${link.b.rank}` : link.rightState ?? "Unranked");
  appendDetail(details, "Rank change", link.delta == null ? categories[link.category]
    : link.delta === 0 ? "Unchanged" : `${link.delta > 0 ? "+" : "−"}${fmt(Math.abs(link.delta))} places`);
  appendDetail(details, "Actual trackplays", fmt(link.a?.score));
  appendDetail(details, "Normalized plays", formatNormalizedPlays(link.b?.score));
  appendDetail(details, "Normalization multiplier", link.b?.multiplier == null ? "—" : `${fmt(link.b.multiplier)}×`);
  appendDetail(details, "Normalized eligibility", link.rightState ?? "—");
  node.replaceChildren(title, details);
}

function cutoffLabel(dataset, early) {
  const day = dataset.target.slice(8, 10).replace(/^0/, "");
  const date = new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" })
    .format(new Date(dataset.target + "T12:00:00Z")) + " " + day;
  return (early ? `Through ${date}` : `Full year through ${date}`) + (dataset.incomplete ? " (partial export)" : "");
}

function flowDescription(dataset) {
  if (dataset.unavailable) return "Personalized normalization is unavailable for this export.";
  return dataset.provisional ? `Provisional through ${dataset.observedThrough}.` : `Observed through ${dataset.observedThrough}.`;
}

export function renderRankFlow(result, openTrack) {
  const section = document.getElementById("rank-comparison");
  disposeScatter?.();
  const datasets = result.rankingComparison;
  section.hidden = !datasets;
  if (!datasets) return;
  const linear = result.validationStatus === "linear";
  section.querySelector('label[for="flow-normalized"]').textContent = linear ? "Linear estimates" : "Normalized trackplays";
  section.querySelector(".flow-note").textContent = linear
    ? "Overlap is shared tracks divided by all distinct tracks in the selected lists. Estimates use the observed daily play rate."
    : "Overlap is shared tracks divided by all distinct tracks in the selected lists. Playlist creation uses the annual normalized ranking.";
  const actualSelect = document.getElementById("flow-actual");
  const normSelect = document.getElementById("flow-normalized");
  for (const [select, keys] of [[actualSelect, ["RAW_NOV", "RAW_DEC"]], [normSelect, ["NORM_NOV", "NORM_DEC"]]]) {
    select.replaceChildren(...keys.map((key, index) => new Option(cutoffLabel(datasets[key], index === 0), key)));
  }
  actualSelect.value = "RAW_NOV";
  normSelect.value = "NORM_DEC";
  const actualOutside = document.getElementById("flow-actual-outside");
  const normOutside = document.getElementById("flow-normalized-outside");
  actualOutside.checked = normOutside.checked = true;
  const panel = document.getElementById("flow-panel");
  const content = document.getElementById("flow-content");
  const dialog = document.getElementById("flow-dialog");
  const expand = document.getElementById("flow-expand");
  const legend = document.getElementById("flow-legend");
  const details = document.getElementById("flow-track");
  const chart = document.getElementById("flow-chart");
  const scatterPanel = document.getElementById("rank-scatter-panel");
  const scatterHost = document.getElementById("rank-scatter");
  const movementHost = document.getElementById("rank-movement");
  scatterPanel.hidden = true;
  scatterPanel.querySelector("h4").textContent = linear ? "Actual vs. linear estimate rank" : "Actual vs. normalized rank";
  let scatterKey;
  let scatterInput;
  let scatterReady = false;
  let clearScatter;
  function drawScatter() {
    if (!scatterInput || !scatterReady) return;
    clearScatter?.();
    const [links, totals, actualKey, normalizedKey] = scatterInput;
    const disposeRanks = renderChart(scatterHost, rankScatter(links, totals, actualKey, normalizedKey, linear), openTrack);
    const disposeMovement = renderChart(movementHost, rankMovement(links));
    clearScatter = () => { disposeRanks(); disposeMovement(); };
  }
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      scatterReady = true;
      drawScatter();
    }
  }, { rootMargin: "200px" });
  observer.observe(scatterPanel);
  window.addEventListener("beforeprint", preparePrint);
  let laneObserver;
  function preparePrint() {
    if (scatterReady) return;
    scatterReady = true;
    drawScatter();
  }
  disposeScatter = () => {
    observer.disconnect();
    laneObserver?.disconnect();
    window.removeEventListener("beforeprint", preparePrint);
    clearScatter?.();
    scatterHost.replaceChildren();
    movementHost.replaceChildren();
  };
  const explore = document.getElementById("flow-explore");
  let selected;
  let focused;
  let inlineScroll = 0;
  let clearSelection = () => {};

  expand.onclick = () => {
    inlineScroll = chart.scrollTop;
    dialog.append(content);
    chart.removeAttribute("tabindex");
    dialog.querySelector("header").insertBefore(legend, explore.parentElement);
    dialog.showModal();
  };
  document.getElementById("flow-close").onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (!selected) return;
    event.preventDefault();
    selected = focused = null;
    clearSelection();
  };
  dialog.onclose = () => {
    content.insertBefore(legend, chart);
    panel.append(content);
    chart.tabIndex = 0;
    chart.scrollTop = inlineScroll;
  };

  for (const [side, checkbox] of [["actual", actualOutside], ["normalized", normOutside]]) {
    const select = document.getElementById(`flow-${side}-filter`);
    select.onchange = () => {
      checkbox.checked = select.value === "show";
      draw();
    };
  }

  function draw() {
    laneObserver?.disconnect();
    document.getElementById("flow-actual-filter").value = actualOutside.checked ? "show" : "hide";
    document.getElementById("flow-normalized-filter").value = normOutside.checked ? "show" : "hide";
    const actual = datasets[actualSelect.value];
    const normalized = datasets[normSelect.value];
    document.getElementById("flow-actual-status").textContent = flowDescription(actual);
    document.getElementById("flow-normalized-status").textContent = flowDescription(normalized);
    const metrics = document.getElementById("flow-metrics");
    metrics.replaceChildren();
    chart.replaceChildren();
    clearSelection = () => {};
    explore.hidden = true;
    expand.hidden = true;
    if (normalized.unavailable) {
      scatterPanel.hidden = true;
      chart.append(element("p", "muted", "The actual rankings are available in the track list. Rank flow needs a fitted model."));
      renderDetails(details);
      return;
    }
    const { links, totals, overlap, meanDisplacement } = compareFlow(actual, normalized);
    scatterPanel.hidden = false;
    const key = `${actualSelect.value}/${normSelect.value}`;
    if (key !== scatterKey) {
      scatterKey = key;
      scatterInput = [links, totals, actualSelect.value, normSelect.value];
      drawScatter();
    }
    for (const [label, value] of [
      ["Shared", totals.shared], ["Entered", totals.entered], ["Exited", totals.exited],
      ["Gained", totals.gain], ["Lost", totals.loss], ["Unchanged", totals.same],
      ["Mean absolute rank change", meanDisplacement === null ? "—" : fmt(meanDisplacement)],
      ["Top-list overlap", overlap === null ? "—" : percent.format(overlap)],
    ]) appendDetail(metrics, label, value);
    if (!links.length) {
      chart.append(element("p", "muted", "No tracks qualified for either selected ranking."));
      renderDetails(details);
      return;
    }

    expand.hidden = false;
    const visibleLinks = links.filter((link) => (link.a || actualOutside.checked) && (link.b || normOutside.checked));
    const left = element("div", "flow-list");
    const right = element("div", "flow-list");
    const lanes = document.createElementNS(svgNS, "svg");
    lanes.setAttribute("class", "flow-lanes");
    lanes.setAttribute("aria-hidden", "true");
    lanes.setAttribute("preserveAspectRatio", "none");
    const middle = element("div", "flow-middle");
    middle.append(lanes);
    chart.append(left, middle, right);
    const graphHeight = Math.max(actual.tracks.length, normalized.tracks.length);
    const leftMissing = visibleLinks.some((link) => !link.a);
    const rightMissing = visibleLinks.some((link) => !link.b);
    function addUnranked(list, hasMissing, rankedLength) {
      if (!hasMissing) return;
      for (let i = rankedLength; i < graphHeight; i++) list.append(element("div", "flow-blank"));
      list.append(element("div", "flow-unranked", "Unranked"));
    }
    const byId = new Map(links.map((link) => [link.id, link]));
    if (!byId.has(selected)) selected = null;
    const marks = new Map();
    const paths = new Map();
    const selection = document.createElementNS(svgNS, "g");
    selection.setAttribute("class", "flow-selection");
    const casing = document.createElementNS(svgNS, "path");
    casing.setAttribute("class", "flow-link flow-selection-casing");
    const selectedLine = document.createElementNS(svgNS, "path");
    selection.append(casing, selectedLine);
    let outlinedPath;
    function positionOutline() {
      const curve = outlinedPath.getAttribute("d");
      if (!curve) return;
      casing.setAttribute("d", curve);
      selectedLine.setAttribute("d", curve);
      selectedLine.setAttribute("class", outlinedPath.getAttribute("class"));
      lanes.append(selection);
    }
    const addMark = (id, node) => {
      if (!marks.has(id)) marks.set(id, []);
      marks.get(id).push(node);
    };
    function highlight(id) {
      explore.hidden = !selected || !openTrack;
      chart.classList.toggle("flow-has-selection", Boolean(id));
      for (const [key, nodes] of marks) {
        for (const node of nodes) {
          node.classList.toggle("flow-active", key === id);
          if (node.tagName === "BUTTON") node.setAttribute("aria-pressed", String(key === selected));
        }
      }
      outlinedPath = (id === selected || id === focused) && paths.get(id);
      if (outlinedPath) {
        positionOutline();
      } else {
        selection.remove();
      }
      renderDetails(details, byId.get(id));
    }
    clearSelection = () => highlight(null);
    function exploreTrack(id) {
      const link = byId.get(id);
      if (!link) return;
      const key = link.b ? normSelect.value : actualSelect.value;
      openTrack?.(id, key.endsWith("NOV") ? "nov" : "annual");
    }
    explore.onclick = () => exploreTrack(selected);
    function bind(node, id, control = node) {
      addMark(id, node);
      if (control !== node) addMark(id, control);
      node.addEventListener("pointerenter", () => highlight(id));
      node.addEventListener("pointerleave", () => highlight(focused ?? selected));
      node.addEventListener("focusin", () => { focused = id; highlight(id); });
      node.addEventListener("focusout", (event) => {
        if (node.contains(event.relatedTarget) || details.contains(event.relatedTarget)) return;
        focused = null;
        highlight(selected);
      });
      control.addEventListener("click", () => {
        selected = selected === id ? null : id;
        highlight(selected ?? focused);
        if (!dialog.open) exploreTrack(id);
      });
    }
    function addTracks(list, set) {
      for (const item of set.tracks) {
        const name = [item.track || "Unknown track", item.artist].filter(Boolean).join(", ");
        const track = element("div", "flow-track");
        const button = element("button", "flow-select");
        const label = element("span", "flow-name");
        button.type = "button";
        button.title = name;
        button.setAttribute("aria-label", `Rank ${item.rank}, ${name}. ${categories[byId.get(item.id).category]}`);
        track.classList.toggle("flow-tick", item.rank === 1 || item.rank % 10 === 0);
        button.append(element("span", "flow-rank", item.rank));
        label.append(trackTitle(item.track || "Unknown track", item.spotifyUri));
        if (item.artist) label.append(`, ${item.artist}`);
        track.append(button, label);
        bind(track, item.id, button);
        list.append(track);
      }
    }
    addTracks(left, actual);
    addTracks(right, normalized);
    addUnranked(left, leftMissing, actual.tracks.length);
    addUnranked(right, rightMissing, normalized.tracks.length);
    const rowCount = graphHeight + Number(leftMissing || rightMissing);
    chart.style.setProperty("--flow-rows", rowCount);
    const curves = [];
    for (const link of visibleLinks) {
      const y1 = (link.a ? link.a.rank - 1 : graphHeight) + .5;
      const y2 = (link.b ? link.b.rank - 1 : graphHeight) + .5;
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("class", `flow-link flow-${link.category}`);
      paths.set(link.id, path);
      curves.push({ path, y1, y2 });
      bind(path, link.id);
      lanes.append(path);
    }
    function sizeLanes() {
      const { width, height } = middle.getBoundingClientRect();
      if (!width || !height) return;
      const rowHeight = height / rowCount;
      lanes.setAttribute("viewBox", `0 0 ${width} ${height}`);
      for (const { path, y1, y2 } of curves) {
        const from = y1 * rowHeight;
        const to = y2 * rowHeight;
        path.setAttribute("d", `M 0 ${from} C ${width * .45} ${from}, ${width * .55} ${to}, ${width} ${to}`);
      }
      if (outlinedPath) positionOutline();
    }
    laneObserver = new ResizeObserver(sizeLanes);
    laneObserver.observe(middle);
    sizeLanes();
    highlight(selected);
  }
  const redraw = () => { focused = null; chart.scrollTop = 0; draw(); };
  actualSelect.onchange = redraw;
  normSelect.onchange = redraw;
  actualOutside.onchange = draw;
  normOutside.onchange = draw;
  redraw();
}
