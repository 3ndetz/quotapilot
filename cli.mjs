#!/usr/bin/env node
import { assess, alert } from "./lib/daily.mjs";
import { connection } from "./lib/connect.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { check } from "./lib/quota.mjs";
import { scan, price, group, calibrate, fields, hash } from "./lib/ledger.mjs";
const home = os.homedir(),
  base = process.env.QUOTAPILOT_HOME || path.join(home, ".quotapilot");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const print = (x) => console.log(JSON.stringify(x, null, 2));
const local = (f) => fileURLToPath(new URL(f, import.meta.url));
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const {
  positionals: [cmd, p],
  values: o,
} = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    [
      "top",
      "container",
      "user",
      "home",
      "app",
      "days",
      "scope",
      "group",
      "period",
      "model",
      "project",
      "session",
      "task",
      "role",
      "day",
      ...fields,
      "actor",
      "machine",
    ]
      .map((k) => [k, { type: "string" }])
      .concat(
        ["local", "notify", "wait", "json"].map((k) => [
          k,
          { type: "boolean" },
        ]),
      ),
  ),
});
if (cmd === "install") {
  for (const folder of p === "claude"
    ? [".claude"]
    : [".agents", ".codex", ".claude"]) {
    const dir = path.join(home, folder, "skills", "quotapilot");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "SKILL.md"),
      fs
        .readFileSync(local("skill/SKILL.md"), "utf8")
        .replaceAll(
          "node cli.mjs",
          'node "' + local("cli.mjs").replaceAll("\\", "/") + '"',
        ),
    );
  }
  print({ installed: "quotapilot" });
  process.exit();
}
if (
  !["codex", "claude"].includes(p) ||
  !["connect", "check", "report", "quote", "hook", "project"].includes(cmd)
)
  fail(
    "node cli.mjs connect|check|report|quote|hook|project codex|claude or node cli.mjs install",
  );
const remote = connection(base, p, cmd, o);
if (cmd === "connect") {
  print(remote);
  process.exit();
}
const cfgPath = path.join(base, "config.json");
const cfg = fs.existsSync(cfgPath) ? read(cfgPath) : {};
const settings = cfg[p] || {},
  policy = { reserve: 10, warn: 20, ...cfg.policy, ...settings.policy };
if (
  ![policy.reserve, policy.warn].every(Number.isFinite) ||
  policy.reserve < 0 ||
  policy.reserve >= policy.warn ||
  policy.warn > 100
)
  fail("Require 0 <= reserve < warn <= 100");
const thresholds = policy.dailyAlerts ?? [70, 90, 100, 150];
if (
  !Array.isArray(thresholds) ||
  thresholds.length !== 4 ||
  !thresholds.every(
    (x, i) => Number.isFinite(x) && x > (thresholds[i - 1] ?? 0),
  ) ||
  (policy.dailyCap !== undefined &&
    (!Number.isFinite(policy.dailyCap) ||
      policy.dailyCap <= 0 ||
      policy.dailyCap > 100))
)
  fail("Invalid dailyAlerts or dailyCap");
const dir = path.join(base, hash(settings.account || "default"), p);
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const historyFile = path.join(dir, "history.jsonl");
const history = () =>
  fs.existsSync(historyFile)
    ? fs
        .readFileSync(historyFile, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(JSON.parse)
    : [];
const period = o.period || "weekly";
if (!["weekly", "five_hour"].includes(period)) fail("Invalid period");
const scope = o.scope || "account";
if (!["account", "spark", "review", "sonnet", "opus", "haiku"].includes(scope))
  fail("Invalid scope");
const top = Number(o.top ?? 0);
if (!Number.isInteger(top) || top < 0 || top > 20) fail("Use --top 1 to 20");
async function ledger(since, period) {
  const rates = { ...read(local("rates.json")), ...cfg.rates };
  const roots = settings.sources || [
    {
      actor: "local",
      machine: "local",
      root:
        p === "codex"
          ? path.join(
              process.env.CODEX_HOME || path.join(home, ".codex"),
              "sessions",
            )
          : path.join(
              process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
              "projects",
            ),
    },
  ];
  const samples = [];
  let rows = [],
    errors = 0,
    scanned = 0;
  const ids = new Set();
  for (const { root, actor, machine } of roots) {
    const result = await scan([root], p, path.join(dir, "index"), since);
    for (const h of result.samples) if (h.period === period) samples.push(h);
    errors += result.errors;
    scanned += result.scanned;
    for (const r of result.rows)
      if (!ids.has(r.id)) {
        ids.add(r.id);
        rows.push({
          ...r,
          actor,
          machine,
          task:
            settings.labels?.[r.session] ||
            settings.labels?.[r.project] ||
            "unlabeled",
          usd: price(r, rates),
        });
      }
  }

  return { rows, samples, errors, scanned };
}
if (cmd === "project") {
  print({ project: hash(process.cwd()) });
  process.exit();
}
if (cmd === "check" || cmd === "hook") {
  let adapter = settings.adapter || {
    command: process.execPath,
    args: [
      local("lib/" + p + "-worker.mjs"),
      ...(settings.binary ? [settings.binary] : []),
    ],
  };
  if (p === "claude" && settings.binary && !settings.adapter)
    adapter.env = { USAGE_CLAUDE_BINARY: settings.binary };
  if (!remote && settings.providerFile)
    adapter = read(settings.providerFile).providers.find((v) => v.id === p);
  const v =
    remote ??
    (await check(p, scope, dir, adapter, policy, o.wait && cmd === "check"));
  const time = Date.parse(v.checkedAt);
  const observations = v.windows
    .filter((w) => w.scope === "account" && w.remainingPercent !== null)
    .map((w) =>
      JSON.stringify({
        time,
        period: w.period,
        left: w.remainingPercent,
        reset: w.resetsAt,
      }),
    );
  if (!remote) assess(v, history(), policy);
  if (!remote && observations.length && history().at(-1)?.time !== time)
    fs.appendFileSync(historyFile, observations.join("\n") + "\n", {
      mode: 0o600,
    });
  if (!remote && top && v.daily) {
    const ledgerDay = await ledger(Date.parse(v.daily.from), "weekly");
    v.topSessions = group(
      ledgerDay.rows.filter((r) => r.time <= time),
      ["session", "model"],
    )
      .slice(0, top)
      .map(({ session, model, pricedUSD, calls, unpriced }) => ({
        session,
        model,
        pricedUSD,
        calls,
        unpriced,
      }));
    v.skippedLines = ledgerDay.errors;
  }
  const { notify, message, state: key } = alert(v, scope);
  if (o.notify) {
    const state = path.join(dir, scope + ".sent");
    if (!fs.existsSync(state) || fs.readFileSync(state, "utf8") !== key) {
      if (notify) {
        const token = process.env.QUOTAPILOT_BOT_TOKEN,
          chat_id = process.env.QUOTAPILOT_CHAT_ID;
        if (!token || !chat_id) fail("Missing Telegram environment");
        const result = await fetch(
          "https://api.telegram.org/bot" + token + "/sendMessage",
          {
            method: "POST",
            redirect: "error",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ chat_id, text: message }),
            signal: AbortSignal.timeout(10000),
          },
        )
          .then((r) => r.json())
          .catch(() => null);
        if (!result?.ok) fail("Telegram delivery failed");
      }
      fs.writeFileSync(state, key, { mode: 0o600 });
    }
  }
  if (cmd === "hook")
    print({
      ...(notify ? { systemMessage: message } : {}),
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: message,
      },
    });
  else print(v);
  if (v.status === "unavailable" && cmd === "check") process.exitCode = 2;
} else {
  const days = Number(o.days || 7);
  if (!Number.isFinite(days) || days <= 0) fail("Invalid days");
  const since = Date.now() - days * 86400000;
  const {
    rows: allRows,
    samples,
    errors,
    scanned,
  } = await ledger(since, period);
  let rows = allRows;
  const observations = history().filter(
    (h) => h.time >= since && h.period === period,
  );
  rows.sort((a, b) => a.time - b.time);
  const calibration = calibrate(
    rows,
    settings.useLogLimits === false
      ? observations
      : observations.concat(samples),
    period,
  );
  const last = observations.at(-1);
  const left =
    last &&
    Date.now() - last.time <= 120000 &&
    Date.parse(last.reset) > Date.now()
      ? last.left
      : null;
  if (cmd === "quote") {
    if (!o.model) fail("Specify --model");
    const row = Object.fromEntries(fields.map((k) => [k, Number(o[k] || 0)]));
    if (!Object.values(row).every((n) => Number.isSafeInteger(n) && n >= 0))
      fail("Invalid token count");
    const usd = price({ ...row, model: o.model }, rates);
    const ratio = calibration.models[o.model]?.usdPerPoint;
    const points = ratio && usd !== null ? usd / ratio : null;
    const usable = left === null ? null : Math.max(0, left - policy.reserve);
    print({
      model: o.model,
      period,
      apiUSD: usd,
      observedLeft: left,
      estimatedPoints: points,
      estimatedFullWindowUSD: ratio ? ratio * 100 : null,
      usableApiUSD: ratio && usable !== null ? usable * ratio : null,
      estimatedLeft:
        points !== null && left !== null ? Math.max(0, left - points) : null,
      calibration: calibration.models[o.model] || null,
    });
  } else {
    const keys = (o.group || "model").split(",");
    const allowed = [
      "model",
      "session",
      "day",
      "machine",
      "actor",
      "project",
      "role",
      "task",
    ];
    if (keys.some((k) => !allowed.includes(k))) fail("Unknown grouping");
    rows = rows.filter((r) => allowed.every((k) => !o[k] || o[k] === r[k]));
    const groups = group(rows, keys);
    const report = {
      provider: p,
      days,
      errors,
      scanned,
      historySamples:
        observations.length +
        (settings.useLogLimits === false ? 0 : samples.length),
      observedLeft: left,
      calibration,
      total: group(rows, [])[0] || null,
      groups: top ? groups.slice(0, top) : groups,
    };
    if (o.json) print(report);
    else {
      console.table(report.groups);
      print({ ...report, groups: groups.length });
    }
  }
}
