const svgNamespace = "http://www.w3.org/2000/svg";
const angle = 230 * Math.PI / 180;
const dx = Math.sin(angle);
const dy = -Math.cos(angle);
let nextGradient = 0;

export function barGradient(svg) {
  const defs = document.createElementNS(svgNamespace, "defs");
  svg.prepend(defs);
  const gradients = new WeakMap();

  return (bar, color, { x, y, width, height }) => {
    if (!(width > 0 && height > 0)) return;
    let gradient = gradients.get(bar);
    if (!gradient) {
      gradient = document.createElementNS(svgNamespace, "linearGradient");
      gradient.id = `bar-gradient-${++nextGradient}`;
      gradient.setAttribute("gradientUnits", "userSpaceOnUse");
      for (const [offset, className] of [["0", "bar-gradient-base"], ["1", "bar-gradient-accent"]]) {
        const stop = document.createElementNS(svgNamespace, "stop");
        stop.setAttribute("offset", offset);
        stop.setAttribute("class", className);
        gradient.append(stop);
      }
      gradients.set(bar, gradient);
      defs.append(gradient);
      bar.style.setProperty("--bar-paint", `url(#${gradient.id})`);
      bar.setAttribute("data-gradient-bar", "");
    }
    gradient.style.setProperty("--bar-color", color);
    const halfLength = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
    const cx = x + width / 2, cy = y + height / 2;
    gradient.setAttribute("x1", cx - dx * halfLength);
    gradient.setAttribute("y1", cy - dy * halfLength);
    gradient.setAttribute("x2", cx + dx * halfLength);
    gradient.setAttribute("y2", cy + dy * halfLength);
  };
}
