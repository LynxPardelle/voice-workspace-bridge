import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runRecordedExchange } from "../packages/runtimes/chatgpt/recorded.mjs";
import { runDesktopExchange } from "../packages/runtimes/chatgpt/exchange.mjs";
import { chatGPTMessages } from "../dist/packages/runtimes/chatgpt/index.js";
import { verifyDesktopReceipt } from "../dist/packages/runtimes/chatgpt/receipt.js";

const expected = { threadId: "example-chat", projectId: "example-project" };
const challenge = "ab".repeat(16);
const { prompt, followUp } = chatGPTMessages(challenge);
const target = { sourceConversationId: expected.threadId, sourceProjectId: expected.projectId };
const turn = (id, text, reply) => ({
  id, status: "completed", items: [
    { type: "userMessage", content: [{ type: "text", text }] },
    { type: "agentMessage", text: reply },
  ],
});
const first = turn("first", prompt, "LISTO");
const second = turn("second", followUp, "VWB-" + challenge);
const view = (...turns) => ({
  listing: { id: expected.threadId, projectId: expected.projectId, kind: "chatgpt", status: "idle" },
  thread: { id: expected.threadId, kind: "chatgpt", status: { type: "idle" }, preview: "sensitive" },
  turns,
});

async function run(views, overrides = {}) {
  const sent = [];
  const result = await runDesktopExchange({
    read: () => views.length === 1 ? views[0] : views.shift(),
    send: message => { sent.push(message); return true; },
    expected, prompt, followUp, wait: () => {}, attempts: 4, ...overrides,
  });
  return { sent, result };
}

test("polls through lag and busy states, returning a private verifiable receipt without previews", async () => {
  const active = view({ ...first, status: "inProgress", items: [first.items[0]] });
  active.thread.status.type = "active";
  const { sent, result } = await run([view(), view(), active, view(first), view(first), view(second, first)]);
  assert.deepEqual(sent, [prompt, followUp]);
  assert.equal(result.status, "complete");
  assert.ok(!JSON.stringify(result).includes("sensitive"));
  assert.equal(verifyDesktopReceipt(target, challenge, result.receipt).matched, true);
});

test("does not send observed turns again", async () => {
  const done = view(second, first);
  assert.deepEqual((await run([done])).sent, []);
  assert.deepEqual((await run([view(first), done])).sent, [followUp]);
  const busy = view({ ...second, status: "inProgress", items: [second.items[0]] }, first);
  busy.listing.status = "active";
  const lagged = await run([view(), busy, view(first), done]);
  assert.deepEqual(lagged.sent, [prompt]);
  assert.equal(lagged.result.status, "complete");
});

test("rejects wrong destination, active chat, prompt injection, tools and ambiguous replies", async () => {
  const wrong = view();
  wrong.listing.projectId = "other";
  const codex = view();
  codex.thread.kind = "codex";
  const busy = view();
  busy.listing.status = "active";
  const tools = structuredClone(first);
  tools.items.push({ type: "toolCall" });
  for (const snapshot of [wrong, codex, busy, view(second), view(tools), view(first, first),
    view(turn("unrelated", "other", "LISTO")), view(turn("bad", prompt, "LISTO."))]) {
    assert.deepEqual(await run([snapshot]), { sent: [], result: { status: "blocked" } });
  }
  for (const overrides of [{ prompt: prompt + " extra" }, { followUp: followUp + challenge }, { attempts: 99 }]) {
    assert.deepEqual(await run([view()], overrides), { sent: [], result: { status: "blocked" } });
  }
  assert.deepEqual(await run([view(), wrong]), { sent: [prompt], result: { status: "blocked" } });
});

test("uncertain acknowledgement or timeout never retries a send or leaks an exception", async () => {
  for (const send of [() => false, () => { throw new Error("sensitive"); }]) {
    let calls = 0;
    const { result } = await run([view()], { send: () => { calls++; return send(); } });
    assert.equal(calls, 1);
    assert.deepEqual(result, { status: "unknown_delivery" });
  }
  assert.deepEqual(await run([view()]), { sent: [prompt], result: { status: "unknown_delivery" } });
  assert.deepEqual(await run([view(), view(first)]),
    { sent: [prompt, followUp], result: { status: "unknown_delivery" } });
});

test("a lost acknowledgement survives process restart and fences a second challenge until readback", async t => {
  const dir = mkdtempSync(join(tmpdir(), "vwb-exchange-"));
  const path = join(dir, "private.sqlite");
  let db = new DatabaseSync(path);
  t.after(() => { db.close(); unlinkSync(path); rmdirSync(dir); });
  const sent = [];
  const params = {
    expected, prompt, followUp, attempts: 1, assertAuthorized: () => true,
    read: () => view(),
    send: message => { sent.push(message); return false; },
  };
  assert.equal((await runRecordedExchange(db, params)).status, "unknown_delivery");
  db.close();
  db = new DatabaseSync(path);
  const other = { ...params, ...chatGPTMessages("cd".repeat(16)) };
  for (const request of [params, { ...params, read: () => view(first) }, other]) {
    assert.equal((await runRecordedExchange(db, request)).status, "unknown_delivery");
  }
  const different = { ...params, expected: { ...expected, threadId: "different" } };
  assert.equal((await runRecordedExchange(db, different)).status, "blocked");
  assert.equal((await runRecordedExchange(db, { ...params, read: () => view(second, first) })).status, "complete");
  await runRecordedExchange(db, params);
  assert.deepEqual(sent, [prompt]);
  await runRecordedExchange(db, other);
  assert.deepEqual(sent, [prompt, other.prompt]);
  const rows = db.prepare("SELECT * FROM desktop_checks").all();
  assert.equal(rows.length, 2);
  for (const secret of [expected.threadId, expected.projectId, challenge, prompt]) {
    assert.ok(!JSON.stringify(rows).includes(secret));
  }
});

test("two concurrent clients never write twice, and revocation stops the next message", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const sent = [];
  let authorized = true;
  const params = {
    expected, prompt, followUp, attempts: 1, assertAuthorized: () => authorized,
    read: () => sent.length ? view(first) : view(),
    send: text => { sent.push(text); return true; },
  };
  const a = runRecordedExchange(db, params);
  const b = runRecordedExchange(db, params);
  await Promise.all([a, b]);
  assert.deepEqual(sent, [prompt, followUp]);
  const other = new DatabaseSync(":memory:");
  t.after(() => other.close());
  sent.length = 0;
  const result = await runRecordedExchange(other, {
    ...params, send: text => { sent.push(text); authorized = false; return true; },
  });
  assert.equal(result.status, "unknown_delivery");
  assert.deepEqual(sent, [prompt]);
  assert.equal((await runRecordedExchange(other, params)).status, "unknown_delivery");
  assert.deepEqual(sent, [prompt]);
});
