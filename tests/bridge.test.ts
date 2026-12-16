import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { tick } from "../apps/worker/index.js";
import { parseConfig } from "../packages/config/index.js";
import type { Request } from "../packages/contracts/index.js";
import { Bridge } from "../packages/core/bridge.js";

const a: Request = {
  deviceId: "echo-a", owner: "demo", channel: "cli", product: "codex", target: "código",
  requestId: "request-alpha", sessionId: "session-alpha", text: "resume el avance",
};
const b: Request = {
  ...a, deviceId: "echo-b", product: "chatgpt", target: "consulta",
  requestId: "request-beta", sessionId: "session-beta", text: "resume los pendientes",
};
const host = "host-a";
const next = { ...a, requestId: "another" };

function setup(t: TestContext, file = false) {
  const dir = file ? mkdtempSync(join(tmpdir(), "vwb-test-")) : undefined;
  const path = dir ? join(dir, "test.sqlite") : ":memory:";
  let db = new DatabaseSync(path);
  let now = 1_000;
  const clock = () => now;
  const bridge = new Bridge(db, clock);
  t.after(() => {
    db.close();
    if (dir) {
      unlinkSync(path);
      rmdirSync(dir);
    }
  });
  bridge.registry.init(parseConfig(JSON.parse(readFileSync("examples/demo.json", "utf8"))));
  return {
    bridge,
    advance(ms: number) { now += ms; },
    receipts() { return db.prepare("SELECT COUNT(*) AS n FROM mock_receipts").get()!.n; },
    restart() {
      assert.ok(dir);
      db.close();
      db = new DatabaseSync(path);
      return new Bridge(db, clock);
    },
  };
}

test("two hosts survive a restart with independent claims and isolated results", t => {
  const { bridge, restart, receipts } = setup(t, true);
  const first = bridge.submit(a);
  const second = bridge.submit(b);
  assert.deepEqual(first.events.map(e => e.phase), ["received", "queued"]);
  assert.equal(first.profile, "dev-a");
  assert.equal(second.profile, "docs-b");
  const resumed = restart();
  const claimA = resumed.claim(host)!;
  const claimB = resumed.claim("host-b")!;
  assert.equal(claimA.jobId, first.id);
  assert.equal(claimB.jobId, second.id);
  assert.throws(() => resumed.accept({ ...claimA, token: claimB.token }), /Stale/);
  assert.throws(() => resumed.accept({ ...claimA, hostId: "host-b" }), /Stale/);
  resumed.accept(claimA);
  resumed.accept(claimB);
  assert.match(resumed.execute(claimB).result!.summary, /ask-b/);
  assert.match(resumed.execute(claimA).result!.summary, /code-a/);
  const reopened = restart();
  assert.deepEqual(reopened.status(a, first.id).events.map(e => e.phase),
    ["received", "queued", "dispatching", "running", "completed"]);
  assert.equal(reopened.submit(b).id, second.id);
  assert.equal(tick(reopened, "host-b"), undefined);
  assert.equal(receipts(), 2);
});

test("replays cannot change payload, observe worker credentials or execute twice", t => {
  const { bridge, receipts } = setup(t);
  const first = bridge.submit(a);
  const claim = bridge.claim(host)!;
  const duplicate = bridge.submit({ ...a, sessionId: "later-session" });
  assert.equal(duplicate.id, first.id);
  assert.equal(duplicate.phase, "dispatching");
  assert.throws(() => bridge.submit({ ...a, text: b.text }), /collision/);
  assert.throws(() => bridge.submit({ ...b, requestId: a.requestId }), /collision/);
  bridge.accept(claim);
  const running = bridge.status(a, first.id);
  assert.equal(running.phase, "running");
  const done = bridge.execute(claim);
  for (const snapshot of [first, duplicate, running, done]) {
    assert.ok(!("token" in snapshot) && !("binding" in snapshot));
    const json = JSON.stringify(snapshot);
    assert.ok(!json.includes(claim.token));
    assert.doesNotMatch(json, /request-alpha|session-alpha|resume el avance|demo-dev|project-a|thread-a/);
  }
  assert.throws(() => bridge.execute(claim), /Stale/);
  assert.equal(bridge.submit(a).phase, "completed");
  assert.equal(bridge.claim(host), undefined);
  assert.equal(receipts(), 1);
});

test("reject malformed identifiers, unsupported tasks and unverified live destinations", t => {
  const { bridge } = setup(t);
  assert.throws(() => bridge.submit({ ...a, requestId: "" }), /invalid/);
  assert.throws(() => bridge.submit({ ...a, sessionId: " " }), /invalid/);
  assert.throws(() => bridge.submit({ ...a, text: "otro encargo" }), /Unsupported/);
  assert.throws(() => bridge.submit({ ...a, product: "chatgpt", target: "pending-chat" }), /unavailable/);
  assert.equal(bridge.claim(host), undefined);
});

test("offline work waits for its assigned host, then expires without reassignment", t => {
  const { bridge, advance, receipts } = setup(t);
  assert.equal(bridge.online(host), false);
  assert.equal(tick(bridge, host), undefined);
  assert.equal(bridge.online(host), true);
  advance(15_000);
  assert.equal(bridge.online(host), false);
  const waiting = bridge.submit(a);
  advance(10_000);
  assert.equal(tick(bridge, "host-b"), undefined);
  assert.equal(bridge.status(a, waiting.id).phase, "queued");
  assert.equal(tick(bridge, host)?.id, waiting.id);
  const expired = bridge.submit(next);
  advance(900_000);
  assert.equal(tick(bridge, host), undefined);
  assert.equal(bridge.status(a, expired.id).phase, "expired");
  assert.equal(receipts(), 1);
});

test("only a matching decision releases a waiting turn, and continuation needs another worker tick", t => {
  const { bridge, restart, receipts } = setup(t, true);
  const first = bridge.submit({ ...a, scenario: "approval" });
  const second = bridge.submit(next);
  bridge.submit(b);
  const pending = tick(bridge, host)!;
  assert.equal(pending.phase, "approval_required");
  const p = pending.pending!;
  assert.equal(p.turnId, pending.turnId);
  assert.deepEqual(p.options, ["accept_once", "decline"]);
  const resumed = restart();
  assert.equal(resumed.inbox(a)[0].pending?.id, p.id);
  assert.deepEqual(resumed.inbox(b), []);
  assert.equal(tick(resumed, host), undefined);
  assert.equal(tick(resumed, "host-b")?.phase, "completed");
  for (const who of [b, { ...a, owner: "someone" }, { ...a, channel: "alexa" }]) {
    assert.throws(() => resumed.status(who, first.id), /Unknown job/);
    assert.throws(() => resumed.cancel(who, first.id), /Unknown job/);
    assert.throws(() => resumed.decide(who, first.id, p.id, "accept_once"), /Unknown job/);
  }
  assert.throws(() => resumed.decide(a, second.id, p.id, "accept_once"), /unavailable/);
  assert.throws(() => resumed.decide(a, first.id, p.id, "short"), /unavailable/);
  assert.throws(() => resumed.decide(a, first.id, "another", "accept_once"), /unavailable/);
  const accepted = resumed.decide(a, first.id, p.id, "accept_once");
  assert.equal(accepted.phase, "queued");
  assert.equal(accepted.result, undefined);
  assert.equal(receipts(), 1);
  assert.throws(() => resumed.decide(a, first.id, p.id, "accept_once"), /unavailable/);
  const done = tick(resumed, host)!;
  assert.equal(done.turnId, p.turnId);
  assert.equal(done.phase, "completed");
  assert.equal(tick(resumed, host)?.id, second.id);
  assert.equal(receipts(), 3);
});

test("rejected and expired approvals cannot be used for a later action", t => {
  const { bridge, advance, receipts } = setup(t);
  bridge.submit({ ...a, scenario: "approval" });
  const rejected = tick(bridge, host)!;
  assert.equal(bridge.decide(a, rejected.id, rejected.pending!.id, "decline").phase, "cancelled");
  bridge.submit({ ...next, scenario: "approval" });
  const pending = tick(bridge, host)!;
  assert.throws(() => bridge.decide(a, pending.id, rejected.pending!.id, "accept_once"), /unavailable/);
  advance(60_000);
  assert.throws(() => bridge.decide(a, pending.id, pending.pending!.id, "accept_once"), /expired/);
  assert.equal(bridge.status(a, pending.id).phase, "expired");
  assert.deepEqual(bridge.inbox(a), []);
  assert.equal(receipts(), 0);
});

test("questions accept only the offered answers and cancellation invalidates input", t => {
  const { bridge, receipts } = setup(t);
  bridge.submit({ ...a, scenario: "question" });
  const waiting = tick(bridge, host)!;
  assert.equal(waiting.phase, "input_required");
  assert.throws(() => bridge.decide(a, waiting.id, waiting.pending!.id, "accept_once"), /unavailable/);
  bridge.decide(a, waiting.id, waiting.pending!.id, "detail");
  assert.match(tick(bridge, host)!.result!.summary, /Incluye/);
  bridge.submit({ ...next, scenario: "question" });
  const cancelled = tick(bridge, host)!;
  assert.equal(bridge.cancel(a, cancelled.id).phase, "cancelled");
  assert.throws(() => bridge.decide(a, cancelled.id, cancelled.pending!.id, "short"), /unavailable/);
  assert.equal(receipts(), 1);
});

test("an uncertain delivery locks the host until the exact receipt is reconciled after restart", t => {
  const { bridge, restart, receipts } = setup(t, true);
  const request: Request = { ...a, scenario: "uncertain" };
  const job = bridge.submit(request);
  const second = bridge.submit(next);
  assert.equal(tick(bridge, host)?.phase, "unknown_delivery");
  const resumed = restart();
  assert.equal(resumed.submit(request).id, job.id);
  assert.equal(resumed.inbox(a)[0].phase, "unknown_delivery");
  assert.equal(tick(resumed, host), undefined);
  assert.throws(() => resumed.cancel(a, job.id), /Cannot/);
  assert.throws(() => resumed.reconcile(b, job.id), /Unknown job/);
  const recovered = resumed.reconcile(a, job.id);
  assert.equal(recovered.phase, "completed");
  assert.equal(recovered.result?.source, "mock");
  assert.equal(receipts(), 1);
  assert.throws(() => resumed.reconcile(a, job.id), /not uncertain/);
  assert.equal(tick(resumed, host)?.id, second.id);
});

test("expired claims cannot start or execute work beyond the lease or job deadline", t => {
  const { bridge, advance, receipts } = setup(t);
  const first = bridge.submit(a);
  const dispatch = bridge.claim(host)!;
  advance(30_000);
  assert.throws(() => bridge.accept(dispatch), /Stale/);
  assert.equal(bridge.status(a, first.id).phase, "unknown_delivery");
  assert.equal(bridge.reconcile(a, first.id).phase, "failed");
  const second = bridge.submit(next);
  advance(899_999);
  const running = bridge.claim(host)!;
  bridge.accept(running);
  advance(1);
  assert.throws(() => bridge.execute(running), /Stale/);
  assert.equal(bridge.reconcile(a, second.id).phase, "failed");
  assert.equal(receipts(), 0);
});

test("a changed binding blocks stale work and reconciliation frees the host without replay", t => {
  const { bridge, receipts } = setup(t);
  const first = bridge.submit(a);
  const claim = bridge.claim(host)!;
  bridge.accept(claim);
  const changed = bridge.registry.config();
  changed.profiles[0].effort = "medium";
  bridge.registry.update(changed);
  assert.throws(() => bridge.execute(claim), /Stale/);
  assert.equal(bridge.status(a, first.id).phase, "unknown_delivery");
  const second = bridge.submit(next);
  assert.equal(tick(bridge, host), undefined);
  assert.equal(bridge.reconcile(a, first.id).phase, "failed");
  assert.equal(tick(bridge, host)?.id, second.id);
  assert.equal(receipts(), 1);
});

test("failure, queued cancellation and revocation cannot be mistaken for success", t => {
  const { bridge, receipts } = setup(t);
  const cancelled = bridge.submit(a);
  assert.equal(bridge.cancel(a, cancelled.id).phase, "cancelled");
  bridge.submit({ ...next, scenario: "failure" });
  assert.equal(tick(bridge, host)?.phase, "failed");
  const blocked = bridge.submit({ ...a, requestId: "third", scenario: "approval" });
  const pending = tick(bridge, host)!.pending!;
  bridge.registry.revoke(host);
  assert.equal(bridge.online(host), false);
  assert.throws(() => bridge.claim(host), /revoked/);
  assert.throws(() => bridge.decide(a, blocked.id, pending.id, "accept_once"), /unavailable/);
  assert.equal(bridge.status(a, blocked.id).phase, "attention");
  assert.equal(bridge.cancel(a, blocked.id).phase, "cancelled");
  assert.equal(receipts(), 0);
});

test("restoring a changed profile cannot restore a pending approval", t => {
  const { bridge } = setup(t);
  const job = bridge.submit({ ...a, scenario: "approval" });
  const p = tick(bridge, host)!.pending!;
  const before = bridge.registry.config();
  const changed = structuredClone(before);
  changed.profiles[0].effort = "medium";
  bridge.registry.update(changed);
  bridge.registry.update(before);
  assert.throws(() => bridge.decide(a, job.id, p.id, "accept_once"), /unavailable/);
  assert.equal(bridge.status(a, job.id).phase, "attention");
});
