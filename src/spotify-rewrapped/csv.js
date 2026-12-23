function csvValue(value) {
  const text = value == null ? "" : String(value);
  // Spreadsheet apps may interpret user-supplied text as formulas.
  const safe = typeof value === "string" && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((row) => row.map(csvValue).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function chartExportButton(title, headers, getRows) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button button--ghost";
  button.textContent = "Export";
  button.setAttribute("aria-label", `Export ${title} as CSV`);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  button.addEventListener("click", () => downloadCsv(`${slug || "chart-data"}.csv`, [headers, ...getRows()]));
  return button;
}
