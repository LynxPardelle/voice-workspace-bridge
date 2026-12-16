import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { z } from "zod";
import { configSchema, emptyConfig, parseConfig, type Config } from "../packages/config/index.js";
import { catalog, resolve } from "../packages/core/resolve.js";

const example = readFileSync("examples/demo.json", "utf8");
const code = { deviceId: "echo-a", channel: "cli", owner: "demo", product: "codex", target: "code-a" } as const;
const docs = { ...code, deviceId: "echo-b", product: "chatgpt", target: "consulta" } as const;

function demo(change?: (config: Config) => void) {
  const config = parseConfig(JSON.parse(example));
  change?.(config);
  return parseConfig(config);
}

test("the published schema matches the structural validator", () => {
  assert.deepEqual(JSON.parse(readFileSync("config.schema.json", "utf8")), z.toJSONSchema(configSchema));
});

test("local bootstrap is empty, explicitly scoped and closed to simulated dispatch", () => {
  const config = emptyConfig("local-demo");
  assert.equal(config.mode, "local");
  assert.equal(config.coverage, "registered_only");
  assert.equal(config.billing, "subscription_only");
  assert.deepEqual(config.hosts, []);
  assert.throws(() => resolve(config, code), /Device identity/);
  assert.throws(() => demo(c => { c.mode = "local"; }), /Incompatible/);
  assert.throws(() => parseConfig({ ...config, billing: "api" }), /Invalid config/);
  assert.throws(() => parseConfig({ ...config, version: 2 }), /Invalid config/);
});

test("reject unknown fields and invalid references without exposing submitted values", () => {
  assert.throws(() => parseConfig({ ...demo(), confidential: "private-example" }),
    (err: Error) => /^Invalid config/.test(err.message) && !/private-example|confidential/.test(err.message));
  assert.throws(() => demo(c => { c.hosts.push(c.hosts[0]); }), /Duplicate/);
  assert.throws(() => demo(c => { c.devices[0].allowedHosts.push("missing"); }), /Unknown host/);
  assert.throws(() => demo(c => { c.targets[2].hostId = "missing"; }), /Unknown host/);
  assert.throws(() => demo(c => { c.devices[0].defaultTarget = "ask-b"; }), /Invalid default/);
  assert.throws(() => demo(c => { c.targets[0].defaultProfile = "docs-b"; }), /Invalid default/);
  assert.throws(() => demo(c => { c.targets[0].adapter = "chatgpt-desktop"; }), /Incompatible/);
  assert.throws(() => demo(c => { c.profiles[0].skills.push("missing"); }), /Unknown skill/);
  assert.throws(() => demo(c => { c.profiles[1].apps[0].id = "drafting"; }), /Unknown app/);
  assert.throws(() => demo(c => { c.targets[0].capabilities.evidence = null; }), /evidence/);
});

test("only one registered execution route for a known source conversation", () => {
  assert.throws(() => demo(c => {
    c.targets.push({ ...c.targets[0], id: "duplicate", hostId: "host-b", defaultProfile: null });
  }), /Duplicate conversation/);
});

test("explicit product, authenticated channel, owner, device and host all constrain resolution", () => {
  const config = demo();
  assert.equal(resolve(config, { ...code, target: "  CÓDIGO  " }).profile.id, "dev-a");
  assert.equal(resolve(config, docs).profile.apps[0].accountRef, "example-files");
  for (const changes of [{ owner: "other" }, { deviceId: "unknown" }, { channel: "alexa" }]) {
    assert.throws(() => resolve(config, { ...code, ...changes }), /Device identity/);
  }
  assert.throws(() => resolve(config, { ...code, product: "chatgpt" }), /No matching/);
  assert.throws(() => resolve(config, { ...code, hostId: "host-b" }), /No matching/);
  assert.throws(() => resolve(config, { ...code, deviceId: "echo-b" }), /No matching/);
  assert.throws(() => resolve(config, { ...code, profile: "docs-b" }), /Select a profile/);
  assert.throws(() => resolve(config, { ...code, profile: "" }), /Select a profile/);
  assert.throws(() => resolve(demo(c => { c.hosts[0].revoked = true; }), code), /revoked/);
  assert.throws(() => resolve(demo(c => { c.targets[0].accountRef = null; }), code), /identity/);
});

test("ambiguous spoken names need clarification even when one host is preferred", () => {
  const config = demo(c => {
    c.devices[0].allowedHosts.push("host-b");
    c.targets.push({
      ...c.targets[0], id: "other", hostId: "host-b", defaultProfile: null, sourceConversationId: "different",
    });
  });
  const request = { ...code, target: "código" };
  assert.throws(() => resolve(config, request), /Ambiguous.*code-a, other/);
  assert.equal(resolve(config, { ...request, hostId: "host-a" }).target.id, "code-a");
});

test("a declared status cannot enable real dispatch, switch products or change billing", () => {
  const config = demo(c => { c.targets[0].adapter = "codex"; });
  assert.equal(catalog(config, code).targets[0].status, "unverified");
  assert.throws(() => resolve(config, code), /Live dispatch unavailable for codex/);
  assert.throws(() => resolve(config, { ...code, product: "chatgpt", target: "pending-chat" }),
    /Live dispatch unavailable for chatgpt/);
  for (const status of ["unsupported", "unverified", "partial"] as const) {
    assert.throws(() => resolve(demo(c => { c.targets[0].capabilities.status = status; }), code), /Capability/);
  }
});

test("model, effort, permissions and tool exclusivity cannot silently downgrade", () => {
  assert.throws(() => resolve(demo(c => { c.profiles[0].model = "other"; }), code), /Model/);
  assert.throws(() => resolve(demo(c => { c.profiles[0].effort = "other"; }), code), /Effort/);
  for (const action of ["read", "write", "network"] as const) {
    const config = demo(c => {
      c.targets[0].capabilities.permissions[action] = false;
      c.profiles[0].permissions[action] = true;
    });
    assert.throws(() => resolve(config, code), /Permission/);
  }
  assert.throws(() => resolve(demo(c => { c.targets[1].capabilities.selection = "preference"; }), docs),
    /Exclusive tools/);
  assert.throws(() => resolve(demo(c => {
    c.targets[1].capabilities.selection = "interface";
    c.profiles[1].exclusiveTools = false;
  }), docs), /interface/);
});

test("skill availability never supplies app access, account or scopes", () => {
  for (const [field, reason] of [
    ["installed", /Install/], ["enabled", /Enable/], ["connected", /Connect/], ["usable", /unavailable/],
  ] as const) {
    const config = demo(c => { c.targets[1].capabilities.tools[1][field] = false; });
    assert.throws(() => resolve(config, docs), reason);
  }
  assert.throws(() => resolve(demo(c => { c.targets[1].capabilities.tools[0].enabled = false; }), docs),
    /Enable.*skill/);
  assert.throws(() => resolve(demo(c => { c.targets[1].capabilities.tools[0].accountRef = "other"; }), docs),
    /Skill account/);
  assert.throws(() => resolve(demo(c => { c.profiles[1].apps[0].accountRef = "other"; }), docs), /account/);
  assert.throws(() => resolve(demo(c => { c.profiles[1].apps[0].scopes.push("files.write"); }), docs), /scope/);
});

test("catalog limits scope, omits source references and distinguishes declarations from dispatch", () => {
  const config = demo();
  const visible = catalog(config, docs);
  assert.equal(visible.coverage, "registered_only");
  assert.equal(visible.defaultTarget, "ask-b");
  assert.equal(visible.preferences.development, "codex");
  assert.deepEqual(visible.targets.map(t => t.id), ["ask-b"]);
  assert.equal(visible.targets[0].tools[1].connected, true);
  assert.doesNotMatch(JSON.stringify(visible), /demo-user|demo-b|project-b|chat-b|example-files|accountRef|evidence/);
  visible.targets[0].aliases.length = 0;
  assert.equal(resolve(config, docs).target.id, "ask-b");
  assert.equal(catalog(config, code).targets.find(t => t.id === "pending-chat")?.dispatch, "blocked");
  config.hosts[1].revoked = true;
  assert.equal(catalog(config, docs).defaultTarget, null);
  assert.deepEqual(catalog(config, docs).targets, []);
  assert.throws(() => catalog(config, { ...code, owner: "other" }), /Device identity/);
});
