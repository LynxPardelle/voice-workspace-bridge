import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function isolated(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "vwb-cli-"));
  t.after(() => {
    for (const name of readdirSync(home)) unlinkSync(join(home, name));
    rmdirSync(home);
  });
  const run = (command: string, input = "", exit = 0) => {
    const result = spawnSync(process.execPath, ["dist/apps/cli/index.js", ...command.split(" ")],
      { env: { ...process.env, VWB_HOME: home }, input, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, exit, result.stderr);
    return result.stdout.trim();
  };
  return run;
}

test("CLI accepts one Desktop report, rejects mismatches, oversize input and replay", t => {
  const run = isolated(t);
  run("init examples/local.json");
  const { challenge, prompt, followUp } = JSON.parse(run("chatgpt-begin desk test-chat"));
  const command = "desktop-check desk test-chat " + challenge;
  const turn = (id: string, text: string, reply: string) => ({
    id, status: "completed", items: [
      { type: "userMessage", content: [{ type: "text", text }] },
      { type: "agentMessage", text: reply },
    ],
  });
  const report = {
    listing: { id: "example-conversation", projectId: "example-project", kind: "chatgpt", status: "idle" },
    thread: { id: "example-conversation", kind: "chatgpt", status: { type: "idle" } },
    turns: [turn("second", followUp, "VWB-" + challenge), turn("first", prompt, "LISTO")],
  };
  const input = JSON.stringify(report);
  for (const bad of ["{", " ".repeat(64_001) + input, input.replace("example-project", "other")]) {
    assert.equal(run(command, bad, 1), "");
  }
  assert.deepEqual(JSON.parse(run(command, input)), {
    matched: true, evidence: "desktop-reported", status: "partial", turns: 2,
  });
  assert.equal(run(command, input, 1), "");
});

test("CLI reopens private state and separates registration, simulation and live checks", t => {
  const run = isolated(t);
  run("init demo");
  run("codex-probe host-a request model low", "", 1);
  const code = run("pair spare");
  run("enroll spare", code);
  run("enroll spare", code, 1);
  run("bind desk operator cli spare");
  assert.equal(JSON.parse(run("init demo")).devices, 3);
  run("init examples/local.json", "", 1);
  run("revoke spare");
  const job = JSON.parse(run("submit echo-a codex code-a fixed approval"));
  run("tick host-a");
  const [waiting] = JSON.parse(run("inbox echo-a"));
  assert.equal(waiting.id, job.id);
  run("decide echo-a " + job.id + " " + waiting.pending.id + " accept_once");
  run("tick");
  assert.equal(JSON.parse(run("status echo-a " + job.id)).phase, "completed");
  run("status echo-b " + job.id, "", 1);
  run("submit echo-a chatgpt pending-chat blocked", "", 1);
  assert.equal(JSON.parse(run("doctor")).hosts[2].revoked, true);
});
