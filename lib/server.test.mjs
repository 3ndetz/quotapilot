import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createUsageRoutes, runProvider } from "./server.mjs";
test("authorization and machine scope precede execution; bursts coalesce per caller", async () => {
  let executions = 0;
  const hub = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    const token = req.headers.authorization;
    if (!token) {
      res.writeHead(401);
      res.end("{}");
      return;
    }
    res.end(
      JSON.stringify({
        machines: [
          { id: token === "Bearer owner" ? "owner-machine" : "other-machine" },
        ],
      }),
    );
  });
  await new Promise((resolve) => hub.listen(0, "127.0.0.1", resolve));
  const route = createUsageRoutes({
    hubPort: hub.address().port,
    loadConfig: async () => ({
      providers: [
        {
          id: "test",
          label: "Test",
          machineId: "owner-machine",
          command: "unused",
        },
      ],
    }),
    execute: async (provider) => {
      executions++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { id: provider.id, status: "ok", windows: [] };
    },
  });
  const server = http.createServer((req, res) => {
    route(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url =
    "http://127.0.0.1:" + server.address().port + "/api/extensions/usage";
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal(executions, 0);
    const outsider = await (
      await fetch(url, { headers: { authorization: "Bearer outsider" } })
    ).json();
    assert.deepEqual(outsider.providers, []);
    assert.equal(executions, 0);
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        fetch(url, { headers: { authorization: "Bearer owner" } }).then(
          (result) => result.json(),
        ),
      ),
    );
    assert.equal(executions, 1);
    assert.ok(burst.every((result) => result.providers[0].id === "test"));
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
  } finally {
    server.closeAllConnections();
    hub.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => hub.close(resolve)),
    ]);
  }
});
test("provider projection excludes credentials and preserves unknown limits", async () => {
  const provider = {
    id: "fixture",
    label: "Fixture",
    command: process.execPath,
    args: [
      "-e",
      `console.log(JSON.stringify({status:'ok',plan:'test',credentials:'do-not-export',windows:[{id:'week',label:'Weekly',usedPercent:null,resetsAt:null,secret:'do-not-export'}]}))`,
    ],
  };
  const result = await runProvider(provider);
  assert.equal(result.status, "ok");
  assert.equal(result.windows[0].usedPercent, null);
  assert.doesNotMatch(
    JSON.stringify(result),
    /do-not-export|credentials|secret/,
  );
  const bad = await runProvider({
    ...provider,
    args: ["-e", `console.log('private stderr');process.exit(1)`],
  });
  assert.equal(bad.status, "unavailable");
  assert.doesNotMatch(JSON.stringify(bad), /private stderr/);
});
