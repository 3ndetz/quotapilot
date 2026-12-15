#!/usr/bin/env node
// Output is an allowlist. Never forward worker stderr, errors, labels, identities or credentials.
import {
  readFile,
  writeFile,
  mkdir,
  open,
  stat,
  unlink,
  rename,
} from "node:fs/promises";
import { spawn } from "node:child_process";

import path from "node:path";

import { snapshot, budget } from "./policy.mjs";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function check(
  provider,
  scope,
  dir,
  config,
  policy,
  wait = false,
) {
  const failure = () => ({
    provider: ["claude", "codex"].includes(provider) ? provider : null,
    status: "unavailable",
    checkedAt: new Date().toISOString(),
    windows: [],
    budget: {
      action: "unavailable",
      reason: "limits_unavailable",
      resumeAt: null,
    },
  });
  function execute(config) {
    return new Promise((resolve) => {
      let output = "",
        bytes = 0,
        done = false;
      const child = spawn(config.command, config.args ?? [], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...config.env },
      });
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        child.kill();
        finish(null);
      }, 30000);
      child.stderr.resume();
      child.stdout.on("data", (data) => {
        bytes += data.length;
        if (bytes > 65536) {
          child.kill();
          finish(null);
        } else output += data;
      });
      child.on("error", () => finish(null));
      child.on("close", (code) => {
        try {
          finish(code === 0 ? JSON.parse(output) : null);
        } catch {
          finish(null);
        }
      });
    });
  }
  async function query() {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const cache = path.join(dir, provider + ".json"),
      lock = cache + ".lock";
    async function cached() {
      try {
        const v = JSON.parse(await readFile(cache, "utf8"));
        if (
          Date.now() - v.at < 120000 &&
          v.at <= Date.now() &&
          !v.value.windows?.some(
            (row) => Date.parse(row.resetsAt) <= Date.now(),
          )
        ) {
          const result = snapshot(
            provider,
            v.value,
            Date.now(),
            policy.reserve,
          );
          result.checkedAt = new Date(v.at).toISOString();
          return result;
        }
      } catch {}
    }
    const saved = await cached();
    if (saved) return saved;
    let handle;
    for (let n = 0; n < 70; n++) {
      try {
        handle = await open(lock, "wx", 0o600);
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        try {
          if (Date.now() - (await stat(lock)).mtimeMs > 60000)
            await unlink(lock);
        } catch {}
        await sleep(500);
        const fresh = await cached();
        if (fresh) return fresh;
      }
    }
    if (!handle) return snapshot(provider, null);
    try {
      const fresh = await cached();
      if (fresh) return fresh;
      const value = snapshot(
        provider,
        config ? await execute(config) : null,
        Date.now(),
        policy.reserve,
      );
      // The cache contains the same sanitized quota fields only, never raw provider output.
      const safe = {
        status: value.status === "partial" ? "ok" : value.status,
        windows: value.windows.map((row) => ({
          id:
            provider === "claude"
              ? row.scope === "account"
                ? row.period === "five_hour"
                  ? "five_hour"
                  : "seven_day"
                : "seven_day_" + row.scope
              : row.scope +
                ":" +
                (row.period === "five_hour" ? "primary" : "secondary"),
          durationMinutes: row.period === "five_hour" ? 300 : 10080,
          usedPercent:
            row.remainingPercent === null ? null : 100 - row.remainingPercent,
          resetsAt: row.resetsAt,
        })),
      };
      const temp = cache + "." + process.pid + ".tmp";
      const at = Date.now();
      value.checkedAt = new Date(at).toISOString();
      await writeFile(temp, JSON.stringify({ at, value: safe }), {
        mode: 0o600,
      });
      await rename(temp, cache);
      return value;
    } finally {
      await handle.close();
      await unlink(lock).catch(() => {});
    }
  }
  try {
    let value = await query();
    value.budget = budget(value, scope, Date.now(), policy);
    if (wait && value.budget.action === "wait") {
      console.error(JSON.stringify(value.budget));
      let ms;
      while ((ms = Date.parse(value.budget.resumeAt) - Date.now()) > 0)
        await sleep(Math.min(ms, 60000));
      return check(provider, scope, dir, config, policy);
    }
    return value;
  } catch {
    return failure();
  }
}
