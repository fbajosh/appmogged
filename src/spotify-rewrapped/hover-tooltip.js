export function createHoverTooltip(container) {
  const tooltip = document.createElement("div");
  tooltip.className = "hover-tooltip";
  tooltip.role = "tooltip";
  tooltip.hidden = true;
  container.append(tooltip);

  return (target, label, enabled = () => true) => {
    function show() {
      if (!enabled()) return;
      const bounds = target.getBoundingClientRect();
      tooltip.textContent = label;
      tooltip.hidden = false;
      const { width, height } = tooltip.getBoundingClientRect();
      const left = Math.min(window.innerWidth - width - 8, bounds.left + (bounds.width - width) / 2);
      const top = bounds.top >= height + 16 ? bounds.top - height - 8 : bounds.bottom + 8;
      tooltip.style.left = `${Math.max(8, left)}px`;
      tooltip.style.top = `${top}px`;
    }
    const hide = () => { tooltip.hidden = true; };
    target.addEventListener("pointerenter", show);
    target.addEventListener("pointerleave", hide);
    target.addEventListener("focus", show);
    target.addEventListener("blur", hide);
    target.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
    });
  };
}
