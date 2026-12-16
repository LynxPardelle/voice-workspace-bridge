import assert from "node:assert/strict";
import { mkdtempDisposableSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../packages/config/index.js";
import { beginChatGPTCheck, finishChatGPTCheck } from "../packages/runtimes/chatgpt/index.js";

const identity = { deviceId: "desk", owner: "operator", channel: "cli" };
const target = "test-chat";
function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "vwb-manual-"));
  t.after(() => dir.remove());
  const config = parseConfig(JSON.parse(readFileSync("examples/local.json", "utf8")));
  return { state: dir.path, config };
}

test("manual ChatGPT exchange is one-time and remains unverified without retaining content", t => {
  const { state, config } = fixture(t);
  const check = beginChatGPTCheck(state, config, identity, target);
  const answer = "VWB-" + check.challenge;
  assert.ok(check.prompt.includes(answer));
  assert.ok(!check.followUp.includes(check.challenge));
  assert.ok(!JSON.stringify(check).includes("example-account"));
  const saved = JSON.parse(readFileSync(join(state, readdirSync(state)[0]!), "utf8"));
  assert.deepEqual(Object.keys(saved).sort(), ["digest", "until"]);
  assert.match(saved.digest, /^[a-f0-9]{64}$/);
  const finish = (reply: string) => finishChatGPTCheck(state, config, identity, target, check.challenge, reply);
  assert.throws(() => finish(answer + " extra"), /mismatch/);
  assert.deepEqual(finish(answer + "\n"), { matched: true, status: "unverified", evidence: "human-reported" });
  assert.deepEqual(readdirSync(state), []);
  assert.throws(() => finish(answer), /already used/);
});

test("manual ChatGPT challenge binds the full registered destination and authorized device", t => {
  const { state, config } = fixture(t);
  const { challenge } = beginChatGPTCheck(state, config, identity, target);
  const finish = (id = target, who = identity) =>
    finishChatGPTCheck(state, config, who, id, challenge, "VWB-" + challenge);
  const registered = config.targets[0]!;
  config.targets.push({ ...registered, id: "other", sourceConversationId: "other-chat" });
  config.devices.push({ ...config.devices[0]!, id: "another" });
  assert.throws(() => finish("other"), /mismatch/);
  assert.throws(() => finish(target, { ...identity, deviceId: "another" }), /mismatch/);
  registered.accountRef = "changed";
  assert.throws(() => finish(), /mismatch/);
  config.hosts[0]!.revoked = true;
  assert.throws(() => finish(), /authorized/);
});

test("manual ChatGPT check rejects mock, incomplete, invalid identity and alias-only requests", t => {
  const { state, config } = fixture(t);
  assert.throws(() => beginChatGPTCheck(state, config, { ...identity, owner: "someone" }, target), /identity/);
  assert.throws(() => beginChatGPTCheck(state, config, identity, "prueba manual"), /exact ID/);
  config.targets[0]!.sourceProjectId = null;
  assert.throws(() => beginChatGPTCheck(state, config, identity, target), /Register/);
  const demo = parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8")));
  const echo = { channel: "cli", owner: "demo", deviceId: "echo-b" };
  assert.throws(() => beginChatGPTCheck(state, demo, echo, "ask-b"), /authorized/);
  assert.deepEqual(readdirSync(state), []);
});

test("manual ChatGPT check enforces expiration and never accepts paths as challenges", t => {
  const { state, config } = fixture(t);
  const check = beginChatGPTCheck(state, config, identity, target);
  const finish = (code: string) => finishChatGPTCheck(state, config, identity, target, code, "VWB-" + code);
  assert.throws(() => finish("../example"), /missing/);
  t.mock.method(Date, "now", () => Date.parse(check.expiresAt));
  assert.throws(() => finish(check.challenge), /expired/);
});
