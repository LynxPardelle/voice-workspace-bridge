import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { ProbeLog } from "../dist/apps/worker/probes.js";
import { Bridge } from "../dist/packages/core/bridge.js";
import { attestDesktop, pilotStatus } from "../packages/runtimes/pilot/status.mjs";

function fixture(t) {
  const folder = mkdtempDisposableSync(join(tmpdir(), "vwb-pilot-"));
  const db = new DatabaseSync(join(folder.path, "state.sqlite"));
  t.after(() => { db.close(); folder.remove(); });
  const { registry } = new Bridge(db);
  const config = registry.init(JSON.parse(readFileSync("examples/local.json", "utf8")));
  const { sourceConversationId: id, sourceProjectId: projectId } = config.targets[0];
  const base = { home: folder.path, device: "desk", target: "test-chat" };
  const request = { ...base, host: "laptop", product: "chatgpt", task: "progress" };
  const observation = {
    ...base, observedAt: Date.now(),
    listing: { id, projectId, kind: "chatgpt", status: "idle" },
    thread: { id, kind: "chatgpt", status: { type: "idle" } },
  };
  return { db, request, observation, registry };
}

test("Desktop stores only a binding digest, state and fresh timestamp with strict expiry", async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const { db, request, observation } = fixture(t);
  assert.equal(await pilotStatus(request), "unavailable");
  assert.equal(attestDesktop(observation), true);
  const [row] = db.prepare("SELECT * FROM pilot_desktop").all();
  assert.deepEqual(Object.keys(row), ["digest", "observed", "state"]);
  assert.match(row.digest, /^[a-f0-9]{64}$/);
  assert.equal(row.observed, now);
  assert.equal(await pilotStatus(request), "chatgpt_idle");
  now += 900_000;
  assert.equal(await pilotStatus(request), "chatgpt_idle");
  now++;
  assert.equal(await pilotStatus(request), "chatgpt_stale");
  assert.equal(attestDesktop(observation), false);
  observation.listing.status = observation.thread.status.type = "active";
  assert.equal(attestDesktop({ ...observation, observedAt: now }), true);
  assert.equal(attestDesktop({ ...observation, observedAt: now - 100 }), false);
  assert.equal(await pilotStatus(request), "chatgpt_active");
});

test("worker output retains the original observation in seconds across voice requests", async t => {
  const { db, request, observation } = fixture(t);
  const read = () => JSON.parse(execFileSync(process.execPath, ["packages/runtimes/pilot/run.mjs"], {
    input: JSON.stringify(request), encoding: "utf8",
  }));
  assert.equal(read(), "unavailable");
  observation.observedAt -= 800_000;
  for (const state of ["idle", "active"]) {
    observation.listing.status = observation.thread.status.type = state;
    observation.observedAt += 1_000;
    assert.equal(attestDesktop(observation), true);
    const status = `chatgpt_${state}`;
    assert.equal(await pilotStatus(request), status);
    const expected = { status, observedAt: Math.floor(observation.observedAt / 1000) };
    assert.deepEqual(read(), expected);
    assert.deepEqual(read(), expected);
  }
  const change = db.prepare("UPDATE pilot_desktop SET observed=?");
  change.run(Date.now() - 901_000);
  assert.equal(read(), "chatgpt_stale");
  change.run(Date.now() + 60_000);
  assert.equal(read(), "unavailable");
  request.task = "pending";
  assert.equal(read(), "none_pending");
});

test("Desktop rejects cross-product, cross-project, inconsistent and untrusted readings", async t => {
  const { request, observation } = fixture(t);
  for (const mutate of [
    o => { o.listing.id = "other"; },
    o => { o.thread.id = o.listing.id = "other"; },
    o => { o.thread.projectId = "other"; },
    o => { o.listing.projectId = "other"; },
    o => { o.thread.kind = "codex"; },
    o => { o.listing.kind = "codex"; },
    o => { o.listing.status = "active"; },
    o => { o.listing.status = o.thread.status.type = "unknown"; },
    o => { o.thread.preview = "private"; },
    o => { o.turns = []; },
    o => { o.observedAt += 90_000; },
    o => { o.device = "another"; },
    o => { o.target = "another"; },
  ]) {
    const input = structuredClone(observation);
    mutate(input);
    assert.equal(attestDesktop(input), false);
  }
  assert.equal(await pilotStatus(request), "unavailable");
});

test("a changed binding or revoked host stops attestation and reporting", async t => {
  const { request, observation, registry } = fixture(t);
  assert.equal(attestDesktop(observation), true);
  for (const extra of [{ host: "other" }, { target: "other" }, { device: "other" },
    { product: "other" }, { task: "other" }]) {
    assert.equal(await pilotStatus({ ...request, ...extra }), "unavailable");
  }
  const original = registry.config();
  const changed = structuredClone(original);
  changed.targets[0].accountRef = "another";
  registry.update(changed);
  registry.update(original);
  assert.equal(await pilotStatus(request), "unavailable");
  assert.equal(attestDesktop(observation), true);
  registry.revoke(request.host);
  assert.equal(attestDesktop(observation), false);
  assert.equal(await pilotStatus(request), "unavailable");
  assert.equal(await pilotStatus({ ...request, task: "pending" }), "unavailable");
});

test("local inbox checks only this device, owner, product, host and target", async t => {
  const { db, request, registry } = fixture(t);
  request.task = "pending";
  const job = {
    installationId: registry.config().installationId, channel: "cli", owner: "operator",
    deviceId: request.device, product: request.product, target: request.target,
    phase: "approval_required", pending: { expiresAt: Date.now() + 60_000 },
  };
  const put = (changes, host = request.host) => db.prepare("INSERT OR REPLACE INTO jobs VALUES('a','a','a',?,?)")
    .run(host, JSON.stringify({ ...job, ...changes }));
  assert.equal(await pilotStatus(request), "none_pending");
  for (const extra of [{ deviceId: "other" }, { owner: "other" }, { target: "other" }, { product: "codex" },
    { installationId: "other" }, { phase: "completed" }, { pending: { expiresAt: Date.now() - 1 } }]) {
    put(extra);
    assert.equal(await pilotStatus(request), "none_pending");
  }
  put({}, "other");
  assert.equal(await pilotStatus(request), "none_pending");
  put({});
  assert.equal(await pilotStatus(request), "has_pending");
  assert.equal(await pilotStatus({ ...request, product: "codex" }), "unavailable");
});

test("Codex reports only fresh content verification and rechecks revocation after reconciliation", async t => {
  const { request, registry } = fixture(t);
  request.product = "codex";
  request.probeRequest = "synthetic";
  let outcome = { status: "verified", completed: 2 };
  let revoke = false;
  t.mock.method(ProbeLog.prototype, "reconcile", async (host, key) => {
    assert.equal(host, request.host);
    assert.equal(key, request.probeRequest);
    if (revoke) registry.revoke(request.host);
    return outcome;
  });
  assert.equal(await pilotStatus(request), "unavailable");
  outcome = { ...outcome, evidence: "content_only", completed: 1 };
  assert.equal(await pilotStatus(request), "unavailable");
  outcome.completed = 2;
  assert.equal(await pilotStatus(request), "codex_verified");
  revoke = true;
  assert.equal(await pilotStatus(request), "unavailable");
});
