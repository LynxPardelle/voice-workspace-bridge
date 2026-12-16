import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { receive } from "../apps/relay/index.js";
import { tick } from "../apps/worker/index.js";
import type { AlexaBinding } from "../packages/channels/alexa/index.js";
import { parseConfig } from "../packages/config/index.js";
import { Bridge } from "../packages/core/bridge.js";

function fixture(t: TestContext) {
  const config = parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8")));
  const bindings: AlexaBinding[] = config.devices.map(device => {
    device.channel = "alexa";
    return {
      skillId: "demo-skill", userId: "demo-account", owner: device.owner,
      amazonDeviceId: "hardware-" + device.id, deviceId: device.id,
    };
  });
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let now = 100_000;
  const bridge = new Bridge(db, () => now);
  bridge.registry.init(config);
  return {
    bridge, a: bindings.find(b => b.deviceId === "echo-a")!,
    b: bindings.find(b => b.deviceId === "echo-b")!, bindings,
    advance(ms: number) { now += ms; },
  };
}

function envelope(device: AlexaBinding, requestId: string, intent: unknown) {
  const app = { application: { applicationId: device.skillId }, user: { userId: device.userId } };
  return {
    version: "1.0",
    session: { ...app, sessionId: "session-" + requestId },
    context: { System: { ...app, device: { deviceId: device.amazonDeviceId } } },
    request: { type: "IntentRequest", locale: "es-MX", requestId, intent },
  };
}

const submit = (product: string, target: string, task = "resume el avance") => ({
  name: "SubmitIntent",
  slots: {
    Product: { name: "Product", value: product },
    Target: { name: "Target", value: target },
    Task: { name: "Task", value: task },
  },
});
const status = { name: "StatusIntent", slots: { Number: { name: "Number", value: "17" } } };
const speech = (reply: ReturnType<typeof receive>) => reply.response.response.outputSpeech.text;

test("relay acknowledges two jobs before execution and reads independent summaries in new sessions", t => {
  const { bridge, a, b, bindings } = fixture(t);
  const first = envelope(a, "one", submit("codex", "código"));
  const second = envelope(b, "two", submit("chatgpt", "consulta", "resume los pendientes"));
  const acceptedA = receive(bridge, first, bindings);
  const acceptedB = receive(bridge, second, bindings);
  assert.notEqual(acceptedA.jobId, acceptedB.jobId);
  assert.equal(acceptedA.response.response.shouldEndSession, true);
  assert.doesNotMatch(speech(acceptedA), /Ficha|Simulación en/i);
  assert.equal(receive(bridge, first, bindings).jobId, acceptedA.jobId);
  a.jobs = { "17": acceptedA.jobId };
  b.jobs = { "17": acceptedB.jobId };
  const jobB = tick(bridge, "host-b");
  assert.equal(jobB?.id, acceptedB.jobId);
  assert.equal(jobB?.phase, "completed");
  assert.equal(jobB?.result?.source, "mock");
  assert.equal(speech(receive(bridge, envelope(b, "poll-b", status), bindings)), jobB?.result?.summary);
  assert.equal(speech(receive(bridge, envelope(a, "poll-a", status), bindings)), speech(acceptedA));
  const jobA = tick(bridge, "host-a");
  assert.equal(jobA?.id, acceptedA.jobId);
  assert.equal(jobA?.phase, "completed");
  assert.equal(speech(receive(bridge, envelope(a, "next", status), bindings)), jobA?.result?.summary);
  assert.notEqual(jobA?.result?.summary, jobB?.result?.summary);
  assert.equal(receive(bridge, first, bindings).jobId, acceptedA.jobId);
  assert.equal(tick(bridge, "host-a"), undefined);
  assert.equal(tick(bridge, "host-b"), undefined);
});

test("a misbound spoken number cannot expose another device's result", t => {
  const { bridge, a, b, bindings } = fixture(t);
  const accepted = receive(bridge, envelope(a, "one", submit("codex", "código")), bindings);
  tick(bridge, "host-a");
  b.jobs = { "17": accepted.jobId };
  assert.throws(() => receive(bridge, envelope(b, "read", status), bindings), /Unknown job/);
  const wrongOwner = { ...a, owner: "other", jobs: b.jobs };
  assert.throws(() => receive(bridge, envelope(a, "read", status), [wrongOwner]), /Unknown job/);
  assert.throws(() => receive(bridge, envelope(a, "read", status), bindings), /desconocido/);
});

test("the relay rejects cross-host, unsupported and conflicting submissions without scheduling extras", t => {
  const { bridge, a, b, bindings } = fixture(t);
  const send = (device: AlexaBinding, id: string, intent: unknown) =>
    receive(bridge, envelope(device, id, intent), bindings);
  assert.throws(() => send(a, "other", submit("chatgpt", "consulta")), /No matching/);
  assert.throws(() => send(a, "live", submit("chatgpt", "chat pendiente")), /Live dispatch/);
  const accepted = send(a, "same", submit("codex", "código"));
  assert.throws(() => send(b, "same", submit("chatgpt", "consulta")), /collision/);
  assert.throws(() => send(a, "same", submit("codex", "código", "resume los pendientes")), /collision/);
  assert.equal(tick(bridge, "host-a")?.id, accepted.jobId);
  assert.equal(tick(bridge, "host-a"), undefined);
  assert.equal(tick(bridge, "host-b"), undefined);
});

test("a delayed worker never executes an expired Alexa request, even on retransmission", t => {
  const { bridge, a, bindings, advance } = fixture(t);
  const request = envelope(a, "one", submit("codex", "código"));
  const { jobId } = receive(bridge, request, bindings);
  a.jobs = { "17": jobId };
  advance(16 * 60_000);
  assert.equal(tick(bridge, "host-a"), undefined);
  const late = receive(bridge, envelope(a, "read", status), bindings);
  assert.equal(late.jobId, jobId);
  assert.equal(bridge.status({ ...a, channel: "alexa" }, jobId).phase, "expired");
  assert.equal(receive(bridge, request, bindings).jobId, jobId);
  assert.equal(tick(bridge, "host-a"), undefined);
});

test("spoken numbers are assigned durably per device without caller mappings", t => {
  const { bridge, a, b, bindings } = fixture(t);
  const read = { name: "StatusIntent", slots: { Number: { name: "Number", value: "1" } } };
  for (const [device, product, target] of [[a, "codex", "código"], [b, "chatgpt", "consulta"]] as const) {
    const accepted = receive(bridge, envelope(device, device.deviceId, submit(product, target)), bindings);
    assert.match(speech(accepted), /1, en espera/);
    assert.equal(receive(bridge, envelope(device, "status", read), bindings).jobId, accepted.jobId);
  }
});
