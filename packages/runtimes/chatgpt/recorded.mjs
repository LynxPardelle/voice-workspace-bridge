import { createHash } from "node:crypto";
import { runDesktopExchange } from "./exchange.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Trusted local client only. All writers for a Desktop installation must share
// this private SQLite database. Read-only reconciliation may race an active client.
// A generation that lost the reservation can never make another external call.
export async function runRecordedExchange(db, options) {
  const { expected, prompt, followUp, send, assertAuthorized } = options;
  if (typeof assertAuthorized !== "function" || typeof send !== "function" ||
      !expected || typeof prompt !== "string" || typeof followUp !== "string" ||
      db.isTransaction) return { status: "blocked" };
  const key = hash(prompt);
  const binding = hash([expected.projectId, expected.threadId, followUp]);
  db.exec(`CREATE TABLE IF NOT EXISTS desktop_checks (
    request TEXT PRIMARY KEY, binding TEXT NOT NULL, started INTEGER NOT NULL,
    pending INTEGER NOT NULL CHECK (pending IN (0,1))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS one_desktop_writer ON desktop_checks(pending) WHERE pending = 1;`);
  const find = () => db.prepare("SELECT binding, pending FROM desktop_checks WHERE request=?").get(key);
  const previous = find();
  if (previous && previous.binding !== binding) return { status: "blocked" };
  let owner = false;
  const result = await runDesktopExchange({
    ...options,
    read() {
      if (assertAuthorized() !== true) throw new Error("Access denied");
      return options.read();
    },
    send(text) {
      // A known request can only be reconciled. Record intent durably before dispatch.
      if (previous || db.isTransaction || assertAuthorized() !== true) return false;
      if (!owner) {
        owner = db.prepare("INSERT OR IGNORE INTO desktop_checks VALUES(?,?,?,1)")
          .run(key, binding, Date.now()).changes === 1;
      }
      if (!owner || find()?.pending !== 1) return false;
      return send(text);
    },
  });
  if (result.status === "complete") {
    db.prepare("INSERT OR IGNORE INTO desktop_checks VALUES(?,?,?,0)").run(key, binding, Date.now());
    db.prepare("UPDATE desktop_checks SET pending=0 WHERE request=? AND binding=?").run(key, binding);
    if (find()?.binding !== binding) return { status: "blocked" };
    return result;
  }
  // A missing/changed view cannot establish that an earlier send was dropped.
  if (owner || previous?.pending) return { status: "unknown_delivery" };
  return result;
}
