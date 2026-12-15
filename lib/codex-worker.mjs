import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const executable = process.argv[2] || "codex";
const child = spawn(executable, ["app-server", "--listen", "stdio://"], {
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});
let sequence = 0;
const pending = new Map();
const lines = createInterface({ input: child.stdout });
lines.on("line", (line) => {
  try {
    const reply = JSON.parse(line);
    const job = pending.get(reply.id);
    if (job) {
      pending.delete(reply.id);
      reply.error
        ? job.reject(Error("Codex usage request failed"))
        : job.resolve(reply.result);
    }
  } catch {}
});
child.stderr.resume();
const fail = () => {
  for (const job of pending.values())
    job.reject(Error("Codex usage process unavailable"));
  pending.clear();
};
child.on("error", fail);
child.on("exit", fail);
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
}
const timer = setTimeout(() => {
  fail();
  child.kill();
}, 25000);
timer.unref();
try {
  await rpc("initialize", {
    clientInfo: { name: "usage-monitor", version: "1.0.0" },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write(
    JSON.stringify({ method: "initialized", params: {} }) + "\n",
  );
  const result = await rpc("account/rateLimits/read", {});
  const buckets = result.rateLimitsByLimitId || { account: result.rateLimits };
  const windows = [];
  let plan = null;
  for (const [id, bucket] of Object.entries(buckets)) {
    if (!bucket) continue;
    plan ??= bucket.planType;
    for (const key of ["primary", "secondary"]) {
      const row = bucket[key];
      if (row)
        windows.push({
          id: id + ":" + key,
          label: bucket.limitName || id,
          usedPercent: row.usedPercent ?? null,
          durationMinutes: row.windowDurationMins ?? null,
          resetsAt:
            row.resetsAt == null
              ? null
              : new Date(row.resetsAt * 1000).toISOString(),
        });
    }
  }
  console.log(JSON.stringify({ status: "ok", plan, windows }));
} finally {
  clearTimeout(timer);
  lines.close();
  child.stdin.end();
  child.kill();
}
