// Call from an authenticated HAPI view with the application's fetch wrapper.
export async function renderLimits(target, authorizedFetch) {
  const response = await authorizedFetch("/api/extensions/usage", {
    cache: "no-store",
  });
  if (!response.ok) throw Error("Usage access denied");
  const { providers } = await response.json();
  const list = document.createElement("ul");
  for (const p of providers) {
    const item = document.createElement("li");
    item.textContent =
      p.label +
      " · " +
      (p.windows
        .map(
          (w) =>
            w.label +
            " " +
            (w.usedPercent == null
              ? "unknown"
              : (100 - w.usedPercent).toFixed(1) + "% left") +
            (w.resetsAt ? " · " + new Date(w.resetsAt).toLocaleString() : ""),
        )
        .join(" / ") || "unavailable");
    list.append(item);
  }
  target.replaceChildren(list);
}
