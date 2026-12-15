import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
export function connection(base, p, cmd, o) {
  const file = path.join(base, p + ".route.json");
  if (cmd === "connect") {
    if (o.local) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { updated: "local" };
    }
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(o.container || "") ||
      !o.app?.startsWith("/") ||
      !o.home?.startsWith("/") ||
      !o.user ||
      o.user.startsWith("-")
    )
      throw Error(
        "Use connect PROVIDER --container NAME --user USER --home /home/user --app /opt/quotapilot/cli.mjs or --local",
      );
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      file,
      JSON.stringify({
        container: o.container,
        user: o.user,
        home: o.home,
        app: o.app,
      }),
      { mode: 0o600 },
    );
    return { updated: "docker" };
  }
  if (!fs.existsSync(file)) return null;
  const r = JSON.parse(fs.readFileSync(file));
  const args = [
    "exec",
    "-w",
    path.posix.dirname(r.app),
    "-u",
    r.user,
    "-e",
    "HOME=" + r.home,
    r.container,
    "node",
    r.app,
    cmd === "hook" ? "check" : cmd,
    p,
  ];
  for (const [k, val] of Object.entries(o)) {
    if (["notify", "container", "user", "home", "app", "local"].includes(k))
      continue;
    if (typeof val === "boolean") {
      if (val) args.push("--" + k);
    } else args.push("--" + k + "=" + val);
  }
  const check = ["hook", "check"].includes(cmd);
  const res = spawnSync("docker", args, {
    windowsHide: true,
    stdio: ["ignore", check ? "pipe" : "inherit", "ignore"],
    encoding: "utf8",
    timeout: o.wait ? undefined : check ? 60000 : 900000,
    maxBuffer: 65536,
  });
  if (!check) {
    if (res.status !== 0)
      console.error(
        "Remote command failed. Check container, user and installation.",
      );
    process.exit(res.status ?? 1);
  }
  try {
    const v = JSON.parse(res.stdout);
    if (
      [0, 2].includes(res.status) &&
      v.provider === p &&
      v.budget &&
      Array.isArray(v.windows)
    )
      return v;
  } catch {}
  return {
    provider: p,
    status: "unavailable",
    windows: [],
    budget: {
      action: "unavailable",
      reason: "docker_connection_failed",
      resumeAt: null,
    },
  };
}
