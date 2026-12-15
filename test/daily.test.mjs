import test from "node:test";
import assert from "node:assert/strict";
import { assess, alert } from "../lib/daily.mjs";
import { snapshot, budget } from "../lib/policy.mjs";
const day = 86400000,
  reset = new Date(7 * day).toISOString();
function sample(
  used,
  t = day / 8,
  history = [],
  policy = { reserve: 10, dailyCap: 10 },
) {
  const v = snapshot(
    "codex",
    {
      status: "ok",
      windows: [
        {
          id: "codex:primary",
          durationMinutes: 10080,
          usedPercent: used,
          resetsAt: reset,
        },
      ],
    },
    t,
  );
  v.budget = budget(v, "account", t, policy);
  return assess(v, history, policy);
}
test("daily transitions are independent of missing five-hour data", () => {
  for (const [spent, level, notify] of [
    [6, "normal", false],
    [7, "agent", false],
    [9, "warn", true],
    [10, "save", true],
    [15, "critical", true],
  ]) {
    const v = sample(spent);
    assert.equal(v.daily.level, level);
    assert.equal(alert(v, "account").notify, notify);
  }
  assert.equal(sample(90).budget.action, "wait");
});
test("unreported window does not suppress a weekly forecast", () => {
  const v = sample(27, 0.4 * day, [], { reserve: 10 });
  assert.equal(v.daily.percent, 210);
  assert.equal(v.daily.next24h, 9.5);
  assert.ok(v.daily.emptyAt);
  assert.equal(v.budget.reason, "daily_critical");
});
test("later days have an observed baseline and do not count a previous week", () => {
  const h = [
    { time: day + 100, period: "weekly", left: 87, reset },
    {
      time: day,
      period: "weekly",
      left: 100,
      reset: new Date(14 * day).toISOString(),
    },
  ];
  assert.equal(sample(22, 1.5 * day, h).daily.spent, 9);
  assert.equal(sample(22, 1.5 * day).daily.partial, true);
  assert.equal(sample(22, 1.5 * day).daily.spent, 0);
});
test("adjustable thresholds and stable notification identity", () => {
  const v = sample(6, day / 8, [], {
    reserve: 10,
    dailyCap: 10,
    dailyAlerts: [30, 50, 80, 100],
  });
  assert.equal(v.daily.level, "warn");
  assert.equal(
    alert(sample(15), "account").state,
    alert(sample(16), "account").state,
  );
  assert.notEqual(
    alert(sample(9), "account").state,
    alert(sample(10), "account").state,
  );
});
test("only explicit session summaries enter alerts", () => {
  const v = sample(16);
  assert.doesNotMatch(alert(v, "account").message, /API estimate/);
  v.topSessions = [
    {
      session: "12345678private",
      model: "model-a",
      calls: 3,
      pricedUSD: 2,
      unpriced: 0,
    },
  ];
  const message = alert(v, "account").message;
  assert.match(message, /12345678 .*model-a .*3 calls/);
  assert.doesNotMatch(message, /private/);
});
test("Docker routes are per provider and reversible", async () => {
  const { connection } = await import("../lib/connect.mjs");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "qp-"));
  const opt = {
    container: "ai-box",
    user: "dev",
    home: "/home/dev",
    app: "/opt/qp/cli.mjs",
  };
  assert.throws(() =>
    connection(base, "claude", "connect", { ...opt, container: "-invalid" }),
  );
  assert.equal(connection(base, "claude", "connect", opt).updated, "docker");
  assert.equal(connection(base, "codex", "check", {}), null);
  assert.equal(
    connection(base, "claude", "connect", { local: true }).updated,
    "local",
  );
  assert.equal(connection(base, "claude", "check", {}), null);
});
