import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Registry } from "../packages/config/registry.js";
import { emptyConfig } from "../packages/config/index.js";
import { ProbeLog } from "../apps/worker/probes.js";

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const registry = new Registry(db);
  registry.init(emptyConfig("test"));
  registry.enroll("host", registry.pair("host"));
  return { db, registry };
}

test("concurrent probes reserve a host once and redact local evidence", async t => {
  const { db, registry } = setup(t);
  let starts = 0;
  const runner = new ProbeLog(db, registry, async (_, model, effort, register) => {
    starts++;
    register("synthetic-id", "synthetic-marker");
    assert.equal(model, "listed");
    assert.equal(effort, "low");
    return { status: "verified", completed: 2 };
  });
  const first = runner.run("host", "a", "listed", "low");
  const repeat = runner.run("host", "a", "listed", "low");
  const other = runner.run("host", "b", "listed", "low");
  assert.equal((await repeat).status, "unknown_delivery");
  await assert.rejects(other, /previous/);
  assert.deepEqual(await first, { status: "verified", completed: 2, replay: false });
  assert.deepEqual(await runner.run("host", "a", "listed", "low"),
    { status: "verified", completed: 2, replay: true });
  await assert.rejects(runner.run("host", "a", "listed", "high"), /collision/);
  assert.equal(starts, 1);
});

test("reopening a lost probe only reads the original thread before releasing the host", async t => {
  const { db, registry } = setup(t);
  let starts = 0;
  const run = new ProbeLog(db, registry, async (_, model, effort, register) => {
    starts++;
    register("synthetic-id", "synthetic-marker");
    throw new Error("Private message");
  });
  assert.equal((await run.run("host", "a", "listed", "low")).status, "unknown_delivery");
  const recovered = new ProbeLog(db, registry, async () => {
    starts++;
    return { status: "failed", completed: 0 };
  }, async (_, thread, marker) => {
    assert.equal(thread, "synthetic-id");
    assert.equal(marker, "synthetic-marker");
    return { status: "verified", completed: 2 };
  });
  assert.equal((await recovered.reconcile("host", "a")).status, "verified");
  assert.equal((await recovered.run("host", "a", "listed", "low")).replay, true);
  assert.equal(starts, 1);
  assert.equal((await recovered.run("host", "b", "listed", "low")).status, "failed");
  assert.equal(starts, 2);
});

test("a probe never dispatches to a different host or after revocation", async t => {
  const { db, registry } = setup(t);
  let starts = 0;
  const runner = new ProbeLog(db, registry, async () => {
    starts++;
    return { status: "verified", completed: 2 };
  });
  await assert.rejects(runner.run("other", "a", "listed", "low"), /active host/);
  registry.revoke("host");
  await assert.rejects(runner.run("host", "a", "listed", "low"), /active host/);
  assert.equal(starts, 0);
});

test("an active probe loses its write permission when its host is revoked", async t => {
  const { db, registry } = setup(t);
  const actions: string[] = [];
  const runner = new ProbeLog(db, registry, async (_, model, effort, register, guard) => {
    guard!();
    register("synthetic-thread", "synthetic-marker");
    guard!();
    actions.push("first");
    registry.revoke("host");
    guard!();
    actions.push("second");
    return { status: "verified", completed: 2 };
  });
  const result = await runner.run("host", "a", "listed", "low");
  assert.deepEqual(actions, ["first"]);
  assert.equal(result.status, "unknown_delivery");
});
