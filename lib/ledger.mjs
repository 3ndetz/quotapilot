import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
export const hash = (x) =>
  createHash("sha256").update(String(x)).digest("hex").slice(0, 20);
export const fields = [
  "fresh",
  "read",
  "write",
  "longWrite",
  "out",
  "reasoning",
];
export function price(row, rates) {
  const r = Object.hasOwn(rates, row.model)
    ? rates[row.model]
    : rates[row.model.replace(/-20\d\d-?\d\d-?\d\d$/, "")];
  if (
    !Array.isArray(r) ||
    r.length < 5 ||
    !r.every((n) => Number.isFinite(n) && n >= 0)
  )
    return null;
  const long = row.fresh + row.read + row.write + row.longWrite > r[5];
  return (
    fields
      .slice(0, 5)
      .reduce(
        (s, k, i) =>
          s +
          row[k] * r[i] * (long ? (i === 4 ? (r[7] ?? 1.5) : (r[6] ?? 2)) : 1),
        0,
      ) / 1e6
  );
}
export function parse(d, p, s) {
  const a = d.payload || {};
  if (p === "codex") {
    if (d.type === "session_meta") {
      s.sid = a.id || a.session_id;
      s.cwd = a.cwd;
      s.sub = !!a.source?.subagent;
      return;
    }
    if (d.type === "turn_context") {
      s.model = a.model;
      s.cwd = a.cwd || s.cwd;
      return;
    }
    if (d.type !== "event_msg" || a.type !== "token_count" || !a.info) return;
  } else if (d.type !== "assistant" || d.isApiErrorMessage) return;
  const c = p === "codex",
    m = d.message || {},
    u = c ? a.info.last_token_usage : m.usage;
  if (!u || (!c && m.model === "<synthetic>")) return;
  const time = Date.parse(d.timestamp),
    sid = c ? s.sid : d.sessionId,
    model = c ? s.model : m.model;
  const seq = c
    ? a.info.total_token_usage?.total_tokens
    : m.id || d.requestId || d.uuid;
  if (!Number.isFinite(time) || !sid || (!c && !seq)) return;
  const read = (c ? u.cached_input_tokens : u.cache_read_input_tokens) ?? 0;
  const longWrite = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write = c
    ? (u.cache_write_input_tokens ?? 0)
    : (u.cache_creation_input_tokens ?? 0) - longWrite;
  const fresh = c ? u.input_tokens - read - write : u.input_tokens;
  const row = {
    id: hash([p, sid, seq ?? d.ordinal ?? time]),
    time,
    session: hash(sid),
    project: hash((c ? s.cwd : d.cwd) || "unknown"),
    role: (c ? s.sub : d.isSidechain) ? "child" : "main",
    model: /^[a-z0-9._-]{1,90}$/i.test(model || "") ? model : "unknown",
    fresh,
    read,
    write,
    longWrite,
    out: u.output_tokens,
    reasoning: u.reasoning_output_tokens ?? 0,
  };
  if (fields.every((k) => Number.isSafeInteger(row[k]) && row[k] >= 0))
    return row;
}
function* files(dir) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, f.name);
    if (f.isDirectory()) yield* files(file);
    else if (f.isFile() && file.endsWith(".jsonl")) yield file;
  }
}
export function limits(d) {
  const q = d.payload?.rate_limits;
  if (!q || (q.limit_id && q.limit_id !== "codex")) return [];
  const time = Date.parse(d.timestamp);
  return [q.primary, q.secondary]
    .filter(
      (w) =>
        [300, 10080].includes(w?.window_minutes) &&
        Number.isFinite(w.used_percent) &&
        w.used_percent >= 0 &&
        w.used_percent <= 100 &&
        w.resets_at * 1000 > time &&
        w.resets_at < 1e11,
    )
    .map((w) => ({
      time,
      left: 100 - w.used_percent,
      period: w.window_minutes === 300 ? "five_hour" : "weekly",
      reset: new Date(w.resets_at * 1000).toISOString(),
    }));
}
export async function scan(roots, p, dir, since) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const seen = new Map();
  const samples = [];
  let errors = 0,
    scanned = 0;
  for (const root of roots)
    for (const file of files(root)) {
      const stat = fs.statSync(file);
      if (stat.mtimeMs < since) continue;
      scanned++;
      const key = path.join(dir, hash("v2:" + file) + ".json");
      let cache;
      try {
        cache = JSON.parse(fs.readFileSync(key));
      } catch {}
      if (
        !cache?.snapshots ||
        cache?.size !== stat.size ||
        cache?.mtime !== stat.mtimeMs
      ) {
        const s = {},
          rows = [],
          snapshots = [];
        let bad = 0;
        for await (const l of createInterface({
          input: fs.createReadStream(file),
          crlfDelay: Infinity,
        })) {
          if (
            !/"type"\s*:\s*"(session_meta|turn_context|event_msg|assistant)"/.test(
              l.slice(0, 1024),
            ) &&
            !l.includes('"usage"')
          )
            continue;
          try {
            const d = JSON.parse(l);
            if (p === "codex" && d.payload?.type === "token_count")
              snapshots.push(...limits(d));
            const row = parse(d, p, s);
            if (row) rows.push(row);
          } catch {
            bad++;
          }
        }
        cache = { size: stat.size, mtime: stat.mtimeMs, rows, bad, snapshots };
        const temp = key + "." + process.pid;
        fs.writeFileSync(temp, JSON.stringify(cache), { mode: 0o600 });
        fs.renameSync(temp, key);
      }
      for (const h of cache.snapshots) if (h.time >= since) samples.push(h);
      errors += cache.bad;
      for (const row of cache.rows) {
        const old = seen.get(row.id);
        if (!old || (p === "claude" && old.out <= row.out))
          seen.set(row.id, row);
      }
    }
  return {
    samples,
    rows: [...seen.values()]
      .filter((r) => r.time >= since)
      .sort((a, b) => a.time - b.time),
    errors,
    scanned,
  };
}
export function calibrate(rows, history, period) {
  const points = history
    .filter((h) => h.period === period)
    .sort((a, b) => a.time - b.time);
  const samples = new Map();
  let mixed = 0,
    unexplained = 0;
  let start = 0,
    cursor = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[start],
      b = points[i],
      drop = a.left - b.left;
    const same =
      a.reset === b.reset ||
      Math.abs(Date.parse(a.reset) - Date.parse(b.reset)) < 60000;
    if (drop === 0 && same && b.time - a.time < 3600000) continue;
    start = i;
    if (!same || drop <= 0 || b.time - a.time > 3600000) continue;
    const batch = [];
    while (cursor < rows.length && rows[cursor].time <= b.time) {
      const r = rows[cursor++];
      if (r.time > a.time) batch.push(r);
    }
    if (!batch.length || batch.some((r) => r.usd === null)) {
      unexplained += drop;
      continue;
    }
    const amount = batch.reduce((s, r) => s + r.usd, 0);
    if (!amount) continue;
    const multi = new Set(batch.map((r) => r.model)).size > 1;
    if (multi) mixed += drop;
    for (const r of batch)
      r.attributedPoints = (r.attributedPoints || 0) + (drop * r.usd) / amount;
    if (!multi) {
      const model = batch[0].model;
      const v = samples.get(model) || { intervals: 0, points: 0, usd: 0 };
      v.intervals++;
      v.points += drop;
      v.usd += amount;
      samples.set(model, v);
    }
  }
  const models = Object.fromEntries(
    [...samples].map(([m, v]) => [
      m,
      {
        ...v,
        usdPerPoint:
          v.intervals >= 3 && v.points >= 5 ? v.usd / v.points : null,
      },
    ]),
  );
  return { period, models, mixedPoints: mixed, unexplainedPoints: unexplained };
}
export function group(rows, keys) {
  const map = new Map();
  for (const r of rows) {
    const labels = Object.fromEntries(
      keys.map((k) => [
        k,
        k === "day" ? new Date(r.time).toISOString().slice(0, 10) : r[k],
      ]),
    );
    const key = JSON.stringify(labels);
    if (!map.has(key))
      map.set(key, {
        ...labels,
        ids: new Set(),
        calls: 0,
        pricedUSD: 0,
        unpriced: 0,
        attributedPoints: 0,
      });
    const v = map.get(key);
    v.ids.add(r.session);
    v.calls++;
    for (const k of fields) v[k] = (v[k] || 0) + r[k];
    if (r.usd === null) v.unpriced++;
    else v.pricedUSD += r.usd;
    v.attributedPoints += r.attributedPoints || 0;
  }
  return [...map.values()]
    .map(({ ids, ...v }) => ({
      ...v,
      sessions: ids.size,
      pricedUSD: +v.pricedUSD.toFixed(6),
      attributedPoints: +v.attributedPoints.toFixed(4),
    }))
    .sort((a, b) => b.pricedUSD - a.pricedUSD);
}
