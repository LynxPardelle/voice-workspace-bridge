import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { test } from "node:test";
import { probeExchange, reconcileExchange } from "../packages/runtimes/codex/probe.js";

type Message = Record<string, unknown>;
type Transcript = { id: string; status: string; itemsView: string; items: Message[] };
type Case = "ok" | "api" | "account" | "model" | "network" | "cwd" | "provider" | "answer"
  | "disconnect" | "approval" | "execution" | "abort" | "wrong-turn" | "wrong-thread"
  | "duplicate-turn" | "extra-turn" | "no-registration" | "reroute";

const cwd = resolve("synthetic-project");
const model = "example";
const effort = "low";

const mutations = ["thread/start", "thread/name/set", "turn/start", "turn/start"];
async function fixture(scenario: Case, controls: { revokeAt?: number; changeAt?: number; asyncCheck?: boolean } = {}) {
  let identityReads = 0;
  let assertions = 0;
  let canSend = false;
  const events: string[] = [];
  const calls: string[] = [];
  const sent: Message[] = [];
  const messages: Message[] = [];
  const transcript: Transcript[] = [];
  let registered = false;
  let marker = "";
  const threadId = randomUUID();
  const thread = { id: threadId, cwd, ephemeral: false, modelProvider: "openai", status: { type: "idle" } };
  const result = await probeExchange({
    send(message) {
      const method = String(message.method);
      const params = message.params as Message;
      const reply = (result: Message) => messages.push({ id: message.id, result });
      sent.push(message);
      calls.push(method);
      events.push(method);
      if (mutations.includes(method) && !canSend) throw new Error("Missing immediate guard");
      canSend = false;
      switch (method) {
        case "initialize": reply({}); break;
        case "initialized": break;
        case "account/read":
          identityReads++;
          reply({ account: {
            type: scenario === "api" ? "apiKey" : "chatgpt",
            email: scenario === "account" && transcript.length ? "changed@example.invalid" : "user@example.invalid",
            workspaceName: controls.changeAt === identityReads - 1 ? "other" : null, planType: "example",
          } });
          break;
        case "model/list":
          reply(params.cursor === null ? { data: [], nextCursor: "more" } : {
            data: [{ model, supportedReasoningEfforts: [{ reasoningEffort: effort }], hidden: scenario === "model" }],
            nextCursor: null,
          });
          break;
        case "thread/start":
          reply({
            thread, model: scenario === "provider" ? "unexpected" : model,
            reasoningEffort: effort, approvalPolicy: "on-request", approvalsReviewer: "user",
            sandbox: { type: "readOnly", networkAccess: scenario === "network" }, modelProvider: "openai",
          });
          break;
        case "thread/name/set": reply({}); break;
        case "turn/start": {
          if (!registered) throw new Error("Private reference missing");
          const id = scenario === "duplicate-turn" ? "same" : randomUUID();
          reply({ turn: { id, status: "inProgress" } });
          const turn = { id, status: "completed", itemsView: "full", items: [
            { type: "userMessage", content: params.input },
            { type: "agentMessage", phase: "final_answer", text: scenario === "answer" ? "other" : marker },
          ] };
          transcript.push(turn);
          if (scenario === "disconnect") return;
          if (scenario === "approval") messages.push({ method: "item/commandExecution/requestApproval", id: 55 });
          if (scenario === "execution") messages.push({ method: "item/started", params: { item: { type: "commandExecution" } } });
          if (scenario === "reroute") messages.push({ method: "model/rerouted", params: {} });
          messages.push({ method: "turn/completed", params: {
            threadId: scenario === "wrong-thread" ? "other" : threadId,
            turn: { id: scenario === "wrong-turn" ? "different" : id,
              status: scenario === "abort" ? "interrupted" : "completed" },
          } });
          break;
        }
        case "thread/read":
          reply({ thread: { ...thread, cwd: scenario === "cwd" ? resolve("unrelated") : cwd } });
          break;
        case "thread/turns/list":
          reply({ data: scenario === "extra-turn" ? [...transcript, transcript[0]] : transcript, nextCursor: null });
          break;
        default: throw new Error("Unexpected method");
      }
    },
    async next() {
      if (messages.length === 0) throw new Error("private server failure");
      return messages.shift();
    },
  }, cwd, model, effort, (actual, value) => {
    if (actual !== threadId || scenario === "no-registration") throw new Error("private registration error");
    registered = true;
    marker = value;
  }, () => {
    events.push("local-check");
    if (++assertions === controls.revokeAt) throw new Error("private revocation");
    if (controls.asyncCheck) return Promise.reject(new Error("private late rejection"));
    canSend = true;
    queueMicrotask(() => { canSend = false; });
  });

  const turns = sent.filter(m => m.method === "turn/start").map(m => m.params as Message);
  const safe = JSON.stringify(result);
  for (const secret of [threadId, marker, "example.invalid", "private ", "synthetic-project"]) {
    if (secret) assert.equal(safe.includes(secret), false);
  }
  assert.equal(sent.some(m => !m.method), false, "no answer sent to server-initiated requests");
  return { result, calls, turns, marker, threadId, transcript, assertions, events };
}

test("live probe protocol binds two fixed turns to one new thread, never repeating the marker", async () => {
  const { result, calls, turns, marker, threadId } = await fixture("ok");
  assert.deepEqual(result, { status: "verified", completed: 2 });
  assert.equal(calls.filter(m => m === "thread/start").length, 1);
  assert.equal(calls.filter(m => m === "thread/turns/list").length, 2);
  assert.equal(calls.includes("thread/resume"), false);
  assert.equal(turns.length, 2);
  for (const turn of turns) {
    assert.equal(turn.threadId, threadId);
    assert.equal(turn.model, model);
    assert.equal(turn.effort, effort);
    assert.equal(turn.serviceTierForTurn, "default");
    assert.deepEqual(turn.sandboxPolicy, { type: "readOnly", networkAccess: false });
  }
  assert.match(marker, /^VWB-[a-f0-9]{20}$/);
  assert.ok(JSON.stringify(turns[0]).includes(marker));
  assert.ok(!JSON.stringify(turns[1]).includes(marker));
});

test("unverified settings, API login or registration failure prevent live turns", async () => {
  for (const failure of ["api", "model", "network", "provider", "no-registration"] as const) {
    const { result, turns, calls } = await fixture(failure);
    assert.notEqual(result.status, "verified");
    assert.equal(turns.length, 0);
    if (failure === "api" || failure === "model") assert.equal(calls.includes("thread/start"), false);
  }
});

test("uncertain delivery, unexpected activity and failed identity checks stop without resending", async () => {
  for (const failure of ["disconnect", "execution", "approval", "wrong-turn", "wrong-thread", "extra-turn", "cwd", "reroute"] as const) {
    const { result, turns } = await fixture(failure);
    assert.equal(result.status, "unknown_delivery");
    assert.equal(turns.length, 1);
  }
  const reused = await fixture("duplicate-turn");
  assert.equal(reused.result.status, "unknown_delivery");
  assert.equal(reused.turns.length, 2);
});

test("a changed account, wrong answer or interrupted turn never continues the live probe", async () => {
  for (const failure of ["account", "answer", "abort"] as const) {
    const { result, turns } = await fixture(failure);
    assert.equal(result.status, "failed");
    assert.equal(turns.length, 1);
  }
});

type Evidence = {
  account: Message;
  thread: Message;
  history: { data: Transcript[]; nextCursor: string | null };
};

async function recheck(mutate?: (evidence: Evidence) => void) {
  const { threadId, marker, transcript } = await fixture("ok");
  const evidence: Evidence = {
    account: { type: "chatgpt", email: null, workspaceName: null, planType: "example" },
    thread: {
      id: threadId, name: "Another title", cwd, ephemeral: false, modelProvider: "openai", status: { type: "notLoaded" },
    },
    history: { data: transcript, nextCursor: null },
  };
  mutate?.(evidence);
  const sent: Message[] = [];
  const result = await reconcileExchange({
    send(message) { sent.push(message); },
    async next() {
      const { id, method } = sent.at(-1)!;
      switch (method) {
        case "initialize": return { id, result: {} };
        case "account/read": return { id, result: { account: evidence.account } };
        case "thread/read": return { id, result: { thread: evidence.thread } };
        case "thread/turns/list": return { id, result: evidence.history };
        default: throw new Error("Unexpected operation");
      }
    },
  }, cwd, threadId, marker);
  assert.ok(!JSON.stringify(sent).includes(marker));
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.ok(!JSON.stringify(result).includes(threadId));
  return { result, sent };
}

test("reconciliation only reads the two original completed turns and tolerates a renamed thread", async () => {
  const { result, sent } = await recheck();
  assert.deepEqual(result, { status: "verified", completed: 2, evidence: "content_only" });
  assert.deepEqual(sent.map(m => m.method),
    ["initialize", "initialized", "account/read", "thread/read", "thread/turns/list"]);
  assert.equal((sent[3].params as Message).includeTurns, false);
  assert.equal((sent[4].params as Message).itemsView, "full");
});

test("reconciliation never requests turns for a different folder, unavailable thread or API account", async () => {
  const changes: Array<(e: Evidence) => void> = [
    e => { e.thread.id = randomUUID(); },
    e => { e.thread.cwd = resolve("another"); },
    e => { e.thread.status = { type: "active" }; },
    e => { e.thread.ephemeral = true; },
    e => { e.account.type = "apiKey"; },
  ];
  for (const change of changes) {
    const { result, sent } = await recheck(change);
    assert.equal(result.status, "unknown_delivery");
    assert.equal(sent.some(m => m.method === "thread/turns/list"), false);
  }
});

test("reconciliation keeps conflicting, incomplete or unrelated evidence uncertain", async () => {
  const changes: Array<(e: Evidence) => void> = [
    e => { e.history.data[1].id = e.history.data[0].id; },
    e => { e.history.data[1].status = "interrupted"; },
    e => { e.history.data[1].itemsView = "summary"; },
    e => { e.history.data[0].items[1].text = "other"; },
    e => { e.history.data[1].items[1].phase = "commentary"; },
    e => { e.history.data[1].items[0].content = e.history.data[0].items[0].content; },
    e => { e.history.data[0].items.push({ type: "commandExecution" }); },
    e => { e.history.data[0].items.push(e.history.data[0].items[1]); },
    e => { e.history.data[0].items.reverse(); },
    e => { e.history.data.pop(); },
    e => { e.history.data.push(e.history.data[0]); },
    e => { e.history.nextCursor = "more"; },
  ];
  for (const change of changes) {
    const { result, sent } = await recheck(change);
    assert.equal(result.status, "unknown_delivery");
    assert.equal(sent.length, 5);
  }
});

test("each mutation follows a fresh identity read and a synchronous grant check", async () => {
  const { events, result, assertions } = await fixture("ok");
  assert.equal(result.status, "verified");
  assert.equal(assertions, 4);
  assert.deepEqual(events.filter(event => mutations.includes(event)), mutations);
  for (const [i, event] of events.entries()) {
    if (mutations.includes(event)) assert.deepEqual(events.slice(i - 2, i), ["account/read", "local-check"]);
  }
  const delayed = await fixture("ok", { asyncCheck: true });
  assert.equal(delayed.calls.includes("thread/start"), false);
  assert.equal(delayed.result.reason, "authorization_lost");
});

test("a revoked grant blocks the next write at each boundary without a retry", async () => {
  for (const revokeAt of [1, 2, 3, 4]) {
    const { result, calls, assertions } = await fixture("ok", { revokeAt });
    assert.deepEqual(calls.filter(method => mutations.includes(method)), mutations.slice(0, revokeAt - 1));
    assert.equal(assertions, revokeAt);
    assert.deepEqual(result, { status: "failed", completed: revokeAt === 4 ? 1 : 0, reason: "authorization_lost" });
  }
});

test("account changes abort before authorization and every remote mutation", async () => {
  for (const changeAt of [1, 2, 3, 4]) {
    const { result, calls, assertions } = await fixture("ok", { changeAt });
    assert.deepEqual(calls.filter(method => mutations.includes(method)), mutations.slice(0, changeAt - 1));
    assert.equal(assertions, changeAt - 1);
    assert.deepEqual(result, { status: "failed", completed: changeAt === 4 ? 1 : 0, reason: "account_changed" });
  }
});
