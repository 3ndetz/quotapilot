const round = (value) => Math.round(value * 10) / 10;
export function snapshot(provider, raw, now = Date.now(), reserve = 10) {
  const windows = [];
  if (raw?.status === "ok" && Array.isArray(raw.windows)) {
    for (const row of raw.windows) {
      if (![300, 10080].includes(row.durationMinutes)) continue;
      let scope = "account";
      const key = String(row.id ?? "").toLowerCase();
      if (provider === "claude" && !["five_hour", "seven_day"].includes(key)) {
        scope =
          ["sonnet", "opus", "haiku"].find((name) => key.includes(name)) ??
          "other";
      } else if (provider === "codex" && /spark|review/.test(key)) {
        scope = key.includes("spark") ? "spark" : "review";
      } else if (
        provider === "codex" &&
        !/^(codex|account):(primary|secondary)$/.test(key)
      ) {
        scope = "other";
      }
      const used = row.usedPercent;
      const reset =
        typeof row.resetsAt === "string" ? Date.parse(row.resetsAt) : NaN;
      const valid =
        typeof used === "number" &&
        Number.isFinite(used) &&
        used >= 0 &&
        used <= 100 &&
        Number.isFinite(reset) &&
        reset > now;
      windows.push({
        period: row.durationMinutes === 300 ? "five_hour" : "weekly",
        scope,
        remainingPercent: valid ? round(100 - used) : null,
        resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
        resetInSeconds: Number.isFinite(reset)
          ? Math.max(0, Math.ceil((reset - now) / 1000))
          : null,
        sustainableDailyPercent:
          valid && row.durationMinutes === 10080
            ? round(
                Math.max(0, 100 - used - reserve) /
                  Math.max(1, (reset - now) / 86400000),
              )
            : null,
      });
    }
  }
  const notReported = ["five_hour", "weekly"].filter(
    (period) =>
      !windows.some(
        (row) =>
          row.period === period &&
          row.scope === "account" &&
          row.remainingPercent !== null,
      ),
  );
  return {
    provider,
    status: windows.some((row) => row.remainingPercent !== null)
      ? notReported.length || windows.some((r) => r.remainingPercent === null)
        ? "partial"
        : "ok"
      : "unavailable",
    checkedAt: new Date(now).toISOString(),
    notReported,
    windows,
  };
}
export function budget(
  value,
  scope = "account",
  now = Date.now(),
  { reserve = 10, warn = 20 } = {},
) {
  const rows = value.windows.filter(
    (row) => row.scope === "account" || row.scope === scope,
  );
  if (value.status === "unavailable" || !rows.length) {
    return {
      action: "unavailable",
      reason: "missing_or_stale_limits",
      resumeAt: null,
    };
  }
  const exhausted = rows.filter(
    (row) => row.remainingPercent !== null && row.remainingPercent <= reserve,
  );
  if (exhausted.length) {
    const reset =
      Math.max(...exhausted.map((row) => Date.parse(row.resetsAt))) + 60000;
    return {
      action: "wait",
      reason: exhausted.some((row) => row.period === "weekly")
        ? "weekly_reserve"
        : "five_hour_reserve",
      resumeAt: new Date(reset).toISOString(),
    };
  }
  const pace = rows.some((row) => {
    if (row.remainingPercent === null || row.period !== "weekly") return false;
    const daysLeft = row.resetInSeconds / 86400;
    const elapsed = 7 - daysLeft;
    return (
      elapsed >= 0.25 &&
      ((100 - row.remainingPercent) / elapsed) * 7 > 100 - reserve
    );
  });
  const low = rows.some(
    (row) => row.remainingPercent !== null && row.remainingPercent <= warn,
  );
  const partial = value.status === "partial" || value.notReported?.length;
  return {
    action: low || pace || partial ? "conserve" : "continue",
    reason: low
      ? "low_balance"
      : pace
        ? "weekly_pace"
        : partial
          ? "unreported_window"
          : "within_budget",
    resumeAt: null,
  };
}
