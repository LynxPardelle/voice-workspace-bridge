import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Independent CLI processes, one fresh database, deterministic worker cycles.
const root = resolve(import.meta.dirname, "..");
const home = mkdtempSync(join(tmpdir(), "vwb-demo-"));
const state = join(home, "state.sqlite");

function cli(...args) {
  const run = spawnSync(process.execPath, ["dist/apps/cli/index.js", ...args], {
    cwd: root, env: { VWB_HOME: home }, encoding: "utf8", windowsHide: true, timeout: 15_000,
  });
  if (run.status !== 0) {
    throw new Error("Falló la operación " + args[0] + ". Compila el proyecto y revisa la configuración de ejemplo.");
  }
  return JSON.parse(run.stdout);
}

function verifyReceipts(jobs) {
  const db = new DatabaseSync(state, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, jobs.length);
    const receipts = db.prepare("SELECT job, turn, result FROM mock_receipts").all();
    assert.equal(receipts.length, jobs.length);
    for (const job of jobs) {
      assert.equal(job.phase, "completed");
      assert.equal(job.result.source, "mock");
      const receipt = receipts.find(row => row.job === job.id);
      assert.equal(receipt?.turn, job.turnId);
      assert.equal(receipt?.result, job.result.summary);
    }
  } finally {
    db.close();
  }
}

try {
  assert.equal(cli("init", "demo").mode, "demo");
  const requestA = ["submit", "echo-a", "codex", "code-a", "prueba-001"];
  const requestB = ["submit", "echo-b", "chatgpt", "ask-b", "prueba-002", "approval"];
  const a = cli(...requestA);
  const b = cli(...requestB);
  assert.deepEqual([a.hostId, b.hostId], ["host-a", "host-b"]);
  assert.deepEqual([a.adapter, b.adapter], ["mock", "mock"]);
  assert.equal(cli("tick", a.hostId).phase, "completed");
  assert.equal(cli("tick", b.hostId).phase, "approval_required");
  const first = cli("status", "echo-a", a.id);
  assert.equal(first.phase, "completed");
  assert.deepEqual(cli("inbox", "echo-a"), []);
  console.log("1. El host A completó la tarea de Codex simulado mientras B esperaba una decisión.");

  const [waiting] = cli("inbox", "echo-b");
  assert.equal(waiting.id, b.id);
  assert.equal(waiting.adapter, "mock");
  assert.equal(waiting.pending.turnId, waiting.turnId);
  assert.equal(waiting.pending.action, "Simular la lectura de una ficha ficticia");
  assert.equal(cli("decide", "echo-b", b.id, waiting.pending.id, "accept_once").phase, "queued");
  assert.equal(cli("tick", b.hostId).phase, "completed");
  const second = cli("status", "echo-b", b.id);
  assert.equal(second.turnId, waiting.turnId);
  assert.deepEqual(cli("inbox", "echo-b"), []);
  console.log("2. El host B reanudó el mismo turno de ChatGPT simulado tras una aprobación de prueba.");

  assert.deepEqual(cli(...requestA), first);
  assert.deepEqual(cli(...requestB), second);
  verifyReceipts([first, second]);
  console.log("3. Repetir ambas solicitudes dejó dos trabajos y dos recibos.");

  const lost = cli("submit", "echo-a", "codex", "code-a", "prueba-003", "uncertain");
  assert.equal(cli("tick", lost.hostId).phase, "unknown_delivery");
  const recovered = cli("reconcile", "echo-a", lost.id);
  verifyReceipts([first, second, recovered]);
  console.log("4. Se recuperó la entrega incierta sin reenviar el encargo.");
} finally {
  // Remove only the demo database and its SQLite sidecars inside our own temporary directory.
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    try { unlinkSync(state + suffix); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  rmdirSync(home);
}
console.log("Demo local completada. Se eliminó el estado temporal.");
