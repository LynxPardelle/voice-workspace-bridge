import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("CLI reopens private state and separates registration, simulation and live checks", t => {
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
  run("init demo");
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
