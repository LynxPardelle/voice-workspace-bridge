import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const skill = read("../infra/skill/skill.json");
const interaction = read("../infra/skill/interactionModels/custom/es-MX.json");
const model = interaction.interactionModel.languageModel;
const local = read("../packages/channels/alexa/es-MX.json").interactionModel.languageModel;
const intents = new Map(model.intents.map(intent => [intent.name, intent]));
const builtins = ["AMAZON.HelpIntent", "AMAZON.StopIntent", "AMAZON.CancelIntent", "AMAZON.FallbackIntent"];
const checks = {
  HealthIntent: ["estado del puente", "comprueba la conexión"],
  CodexIntent: ["estado de código", "estado de codex"],
  ChatIntent: ["estado de consulta", "estado de chat g p t"],
};

test("development skill has one unbound endpoint, one locale and a native launch phrase", () => {
  const { manifest } = skill;
  assert.equal(manifest.manifestVersion, "1.0");
  assert.deepEqual(manifest.apis, { custom: { endpoint: { uri: "__LAMBDA_ARN__" }, interfaces: [] } });
  assert.equal(manifest.permissions, undefined);
  assert.equal(manifest.accountLinking, undefined);
  const info = manifest.publishingInformation;
  assert.deepEqual(Object.keys(info.locales), ["es-MX"]);
  assert.deepEqual(info.distributionCountries, ["MX"]);
  assert.equal(info.isAvailableWorldwide, false);
  assert.equal(model.invocationName, "puente de trabajo");
  const [launch, ...examples] = info.locales["es-MX"].examplePhrases;
  assert.equal(launch, "Alexa, abre " + model.invocationName);
  for (const phrase of examples) {
    assert.ok(phrase.includes(model.invocationName));
    assert.ok(intents.get("HealthIntent").samples.some(sample => phrase.endsWith(" " + sample)));
  }
});

test("only known intents exist and health checks have unique slot-free utterances", () => {
  assert.equal(intents.size, model.intents.length);
  const expected = [...builtins, ...Object.keys(checks), "SubmitIntent", "StatusIntent"];
  assert.deepEqual([...intents.keys()].sort(), expected.sort());
  for (const name of builtins) assert.deepEqual(intents.get(name), { name, samples: [] });
  for (const [name, required] of Object.entries(checks)) {
    const intent = intents.get(name);
    assert.deepEqual(intent.slots ?? [], []);
    for (const sample of required) assert.ok(intent.samples.includes(sample));
  }
  const seen = new Set();
  for (const intent of model.intents) {
    const slots = (intent.slots ?? []).map(slot => slot.name).sort();
    for (const sample of intent.samples) {
      const normalized = sample.normalize("NFC").toLocaleLowerCase("es-MX").trim().replace(/\s+/gu, " ");
      assert.ok(!seen.has(normalized));
      seen.add(normalized);
      const references = [...sample.matchAll(/\{([A-Za-z]+)\}/g)].map(match => match[1]);
      assert.deepEqual(references.sort(), slots);
      assert.match(sample.replace(/\{[A-Za-z]+\}/g, "dato"), /^[\p{Ll} ]+$/u);
    }
  }
});

test("submission and numeric status slots match the local model and permit no dictation", () => {
  assert.deepEqual(model.types, local.types);
  for (const name of ["SubmitIntent", "StatusIntent"]) {
    assert.deepEqual(intents.get(name), local.intents.find(intent => intent.name === name));
  }
  assert.deepEqual(intents.get("StatusIntent").slots, [{ name: "Number", type: "AMAZON.NUMBER" }]);
  assert.deepEqual(intents.get("SubmitIntent").slots.map(slot => slot.type),
    ["ProductName", "TargetName", "TaskName"]);
  const terms = model.types.map(type => type.values.flatMap(({ name }) =>
    [name.value, ...(name.synonyms ?? [])]));
  assert.deepEqual(terms, [
    ["codex", "chat g p t", "chatgpt"], ["código", "consulta"], ["resume los pendientes", "resume el avance"],
  ]);
});

test("skill package contains no provisioned identifiers, links or machine-specific references", () => {
  const data = JSON.stringify([skill, interaction]);
  assert.doesNotMatch(data, /arn:|amzn1\.|https?:|@|[a-z]:\\\\|\/(?:users|home)\/|\d{12}/iu);
  assert.doesNotMatch(data, /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/iu);
  assert.doesNotMatch(data, /"[^"]*(?:token|password|secret|deviceId|userId|threadId|projectId)"\s*:/iu);
});
