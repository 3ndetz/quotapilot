---
name: quotapilot
description: Monitor Codex and Claude quotas, forecast model costs, attribute cached and generated tokens to sessions, warn the user and safely pace work.
---

# QuotaPilot

Use the active billing provider. Run `node cli.mjs check codex` or `node cli.mjs check claude` before expensive work, before parallel batches, on quota errors and about every 15 minutes during sustained work. Add the relevant scoped flag such as `--scope opus` or `--scope spark`. Keep accounts and providers separate.

Read every returned window. A missing window is unknown. Use the tightest applicable constraint. Do not send raw logs, account responses or secrets. Never buy credits, switch models or start new agents without authorization.

- **continue** — work normally. For a large job, forecast the next batch before starting.
- **conserve** — tell the user once per change which window is low, missing or draining too fast, how much remains, local reset time and what you will do. Reuse stable prefixes, select only relevant files, bound tool output, shorten speculative reasoning and combine checks. Continue independent local tests. Reassess after each batch.
- **wait** — notify the user, save every outstanding request, progress, next step and resume time privately. Start the same check asynchronously with `--wait`, retain its handle and await completion interruptibly. Recheck the new decision before resuming. A five-hour reset cannot replenish weekly usage. Respect cancellation. Sleep does not survive restart.
- **unavailable** — report uncertainty and avoid large batches. Retry after the cache interval or restore login. Never interpret missing data as unlimited.

For attribution run `node cli.mjs report codex --group model,session --json` with the correct provider. Use a short time range and limit output before bringing it into context. Group by actor, machine, project, day or role to locate expensive work. A call means one usage record, not a user prompt. Reasoning is included in output.

For a forecast run `node cli.mjs quote codex --model gpt-6.3-astra --fresh 20000 --read 120000 --out 4000` using the actual provider, model and expected counts per request. Compare both periods with `--period five_hour` and `--period weekly`. Multiply per-request estimates only for similar requests. If estimated consumption threatens the reserve, shrink the batch and measure again. Report observed percentages, estimated percentage points and API-equivalent USD separately. Null means insufficient evidence. State missing devices, mixed attribution, skipped records and unpriced models. Never present an API equivalent as subscription credit.

## Daily spending

Read daily.level even when only a weekly window is available. At agent level reduce optional context silently. At warn tell the user once, include spent versus target in percentage points, remaining weekly balance, sustainable pace and forecast with local time. At save or critical reduce model work immediately, continue independent local checks, and identify the biggest drivers with `node cli.mjs check codex --top 3` (use claude for Claude Code). A partial day counts only from the first observation. Never call it a full day. Reserve-based wait takes precedence. Do not equate an exhausted daily plan with provider lockout. Avoid repeated warnings unless severity or reset changes.

For a separate Claude container use the owner's configured route. If disconnected, report the issue and keep authentication on its original machine. Never scan other containers or guess which account belongs to the task.
