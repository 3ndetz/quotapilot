const day = 86400000;
const round = (n) => Math.round(n * 10) / 10;
export function daily(v, history, policy) {
  const w = v.windows.find(
    (r) =>
      r.scope === "account" &&
      r.period === "weekly" &&
      r.remainingPercent !== null,
  );
  if (!w) return null;
  const now = Date.parse(v.checkedAt),
    reset = Date.parse(w.resetsAt),
    start = reset - 7 * day;
  if (now < start || now >= reset) return null;
  const index = Math.floor((now - start) / day),
    boundary = start + index * day;
  const samples = history
    .filter(
      (h) =>
        h.period === "weekly" &&
        Math.abs(Date.parse(h.reset) - reset) < 60000 &&
        h.time >= boundary &&
        h.time <= now &&
        Number.isFinite(h.left),
    )
    .sort((a, b) => a.time - b.time);
  const base =
    index === 0
      ? { time: start, left: 100 }
      : samples[0] || { time: now, left: w.remainingPercent };
  const available = Math.max(0, base.left - policy.reserve);
  const plan = Math.min(
    policy.dailyCap ?? 100,
    available / Math.max(1, (reset - base.time) / day),
  );
  const spent = Math.max(0, base.left - w.remainingPercent);
  const ratio = plan ? (100 * spent) / plan : 0;
  const [agent, user, save, critical] = policy.dailyAlerts ?? [
    70, 90, 100, 150,
  ];
  const level =
    ratio >= critical
      ? "critical"
      : ratio >= save
        ? "save"
        : ratio >= user
          ? "warn"
          : ratio >= agent
            ? "agent"
            : "normal";
  const elapsed = now - start;
  const rate =
    elapsed >= day / 4 ? ((100 - w.remainingPercent) * day) / elapsed : null;
  const eta = (balance) =>
    rate > 0 && balance > 0 && now + (balance * day) / rate < reset
      ? new Date(now + (balance * day) / rate).toISOString()
      : null;
  return {
    day: index + 1,
    level,
    from: new Date(base.time).toISOString(),
    partial: base.time - boundary > 60000,
    spent: round(spent),
    target: round(plan),
    remaining: round(Math.max(0, plan - spent)),
    percent: plan ? round(ratio) : null,
    next24h: Math.min(policy.dailyCap ?? 100, w.sustainableDailyPercent),
    reserveAt: eta(w.remainingPercent - policy.reserve),
    emptyAt: eta(w.remainingPercent),
  };
}
export function assess(v, history, policy) {
  const d = daily(v, history, policy);
  if (!d) return v;
  v.daily = d;
  if (["save", "critical"].includes(d.level) && v.budget.action !== "wait")
    v.budget = {
      action: "conserve",
      reason: "daily_" + d.level,
      resumeAt: null,
    };
  return v;
}
export function alert(v, scope) {
  const d = v.daily,
    b = v.budget;
  const low = [
    "weekly_pace",
    "low_balance",
    "daily_save",
    "daily_critical",
  ].includes(b.reason);
  const notify =
    low ||
    ["wait", "unavailable"].includes(b.action) ||
    ["warn", "save", "critical"].includes(d?.level);
  const state = [
    scope,
    b.action,
    b.reason,
    d?.day,
    d?.level,
    ...v.windows.map((w) => Math.round(Date.parse(w.resetsAt) / 3600000)),
  ].join(":");
  const message = [
    "QuotaPilot · " + v.provider,
    ...v.windows.map(
      (w) =>
        w.scope +
        " " +
        w.period +
        " · " +
        (w.remainingPercent === null
          ? "unknown"
          : w.remainingPercent + " % left · reset " + w.resetsAt),
    ),
    ...(d
      ? [
          "Day " +
            d.day +
            " · " +
            d.level +
            " · " +
            (d.partial ? "since " + d.from : "full tracking") +
            " · " +
            d.spent +
            " / " +
            d.target +
            " pp (" +
            (d.percent ?? "—") +
            " %)",
          "Remaining today " +
            d.remaining +
            " pp · sustainable pace " +
            d.next24h +
            " pp/day",
          ...(d.reserveAt ? ["Reserve forecast " + d.reserveAt] : []),
          ...(d.emptyAt ? ["Exhaustion forecast " + d.emptyAt] : []),
        ]
      : []),
    ...(v.topSessions || [])
      .slice(0, 5)
      .map(
        (r) =>
          r.session.slice(0, 8) +
          " · " +
          r.model +
          " · " +
          r.calls +
          " calls · $" +
          r.pricedUSD.toFixed(2) +
          " API estimate" +
          (r.unpriced ? " (partial)" : ""),
      ),
    b.action + " · " + b.reason,
    b.action === "wait"
      ? "Checkpoint work and run check " +
        v.provider +
        " --scope " +
        scope +
        " --wait."
      : b.action === "unavailable"
        ? "Verify the provider login before expensive work."
        : b.action === "conserve"
          ? "Reduce context and avoid redundant model calls."
          : "Proceed within budget.",
  ].join("\n");
  return { state, notify, message };
}
