import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Registry } from "../config/registry.js";
import type { Claim, Decision, Identity, Job, Phase, Request } from "../contracts/index.js";
import { belongsTo } from "../contracts/index.js";
import { resolve } from "./resolve.js";
import * as mock from "../runtimes/mock/index.js";

const hash = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const terminal: Phase[] = ["completed", "expired", "failed", "cancelled"];
const locked: Phase[] = ["dispatching", "running", "unknown_delivery", "approval_required", "input_required"];
const inFlight = (job: Job) => job.phase === "dispatching" || job.phase === "running";
function transition(job: Job, phase: Phase, now: number, note: string) {
  job.phase = phase;
  job.events.push({ phase, at: now, note });
  if (!inFlight(job)) {
    delete job.leaseUntil;
    delete job.token;
  }
  if (phase !== "approval_required" && phase !== "input_required") delete job.pending;
}

function snapshot({ token, binding, ...visible }: Job) {
  return visible;
}

export class Bridge {
  readonly registry: Registry;
  constructor(private db: DatabaseSync, private clock = Date.now) {
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, dedup TEXT NOT NULL UNIQUE, payload TEXT NOT NULL,
        host TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS host_jobs ON jobs(host);
      CREATE TABLE IF NOT EXISTS spoken(
        scope TEXT, number INTEGER, job TEXT UNIQUE, PRIMARY KEY(scope, number)
      );
      CREATE TABLE IF NOT EXISTS heartbeats(host TEXT PRIMARY KEY, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mock_receipts(job TEXT PRIMARY KEY, turn TEXT UNIQUE, result TEXT);
    `);
    this.registry = new Registry(db);
  }

  private atomic<T>(fn: (now: number) => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn(this.clock());
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private save(job: Job) {
    this.db.prepare("UPDATE jobs SET body=? WHERE id=?").run(JSON.stringify(job), job.id);
  }
  private load(id: string, who?: Identity): Job {
    const row = this.db.prepare("SELECT body FROM jobs WHERE id=?").get(id);
    const job: Job | undefined = row && JSON.parse(String(row.body));
    if (!job || (who && !belongsTo(job, who))) throw new Error("Unknown job for this device");
    return job;
  }
  private matches(job: Job): boolean {
    const config = this.registry.config();
    try {
      const { target, profile } = resolve(config, job);
      return job.installationId === config.installationId && hash(target, profile, this.registry.revision(target.id)) === job.binding;
    } catch {
      return false;
    }
  }
  private refresh(job: Job, now: number) {
    if (terminal.includes(job.phase) || job.phase === "unknown_delivery") return job;
    const before = job.phase;
    if (inFlight(job)) {
      if (now >= job.leaseUntil! || !this.matches(job)) {
        transition(job, "unknown_delivery", now, "Lease lost or binding changed. Reconcile before any further action.");
      }
    } else if (now >= (job.pending?.expiresAt ?? job.expiresAt)) {
      transition(job, "expired", now, "Request expired");
    } else if (job.phase !== "attention" && !this.matches(job)) {
      transition(job, "attention", now, "Binding changed or host revoked. Cancel and review.");
    }
    if (job.phase !== before) this.save(job);
    return job;
  }
  private forHost(host: string, now: number) {
    return this.db.prepare("SELECT body FROM jobs WHERE host=? ORDER BY rowid").all(host)
      .map(r => this.refresh(JSON.parse(String(r.body)), now));
  }
  submit(request: Request) {
    return this.atomic(now => {
      const config = this.registry.config();
      const { channel, deviceId, owner, requestId, sessionId, product } = request;
      if (![sessionId, requestId].every(id => typeof id === "string" && /^\S{1,1024}$/u.test(id))) {
        throw new Error("Missing or invalid session/request ID");
      }
      const scenario = request.scenario ?? "summary";
      if (!["summary", "approval", "question", "failure", "uncertain"].includes(scenario)) {
        throw new Error("Invalid simulation scenario");
      }
      const task = request.text === "resume los pendientes" ? "pending" :
        request.text === "resume el avance" ? "progress" : null;
      if (!task) throw new Error("Unsupported task");
      const dedup = hash(config.installationId, channel, requestId);
      const payload = hash(deviceId, owner, product, request.target, request.profile, request.hostId, task, scenario);
      const prior = this.db.prepare("SELECT id,payload FROM jobs WHERE dedup=?").get(dedup);
      if (prior) {
        if (prior.payload !== payload) throw new Error("Request ID collision");
        return snapshot(this.refresh(this.load(String(prior.id), request), now));
      }
      const { target, profile } = resolve(config, request);
      const job: Job = {
        id: randomUUID(), adapter: "mock", channel, owner, deviceId, product, scenario, task,
        installationId: config.installationId, target: target.id, profile: profile.id,
        hostId: target.hostId, binding: hash(target, profile, this.registry.revision(target.id)),
        createdAt: now, expiresAt: now + 900_000, phase: "received", events: [],
      };
      if (channel === "alexa") {
        const scope = hash(channel, owner, deviceId);
        const max = this.db.prepare("SELECT MAX(number) AS n FROM spoken WHERE scope=?").get(scope);
        job.spokenNumber = Number(max?.n ?? 0) + 1;
        if (job.spokenNumber > 999999) throw new Error("No spoken numbers remaining");
        this.db.prepare("INSERT INTO spoken VALUES(?,?,?)").run(scope, job.spokenNumber, job.id);
      }
      transition(job, "received", now, "Accepted locally");
      transition(job, "queued", now, "Waiting for assigned host");
      this.db.prepare("INSERT INTO jobs VALUES(?,?,?,?,?)")
        .run(job.id, dedup, payload, job.hostId, JSON.stringify(job));
      return snapshot(job);
    });
  }
  spokenJobs(who: Identity): Record<string, string> {
    const scope = hash(who.channel, who.owner, who.deviceId);
    const rows = this.db.prepare("SELECT number,job FROM spoken WHERE scope=?").all(scope);
    return Object.fromEntries(rows.map(row => [String(row.number), String(row.job)]));
  }
  status(who: Identity, jobId: string) {
    return this.atomic(now => snapshot(this.refresh(this.load(jobId, who), now)));
  }
  inbox(who: Identity) {
    return this.atomic(now => this.db.prepare("SELECT body FROM jobs ORDER BY rowid").all()
      .map(r => JSON.parse(String(r.body)) as Job).filter(j => belongsTo(j, who))
      .map(j => this.refresh(j, now)).filter(j => j.pending || ["attention", "unknown_delivery"].includes(j.phase)).map(snapshot));
  }
  online(hostId: string) {
    const seen = this.db.prepare("SELECT seen FROM heartbeats WHERE host=?").get(hostId);
    return !!seen && this.clock() - Number(seen.seen) < 15_000 &&
      this.registry.config().hosts.some(h => h.id === hostId && !h.revoked);
  }

  claim(host: string): Claim | undefined {
    return this.atomic(now => {
      if (!this.registry.config().hosts.some(h => h.id === host && !h.revoked)) {
        throw new Error("Host missing or revoked");
      }
      this.db.prepare("INSERT OR REPLACE INTO heartbeats VALUES(?,?)").run(host, now);
      const jobs = this.forHost(host, now);
      // One desktop interface per host. Keep the lock even while awaiting input
      // or after losing the acknowledgement. Other hosts have independent locks.
      if (jobs.some(j => locked.includes(j.phase))) return;
      const job = jobs.find(j => j.phase === "queued");
      if (!job) return;
      job.token = randomUUID();
      job.leaseUntil = Math.min(job.expiresAt, now + 30_000);
      transition(job, "dispatching", now, "Worker claimed");
      this.save(job);
      return { jobId: job.id, token: job.token, hostId: host };
    });
  }

  private owned(claim: Claim, phase: Phase, now: number) {
    const job = this.load(claim.jobId);
    if (!job.token || job.token !== claim.token || job.hostId !== claim.hostId ||
        job.phase !== phase || job.leaseUntil! <= now || !this.matches(job)) {
      throw new Error("Stale claim or changed binding");
    }
    return job;
  }

  accept(claim: Claim) {
    return this.atomic(now => {
      const job = this.owned(claim, "dispatching", now);
      job.turnId ??= randomUUID();
      transition(job, "running", now, "Mock accepted the turn");
      this.save(job);
    });
  }

  execute(claim: Claim) {
    return this.atomic(now => {
      const job = this.owned(claim, "running", now);
      const pending = mock.prompt(job, now);
      if (pending) {
        job.pending = pending;
        transition(job, job.scenario === "approval" ? "approval_required" : "input_required", now, "Waiting for a decision");
      } else if (job.scenario === "failure") {
        transition(job, "failed", now, "Simulated failure before execution");
      } else {
        const summary = mock.simulate(job);
        this.db.prepare("INSERT INTO mock_receipts VALUES(?,?,?)").run(job.id, job.turnId!, summary);
        if (job.scenario === "uncertain") {
          transition(job, "unknown_delivery", now, "Simulated lost acknowledgement");
        } else {
          job.result = { summary, at: now, source: "mock" };
          transition(job, "completed", now, "Result persisted");
        }
      }
      this.save(job);
      return snapshot(job);
    });
  }

  reconcile(who: Identity, id: string) {
    return this.atomic(now => {
      const job = this.refresh(this.load(id, who), now);
      if (job.phase !== "unknown_delivery") throw new Error("Delivery is not uncertain");
      const receipt = job.turnId && this.db.prepare("SELECT result FROM mock_receipts WHERE job=? AND turn=?")
        .get(job.id, job.turnId);
      if (receipt) {
        job.result = { summary: String(receipt.result), source: "mock", at: now };
        transition(job, "completed", now, "Matched the exact mock receipt without resending");
      } else if (job.adapter === "mock") {
        // A local transaction covers ALL mock effects. Only this adapter can
        // prove non-execution from absence here. Never infer that for remote I/O.
        transition(job, "failed", now, "Local mock confirmed no effect. Submit a new ID if needed.");
      }
      this.save(job);
      return snapshot(job);
    });
  }

  decide(who: Identity, jobId: string, pendingId: string, decision: Decision) {
    return this.atomic(now => {
      const job = this.refresh(this.load(jobId, who), now);
      const p = job.pending;
      if (!p || p.id !== pendingId || p.turnId !== job.turnId || !p.options.includes(decision)) {
        throw new Error("Decision unavailable, invalid or expired");
      }
      job.decision = decision;
      transition(job, decision === "decline" ? "cancelled" : "queued", now,
        decision === "decline" ? "Mock acknowledged rejection" : "Decision recorded. Awaiting worker.");
      this.save(job);
      return snapshot(job);
    });
  }

  cancel(who: Identity, id: string) {
    return this.atomic(now => {
      const job = this.refresh(this.load(id, who), now);
      if (!["queued", "attention", "input_required", "approval_required"].includes(job.phase)) {
        throw new Error("Cannot confirm cancellation in this phase");
      }
      transition(job, "cancelled", now, "Local queue or waiting mock cancelled");
      this.save(job);
      return snapshot(job);
    });
  }
}
