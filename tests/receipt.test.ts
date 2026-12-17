import assert from "node:assert/strict";
import { test } from "node:test";
import { chatGPTMessages } from "../packages/runtimes/chatgpt/index.js";
import { verifyDesktopReceipt } from "../packages/runtimes/chatgpt/receipt.js";

const target = { sourceProjectId: "example-project", sourceConversationId: "example-conversation" };
const challenge = "a1".repeat(16);
const { prompt, followUp } = chatGPTMessages(challenge);

function turn(id: string, request: string, reply: string) {
  return {
    id, status: "completed", error: null,
    items: [
      { type: "userMessage", content: [{ type: "text", text: request }] },
      { type: "agentMessage", text: reply },
    ] as const,
  };
}

function fixture() {
  const { sourceConversationId: id, sourceProjectId: projectId } = target;
  return {
    listing: { id, projectId, kind: "chatgpt", status: "idle", isUnread: false },
    thread: { id, kind: "chatgpt", status: { type: "idle" }, title: "Synthetic chat" },
    turns: [turn("second", followUp, "VWB-" + challenge), turn("first", prompt, "LISTO")],
  };
}

function reject(input: unknown) {
  assert.throws(() => verifyDesktopReceipt(target, challenge, input), {
    message: "Invalid Desktop receipt. Check the destination and latest two turns.",
  });
}

test("Desktop report verifies the exact two-turn exchange without returning private fields", () => {
  const input = fixture();
  assert.ok(prompt.includes("VWB-" + challenge));
  assert.ok(!followUp.includes(challenge));
  assert.deepEqual(verifyDesktopReceipt(target, challenge, input), {
    matched: true, evidence: "desktop-reported", status: "partial", turns: 2,
  });
  for (const invalid of ["", "no-secret-text", "../challenge", challenge + "0"]) {
    assert.throws(() => verifyDesktopReceipt(target, invalid, input), { message: "Invalid challenge." });
  }
  assert.throws(() => verifyDesktopReceipt(target, "b2".repeat(16), input), /Invalid Desktop receipt/);
});

test("Desktop report rejects mismatched, unbound, busy or non-ChatGPT destinations", () => {
  const input = fixture();
  for (const key of ["sourceProjectId", "sourceConversationId"]) {
    assert.throws(() => verifyDesktopReceipt({ ...target, [key]: null }, challenge, input), /Invalid Desktop receipt/);
  }
  for (const patch of [{ id: "another" }, { projectId: "another" }, { kind: "codex" }, { status: "active" }]) {
    reject({ ...input, listing: { ...input.listing, ...patch } });
  }
  for (const patch of [{ id: "another" }, { projectId: "another" }, { kind: "codex" }, { status: { type: "active" } }]) {
    reject({ ...input, thread: { ...input.thread, ...patch } });
  }
});

test("Desktop report rejects reordered, duplicate, incomplete or ambiguous turns and tools", () => {
  const input = fixture();
  const [second, first] = input.turns;
  const [user, agent] = second.items;
  for (const turns of [
    [first, second], [second], [second, first, first],
    [{ ...second, id: first.id }, first], [second, { ...first, status: "interrupted" }],
    [second, { ...first, error: "sensitive error" }],
    [{ ...second, items: [user] }, first], [{ ...second, items: [agent, user] }, first],
    [{ ...second, items: [user, agent, agent] }, first],
    [{ ...second, items: [user, { type: "toolCall" }, agent] }, first],
    [{ ...second, items: [{ ...user, content: [...user.content, ...user.content] }, agent] }, first],
  ]) reject({ ...input, turns });
  for (const invalid of [null, {}, [], "sensitive text"]) reject(invalid);
});

test("Desktop report rejects answer hints, extra text, missing markers and incorrect confirmations", () => {
  const input = fixture();
  const [second, first] = input.turns;
  for (const turns of [
    [second, turn("first", "other prompt", "LISTO")],
    [second, turn("first", prompt, "LISTO.")],
    [turn("second", followUp + challenge, "VWB-" + challenge), first],
    [turn("second", followUp, "VWB-" + challenge + " extra"), first],
    [turn("second", followUp, "VWB-" + "b2".repeat(16)), first],
  ]) reject({ ...input, turns });
});
