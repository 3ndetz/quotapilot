import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
export function runProvider(provider) {
  return new Promise((resolve) => {
    const checkedAt = new Date().toISOString();
    let bytes = 0,
      output = "",
      done = false;
    const child = spawn(provider.command, provider.args || [], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...provider.env },
    });
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ id: provider.id, label: provider.label, checkedAt, ...value });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({
        status: "unavailable",
        error: "Usage request timed out",
        windows: [],
      });
    }, 30000);
    child.stderr.resume();
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 65536) {
        child.kill();
        finish({
          status: "unavailable",
          error: "Invalid usage response",
          windows: [],
        });
      } else output += chunk;
    });
    child.on("error", () =>
      finish({
        status: "unavailable",
        error: "Usage adapter unavailable",
        windows: [],
      }),
    );
    child.on("close", (code) => {
      try {
        if (code !== 0) throw Error();
        const value = JSON.parse(output.trim());
        if (
          !Array.isArray(value.windows) ||
          !["ok", "unavailable"].includes(value.status)
        )
          throw Error();
        const windows = value.windows.map((row) => ({
          id: String(row.id),
          label: String(row.label),
          usedPercent:
            Number.isFinite(row.usedPercent) &&
            row.usedPercent >= 0 &&
            row.usedPercent <= 100
              ? row.usedPercent
              : null,
          durationMinutes: Number.isFinite(row.durationMinutes)
            ? row.durationMinutes
            : null,
          resetsAt: typeof row.resetsAt === "string" ? row.resetsAt : null,
        }));
        finish({
          status: value.status,
          plan: typeof value.plan === "string" ? value.plan : null,
          windows,
        });
      } catch {
        finish({
          status: "unavailable",
          error: "Usage adapter returned no compatible data",
          windows: [],
        });
      }
    });
  });
}
export function createUsageRoutes({
  hubPort,
  configFile = path.join(os.homedir(), ".quotapilot", "hapi.json"),
  loadConfig = async () => JSON.parse(await readFile(configFile, "utf8")),
  execute = runProvider,
}) {
  const cache = new Map();
  return async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname === "/quotapilot/menu.js" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-cache",
      });
      res.end(await readFile(new URL("./menu.js", import.meta.url)));
      return true;
    }
    if (pathname !== "/api/extensions/usage") return false;
    const send = (status, value) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== "GET") {
      send(405, { error: "Method not allowed" });
      return true;
    }
    try {
      // Validate the caller with stock HAPI before spawning any authenticated CLI.
      const auth = await fetch(
        "http://127.0.0.1:" + hubPort + "/api/machines",
        {
          headers: {
            authorization: req.headers.authorization || "",
            cookie: req.headers.cookie || "",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!auth.ok) {
        send(auth.status, { error: "Usage access denied" });
        return true;
      }
      const permitted = new Set(
        ((await auth.json()).machines || []).map((machine) => machine.id),
      );
      const config = await loadConfig();
      const providers = (config.providers || []).filter(
        (provider) => provider.machineId && permitted.has(provider.machineId),
      );
      const key = createHash("sha256")
        .update(
          JSON.stringify([
            req.headers.authorization,
            req.headers.cookie,
            providers,
          ]),
        )
        .digest("hex");
      let entry = cache.get(key);
      if (!entry || Date.now() - entry.at > 30000) {
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        entry = {
          at: Date.now(),
          promise: Promise.all(
            providers.map((provider) =>
              Promise.resolve()
                .then(() => execute(provider))
                .catch(() => ({
                  id: provider.id,
                  label: provider.label,
                  checkedAt: new Date().toISOString(),
                  status: "unavailable",
                  error: "Usage adapter unavailable",
                  windows: [],
                })),
            ),
          ),
        };
        cache.set(key, entry);
      }
      send(200, { providers: await entry.promise, cacheSeconds: 30 });
    } catch {
      send(503, { error: "Usage monitor unavailable" });
    }
    return true;
  };
}
