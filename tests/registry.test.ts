import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { emptyConfig, parseConfig } from "../packages/config/index.js";
import { Registry } from "../packages/config/registry.js";
import { catalog } from "../packages/core/resolve.js";

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return { db, registry: new Registry(db) };
}

function demo() {
  return parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8")));
}

test("init is idempotent, validates input and preserves an active registration", t => {
  const { db, registry } = setup(t);
  assert.throws(() => registry.config(), /init/);
  assert.throws(() => registry.init({ ...emptyConfig("a"), installationId: "" }), /Invalid config/);
  registry.init(emptyConfig("a"));
  const code = registry.pair("laptop");
  const reopened = new Registry(db);
  assert.deepEqual(reopened.init(demo()), emptyConfig("a"));
  reopened.enroll("laptop", code);
  const stored = registry.config();
  assert.deepEqual(stored.hosts, [{ id: "laptop", revoked: false }]);
  stored.hosts.length = 0;
  assert.equal(reopened.init(emptyConfig("b")).hosts.length, 1);
});

test("pairing codes are host-bound, replaced on reissue, stored as digests and used once", t => {
  const { db, registry } = setup(t);
  registry.init(emptyConfig("local"));
  assert.throws(() => registry.pair("bad id"), /Invalid config/);
  const now = 1000;
  const first = registry.pair("a", now);
  const code = registry.pair("a", now);
  assert.notEqual(first, code);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM vwb_pair").all()).includes(code), false);
  const other = registry.pair("b", now);
  assert.throws(() => registry.enroll("b", code, now), /Invalid or expired/);
  assert.throws(() => registry.enroll("a", first, now), /Invalid or expired/);
  assert.throws(() => registry.enroll("a", code, now - 1), /Invalid or expired/);
  assert.deepEqual(registry.config().hosts, []);
  registry.enroll("a", code, now + 299_999);
  assert.throws(() => registry.enroll("a", code, now + 299_999), /already/);
  assert.throws(() => registry.enroll("b", other, now + 300_000), /expired/);
  assert.throws(() => registry.pair("a"), /already/);
  assert.deepEqual(registry.config().hosts.map(h => h.id), ["a"]);
});

test("enrollment and consumption roll back together inside a parent transaction", t => {
  const { db, registry } = setup(t);
  registry.init(emptyConfig("local"));
  const code = registry.pair("a");
  db.exec("BEGIN IMMEDIATE");
  registry.enroll("a", code);
  db.exec("ROLLBACK");
  assert.deepEqual(registry.config().hosts, []);
  registry.enroll("a", code);
  assert.equal(registry.config().hosts.length, 1);
});

test("device association is idempotent and cannot overwrite another binding", t => {
  const { registry } = setup(t);
  registry.init(emptyConfig("local"));
  const device = { id: "kitchen", owner: "demo", channel: "alexa", allowedHosts: ["a"] };
  assert.throws(() => registry.bind(device), /Unknown host/);
  registry.enroll("a", registry.pair("a"));
  registry.bind(device);
  registry.bind(device);
  assert.throws(() => registry.bind({ ...device, owner: "other" }), /already bound/);
  assert.deepEqual(registry.config().devices, [device]);
  assert.throws(() => registry.revoke("missing"), /not registered/);
  registry.revoke("a");
  registry.revoke("a");
  assert.throws(() => registry.bind({ ...device, id: "hall" }), /revoked/);
  assert.throws(() => registry.pair("a"), /revoked/);
  assert.equal(registry.config().hosts[0].revoked, true);
});

test("updating profiles and preferences cannot change identity, grants or revocation", t => {
  const { registry } = setup(t);
  registry.init(demo());
  const change = registry.config();
  change.profiles[0].effort = "medium";
  change.preferences.research = "codex";
  delete change.devices[0].defaultTarget;
  registry.update(change);
  assert.deepEqual(registry.config(), change);
  assert.throws(() => registry.update({ ...change, installationId: "other" }), /Installation/);
  assert.throws(() => registry.update(emptyConfig("demo")), /mode/);
  const before = registry.config();
  before.devices[0].allowedHosts.push("host-b");
  assert.throws(() => registry.update(before), /Registration/);
  assert.throws(() => registry.update({ ...change, devices: [] }), /Registration/);
  registry.revoke("host-a");
  assert.throws(() => registry.update(change), /Registration/);
  assert.deepEqual(catalog(registry.config(), { ...change.devices[0], deviceId: change.devices[0].id }).targets, []);
});

test("a trusted local seed can register a blocked target without enabling live dispatch", t => {
  const { registry } = setup(t);
  const seed = parseConfig(JSON.parse(readFileSync("examples/local.json", "utf8")));
  const config = registry.init(seed);
  const device = config.devices[0];
  const entry = catalog(config, { ...device, deviceId: device.id }).targets[0];
  assert.equal(entry.dispatch, "blocked");
  assert.equal(entry.status, "unverified");
});
