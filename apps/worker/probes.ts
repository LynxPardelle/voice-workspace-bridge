import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { Registry } from "../../packages/config/registry.js";
import {
  runCodexProbe, reconcileCodexProbe, type ProbeResult,
} from "../../packages/runtimes/codex/probe.js";

function digest(...values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

// Explicit local operator only. These cannot be submitted from Alexa or imported profiles.
// The first durable write reserves the request BEFORE any external side effect.
export class ProbeLog {
  constructor(private db: DatabaseSync, private registry: Registry,
    private launch = runCodexProbe, private check = reconcileCodexProbe) {
    db.exec(`CREATE TABLE IF NOT EXISTS codex_probes (
      key TEXT PRIMARY KEY, host TEXT NOT NULL, binding TEXT NOT NULL,
      model TEXT NOT NULL, effort TEXT NOT NULL, started INTEGER NOT NULL,
      thread TEXT UNIQUE, marker TEXT, result TEXT NOT NULL, unresolved INTEGER NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS single_probe ON codex_probes(host) WHERE unresolved = 1;`);
  }

  private context(host: string, request: string) {
    const config = this.registry.config();
    const active = config.hosts.filter(h => !h.revoked);
    if (config.mode !== "local" || active.length !== 1 || active[0].id !== host) {
      throw new Error("This local probe requires one active host in a dedicated local installation.");
    }
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(request)) throw new Error("Invalid probe request ID.");
    const cwd = resolve(process.cwd());
    return { key: digest(config.installationId, request), binding: digest(host, cwd), cwd };
  }

  private save(key: string, result: ProbeResult) {
    this.db.prepare("UPDATE codex_probes SET result=?, unresolved=? WHERE key=? AND unresolved=1")
      .run(JSON.stringify(result), Number(result.status === "unknown_delivery"), key);
    return this.result(key);
  }

  private result(key: string): ProbeResult {
    const row = this.db.prepare("SELECT result FROM codex_probes WHERE key=?").get(key);
    if (!row) throw new Error("Unknown probe request.");
    return JSON.parse(String(row.result));
  }

  async run(host: string, request: string, model: string, effort: string) {
    const { key, binding, cwd } = this.context(host, request);
    if (![model, effort].every(v => /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(v))) {
      throw new Error("Select a listed model and effort.");
    }
    const pending: ProbeResult = { status: "unknown_delivery", completed: 0, reason: "awaiting_evidence" };
    const insert = this.db.prepare(`INSERT OR IGNORE INTO codex_probes
      (key,host,binding,model,effort,started,result,unresolved) VALUES(?,?,?,?,?,?,?,1)`)
      .run(key, host, binding, model, effort, Date.now(), JSON.stringify(pending));
    if (!insert.changes) {
      const saved = this.db.prepare("SELECT binding,model,effort FROM codex_probes WHERE key=?").get(key);
      if (!saved) throw new Error("Resolve the previous probe before starting another one.");
      if (saved.binding !== binding || saved.model !== model || saved.effort !== effort) {
        throw new Error("Probe request collision.");
      }
      return { ...this.result(key), replay: true };
    }
    const assertAuthorized = () => {
      const authorized = this.context(host, request);
      const held = this.db.prepare("SELECT unresolved FROM codex_probes WHERE key=? AND binding=?")
        .get(key, binding);
      if (authorized.key !== key || authorized.binding !== binding || held?.unresolved !== 1) {
        throw new Error("Probe no longer authorized.");
      }
    };
    let result = pending;
    try {
      result = await this.launch(cwd, model, effort, (thread, marker) => {
        assertAuthorized();
        const row = this.db.prepare("UPDATE codex_probes SET thread=?,marker=? WHERE key=? AND thread IS NULL")
          .run(thread, marker, key);
        if (!row.changes) throw new Error("Probe registration failed.");
      }, assertAuthorized);
    } catch { /* Keep uncertainty after a dropped connection. */ }
    return { ...this.save(key, result), replay: false };
  }

  async reconcile(host: string, request: string) {
    const { key, binding, cwd } = this.context(host, request);
    const row = this.db.prepare("SELECT binding,thread,marker FROM codex_probes WHERE key=?").get(key);
    if (!row || row.binding !== binding) throw new Error("No matching probe in this directory.");
    if (!row.thread || !row.marker) return this.result(key);
    const readback = await this.check(cwd, String(row.thread), String(row.marker));
    if (readback.status === "verified") this.save(key, readback);
    // A later incomplete read is never reported as a successful verification.
    return readback;
  }
}
