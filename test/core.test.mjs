import test from "node:test";
import assert from "node:assert/strict";
import {
  parse,
  group,
  price,
  calibrate,
  scan,
  limits,
} from "../lib/ledger.mjs";
import { snapshot, budget } from "../lib/policy.mjs";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const timestamp = "2026-01-01T00:00:00Z",
  now = Date.parse(timestamp);
const rates = JSON.parse(
  readFileSync(new URL("../rates.json", import.meta.url)),
);
const event = {
  timestamp,
  type: "event_msg",
  payload: {
    type: "token_count",
    info: {
      total_token_usage: { total_tokens: 140 },
      last_token_usage: {
        input_tokens: 100,
        cached_input_tokens: 75,
        cache_write_input_tokens: 5,
        output_tokens: 40,
        reasoning_output_tokens: 9,
      },
    },
  },
};
const row = parse(event, "codex", { sid: "private", model: "gpt-6.1-terra" });
test("cache subsets and reasoning are charged once", () => {
  assert.equal(row.fresh, 20);
  assert.equal(price(row, rates), 230 / 1e6);
  assert.equal(price({ ...row, model: "other" }, rates), null);
  assert.equal(
    price({ ...row, fresh: 300000, read: 0, write: 0, out: 100 }, rates),
    0.60075,
  );
  assert.equal(
    group(
      [row, row].map((r) => ({ ...r, usd: null })),
      [],
    )[0].sessions,
    1,
  );
});
test("Claude split writes and streaming deduplication", async () => {
  const root = mkdtempSync(join(tmpdir(), "qp-"));
  const msg = (out) =>
    JSON.stringify({
      timestamp,
      type: "assistant",
      sessionId: "private",
      message: {
        id: "m",
        model: "claude-sonnet-4-6",
        content: "private",
        usage: {
          input_tokens: 100,
          cache_creation_input_tokens: 40,
          cache_creation: { ephemeral_1h_input_tokens: 10 },
          cache_read_input_tokens: 50,
          output_tokens: out,
        },
      },
    });
  writeFileSync(join(root, "fixture.jsonl"), [msg(3), msg(10)].join("\n"));
  const { rows } = await scan([root], "claude", join(root, "index"), 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].write, 30);
  assert.equal(rows[0].out, 10);
  assert.equal(price(rows[0], rates), 637.5 / 1e6);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});
test("weekly reserve takes priority when another window is missing", () => {
  const v = snapshot(
    "claude",
    {
      status: "ok",
      windows: [
        { id: "five_hour", durationMinutes: 300 },
        {
          id: "seven_day",
          durationMinutes: 10080,
          usedPercent: 88,
          resetsAt: new Date(now + 123000).toISOString(),
        },
      ],
    },
    now,
  );
  assert.equal(v.status, "partial");
  assert.equal(budget(v, "account", now).action, "conserve");
  assert.equal(budget(v, "account", now, { reserve: 15 }).action, "wait");
  assert.equal(budget(snapshot("codex", null)).action, "unavailable");
});
test("calibration respects resets and mixed workloads", () => {
  const points = [100, 98, 96, 94, 92, 80].map((left, time) => ({
    left,
    time,
    reset: time === 5 ? 2 : 1,
    period: "weekly",
  }));
  const rows = [1, 2, 3, 4].map((time) => ({ model: "a", usd: 6, time }));
  rows.push({ time: 4, model: "b", usd: 2 });
  const c = calibrate(rows, points, "weekly");
  assert.equal(c.models.a.usdPerPoint, 3);
  assert.equal(c.mixedPoints, 2);
  assert.equal(rows[4].attributedPoints, 0.5);
  assert.equal(
    limits({
      timestamp,
      payload: {
        rate_limits: {
          primary: {
            window_minutes: 10080,
            used_percent: 30,
            resets_at: now / 1000 + 60,
          },
        },
      },
    })[0].left,
    70,
  );
});
test("hook and live check use safe projections and the same cache", () => {
  const root = mkdtempSync(join(tmpdir(), "qp-"));
  const fixture = {
    status: "ok",
    secret: "private",
    windows: [
      {
        id: "codex:primary",
        durationMinutes: 10080,
        usedPercent: 91,
        resetsAt: new Date(Date.now() + 1e6).toISOString(),
      },
    ],
  };
  writeFileSync(
    join(root, "config.json"),
    JSON.stringify({
      codex: {
        adapter: {
          command: process.execPath,
          args: [
            "-e",
            "console.log(" + JSON.stringify(JSON.stringify(fixture)) + ")",
          ],
        },
      },
    }),
  );
  const call = (c) =>
    execFileSync(process.execPath, ["cli.mjs", c, "codex"], {
      env: { ...process.env, QUOTAPILOT_HOME: root },
      encoding: "utf8",
    });
  assert.equal(JSON.parse(call("check")).budget.action, "wait");
  const hook = call("hook");
  assert.match(hook, /SessionStart/);
  assert.doesNotMatch(hook, /private/);
});
