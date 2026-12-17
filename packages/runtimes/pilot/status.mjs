import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { ProbeLog } from "../../../dist/apps/worker/probes.js";
import { Registry } from "../../../dist/packages/config/registry.js";

const ttl = 15 * 60_000;
const id = z.string().regex(/^\S{1,256}$/u);
const state = z.enum(["idle", "active"]);
const observation = z.strictObject({
  home: z.string().min(1), device: id, target: id, observedAt: z.int().positive(),
  listing: z.strictObject({ id, projectId: id, kind: z.literal("chatgpt"), status: state }),
  thread: z.strictObject({
    id, projectId: id.optional(), kind: z.literal("chatgpt"), status: z.strictObject({ type: state }),
  }),
});

function open(home, readOnly) {
  if (!home) throw new Error("Missing installation");
  const path = join(home, "state.sqlite");
  if (!lstatSync(path).isFile()) throw new Error("Invalid local state");
  return new DatabaseSync(path, { readOnly });
}

function binding(registry, product, device, target, host) {
  const config = registry.config();
  const desk = config.devices.find(d => d.id === device && d.channel === "cli");
  const chat = product === "chatgpt" && config.targets.find(t => t.id === target);
  if (product === "chatgpt" && (!chat || chat.product !== product || chat.adapter !== "chatgpt-desktop" ||
      !chat.accountRef || !chat.workspaceRef || !chat.sourceConversationId || !chat.sourceProjectId ||
      (host !== undefined && host !== chat.hostId))) throw new Error("Invalid target");
  const local = chat ? chat.hostId : host;
  if (config.mode !== "local" || !desk?.allowedHosts.includes(local) ||
      !config.hosts.some(h => h.id === local && !h.revoked)) throw new Error("Unauthorized device");
  const digest = createHash("sha256").update(JSON.stringify([
    config.installationId, desk, local, product, chat, chat && registry.revision(target),
  ])).digest("hex");
  return { digest, desk, chat, installationId: config.installationId };
}

// Only a trusted local caller may provide the two projections. Never accept a transcript.
export function attestDesktop(input) {
  let db;
  try {
    const { home, device, target, observedAt, listing, thread } = observation.parse(input);
    const age = Date.now() - observedAt;
    if (age < 0 || age > ttl || listing.id !== thread.id || listing.status !== thread.status.type ||
        (thread.projectId !== undefined && thread.projectId !== listing.projectId)) return false;
    db = open(home, false);
    db.exec("BEGIN IMMEDIATE");
    const { digest, chat } = binding(new Registry(db), "chatgpt", device, target);
    if (listing.id !== chat.sourceConversationId || listing.projectId !== chat.sourceProjectId) return false;
    db.exec(`CREATE TABLE IF NOT EXISTS pilot_desktop (
      digest TEXT PRIMARY KEY, observed INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('idle','active'))
    ) STRICT`);
    const saved = db.prepare(`INSERT INTO pilot_desktop VALUES(?,?,?)
      ON CONFLICT(digest) DO UPDATE SET observed=excluded.observed,state=excluded.state
      WHERE excluded.observed > pilot_desktop.observed`).run(digest, observedAt, listing.status);
    db.exec("COMMIT");
    return saved.changes === 1;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

// The local inbox is distinct from pending questions in a provider's interface.
function pending(db, { desk, chat, installationId }) {
  const row = db.prepare(`SELECT 1 FROM jobs WHERE host = ?
    AND body->>'installationId' = ? AND body->>'channel' = ? AND body->>'owner' = ?
    AND body->>'deviceId' = ? AND body->>'product' = 'chatgpt' AND body->>'target' = ?
    AND (body->>'phase' IN ('attention', 'unknown_delivery') OR
       (body->>'phase' IN ('approval_required','input_required') AND body->>'$.pending.expiresAt' > ?))
    LIMIT 1`).get(chat.hostId, installationId, desk.channel, desk.owner, desk.id, chat.id, Date.now());
  return row ? "has_pending" : "none_pending";
}

export async function pilotStatus(input) {
  const result = await workerStatus(input);
  return typeof result === "string" ? result : result.status;
}

// Keep the original time and status from a single SQLite snapshot for the voice worker.
export async function workerStatus({ home, product, task, probeRequest, host, target, device } = {}) {
  let db;
  try {
    if (!host || !["codex", "chatgpt"].includes(product) || !["progress", "pending"].includes(task)) {
      return "unavailable";
    }
    db = open(home, product !== "codex");
    const registry = new Registry(db);
    if (product === "chatgpt") db.exec("BEGIN");
    const current = binding(registry, product, device, target, host);
    if (task === "pending") {
      // A Codex probe isn't a registered queue destination.
      return product === "chatgpt" ? pending(db, current) : "unavailable";
    }
    if (product === "codex") {
      if (typeof probeRequest !== "string" || !probeRequest) return "unavailable";
      const result = await new ProbeLog(db, registry).reconcile(host, probeRequest);
      return result.status === "verified" && result.completed === 2 && result.evidence === "content_only" &&
        current.digest === binding(registry, product, device, target, host).digest ? "codex_verified" : "unavailable";
    }
    const row = db.prepare("SELECT observed,state FROM pilot_desktop WHERE digest=?").get(current.digest);
    if (!row || !Number.isSafeInteger(row.observed) || !state.safeParse(row.state).success) return "unavailable";
    const age = Date.now() - row.observed;
    if (age < 0) return "unavailable";
    if (age > ttl) return "chatgpt_stale";
    return { status: `chatgpt_${row.state}`, observedAt: Math.floor(row.observed / 1000) };
  } catch {
    return "unavailable";
  } finally {
    db?.close();
  }
}
