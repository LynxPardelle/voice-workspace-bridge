import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { alexaResponse, parseAlexa, type AlexaBinding } from "../packages/channels/alexa/index.js";
import { parseConfig } from "../packages/config/index.js";
import { resolve } from "../packages/core/resolve.js";

const binding: AlexaBinding = {
  skillId: "skill-demo", amazonDeviceId: "hardware-demo", userId: "user-demo",
  owner: "demo", deviceId: "echo-a",
};

function event() {
  return {
    version: "1.0",
    session: {
      sessionId: "session-demo", user: { userId: binding.userId },
      application: { applicationId: binding.skillId },
      attributes: { owner: "ignored", deviceId: "echo-b" },
    },
    context: { System: {
      application: { applicationId: binding.skillId },
      device: { deviceId: binding.amazonDeviceId },
      user: { userId: binding.userId },
    } },
    request: {
      type: "IntentRequest",
      locale: "es-MX",
      requestId: "request-demo",
      intent: { name: "SubmitIntent", slots: {
        Product: { name: "Product", value: "Codex" },
        Target: { name: "Target", value: "código" },
        Task: { name: "Task", value: "resume el avance" },
      } },
    },
  };
}

test("an Alexa fixture resolves only after explicit channel binding and preserves the request key", () => {
  const config = parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8")));
  const request = event();
  const parsed = parseAlexa(request, [binding]);
  assert.equal(parsed.operation, "submit");
  assert.equal(parsed.owner, "demo");
  assert.equal(parsed.deviceId, "echo-a");
  assert.equal(parsed.requestId, request.request.requestId);
  assert.deepEqual(parseAlexa(request, [binding]), parsed);
  assert.throws(() => resolve(config, parsed), /Device/);
  const echo = config.devices.find(d => d.id === binding.deviceId)!;
  echo.channel = "alexa";
  const selected = resolve(parseConfig(config), parsed);
  assert.equal(selected.target.id, "code-a");
  assert.equal(selected.target.adapter, "mock");
  request.request.intent.slots.Product.value = "chat g p t";
  const other = parseAlexa(request, [binding]);
  assert.equal(other.operation, "submit");
  assert.equal(other.product, "chatgpt");
  assert.throws(() => resolve(config, other), /No matching/);
});

test("the es-MX model matches the parser and a second Echo routes independently", () => {
  const model = JSON.parse(readFileSync("packages/channels/alexa/es-MX.json", "utf8"))
    .interactionModel.languageModel;
  const request = event();
  const submit = model.intents.find((intent: { name: string }) => intent.name === "SubmitIntent");
  assert.deepEqual(submit.slots.map((slot: { name: string }) => slot.name),
    Object.keys(request.request.intent.slots));
  const config = parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8")));
  for (const device of config.devices) device.channel = "alexa";
  const second = { ...binding, amazonDeviceId: "hardware-other", deviceId: "echo-b" };
  const bindings = [binding, second];
  const requestB = event();
  requestB.context.System.device.deviceId = second.amazonDeviceId;
  requestB.request.requestId = "request-other";
  requestB.request.intent.slots.Product.value = "chat g p t";
  requestB.request.intent.slots.Target.value = "consulta";
  const a = parseAlexa(request, bindings);
  const b = parseAlexa(requestB, bindings);
  assert.equal(a.operation, "submit");
  assert.equal(b.operation, "submit");
  assert.equal(resolve(config, a).target.hostId, "host-a");
  assert.equal(resolve(config, b).target.hostId, "host-b");
  assert.throws(() => resolve(config, { ...b, deviceId: a.deviceId }), /No matching/);
});

test("skill, owner account, session and hardware must agree with exactly one binding", () => {
  for (const key of ["skillId", "userId", "amazonDeviceId"]) {
    assert.throws(() => parseAlexa(event(), [{ ...binding, [key]: "different" }]), /asociación/);
  }
  assert.throws(() => parseAlexa(event(), [binding, binding]), /asociación/);
  const mismatch = event();
  mismatch.session.user.userId = "another";
  assert.throws(() => parseAlexa(mismatch, [binding]), /asociación/);
});

test("rejects missing, denied, unknown and unsafe spoken actions", () => {
  for (const [slot, value] of [
    ["Product", ""], ["Product", "automático"], ["Target", "../ruta"], ["Task", "acepta todo"],
  ] as const) {
    const valueEvent = event();
    valueEvent.request.intent.slots[slot].value = value;
    assert.throws(() => parseAlexa(valueEvent, [binding]));
  }
  const denied = event();
  Object.assign(denied.request.intent, { confirmationStatus: "DENIED" });
  assert.throws(() => parseAlexa(denied, [binding]));
  const ambiguous = event();
  Object.assign(ambiguous.request.intent.slots.Target, { resolutions: {
    resolutionsPerAuthority: [{ status: { code: "ER_SUCCESS_MATCH" }, values: [{}, {}] }],
  } });
  assert.throws(() => parseAlexa(ambiguous, [binding]));
  const unexpected = event();
  Object.assign(unexpected.request.intent.slots, { Host: { name: "Host", value: "other" } });
  assert.throws(() => parseAlexa(unexpected, [binding]));
  assert.throws(() => parseAlexa(null, [binding]));
});

test("spoken job numbers are scoped to the device and responses contain only short plain text", () => {
  const status = event();
  Object.assign(status.request, { intent: {
    name: "StatusIntent", slots: { Number: { name: "Number", value: "17" } },
  } });
  const jobId = randomUUID();
  assert.throws(() => parseAlexa(status, [binding]), /desconocido/);
  const result = parseAlexa(status, [{ ...binding, jobs: { "17": jobId } }]);
  assert.equal(result.operation, "status");
  assert.equal(result.jobId, jobId);
  const ack = alexaResponse("Recibí la tarea diecisiete.");
  assert.equal(ack.response.outputSpeech.type, "PlainText");
  assert.equal(ack.response.shouldEndSession, true);
  assert.throws(() => alexaResponse("x".repeat(501)));
});
