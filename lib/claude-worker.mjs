// Runs beside the authenticated Claude CLI. Never reads or exports credentials.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(process.env.USAGE_SDK_ANCHOR || import.meta.url);
const { query } = await import(
  pathToFileURL(require.resolve("@anthropic-ai/claude-agent-sdk")).href
);
let release;
const wait = new Promise((resolve) => {
  release = resolve;
});
async function* input() {
  await wait;
}
const q = query({
  prompt: input(),
  options: {
    ...(process.env.USAGE_CLAUDE_BINARY
      ? { pathToClaudeCodeExecutable: process.env.USAGE_CLAUDE_BINARY }
      : {}),
    cwd: process.cwd(),
    persistSession: false,
    tools: [],
    settingSources: [],
  },
});
const timer = setTimeout(() => {
  release();
  q.close();
}, 23000);
try {
  const usage =
    await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET();
  const windows = [];
  const add = (id, label, row) => {
    if (
      !row ||
      typeof row !== "object" ||
      (!("utilization" in row) && !("resets_at" in row))
    )
      return;
    windows.push({
      id,
      label,
      usedPercent: row.utilization ?? null,
      resetsAt: row.resets_at ?? null,
      durationMinutes:
        id === "five_hour" ? 300 : id.startsWith("seven_day") ? 10080 : null,
    });
  };
  const limits = usage.rate_limits;
  if (limits) {
    for (const [id, row] of Object.entries(limits)) {
      if (id === "model_scoped") {
        for (const model of row || [])
          add(model.display_name, model.display_name, model);
      } else if (id !== "extra_usage") add(id, id.replaceAll("_", " "), row);
    }
  }
  console.log(
    JSON.stringify({
      status: usage.rate_limits_available ? "ok" : "unavailable",
      plan: usage.subscription_type ?? null,
      windows,
    }),
  );
} finally {
  clearTimeout(timer);
  release();
  q.close();
}
