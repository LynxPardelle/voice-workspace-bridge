import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { parseConfig, type Config } from "./index.js";

const lifetime = 5 * 60_000;
type Device = Config["devices"][number];

function timestamp(now: number) {
  if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - lifetime) {
    throw new Error("Invalid registration timestamp.");
  }
  return now;
}

function digest(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

function bindings(config: Config) {
  return new Map(config.devices.map(d => [d.id, {
    owner: d.owner, channel: d.channel, allowedHosts: [...d.allowedHosts].sort(),
  }]));
}

/** Local administrative registry. The caller owns the database connection. */
export class Registry {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec('CREATE TABLE IF NOT EXISTS vwb_config (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL) STRICT');
    db.exec('CREATE TABLE IF NOT EXISTS vwb_revision (target TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT');
    db.exec('CREATE TABLE IF NOT EXISTS vwb_pair (host_id TEXT PRIMARY KEY, digest TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT');
  }

  private transaction<T>(operation: () => T): T {
    // Savepoints also work when a coordinator operation owns the outer transaction.
    this.db.exec("SAVEPOINT vwb_registry");
    try {
      const result = operation();
      this.db.exec("RELEASE vwb_registry");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO vwb_registry; RELEASE vwb_registry");
      throw error;
    }
  }

  private read(): Config | undefined {
    const row = this.db.prepare("SELECT config FROM vwb_config WHERE id = 1").get();
    if (!row) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(row.config));
    } catch {
      throw new Error("Stored configuration is unreadable. Restore a valid backup.");
    }
    return parseConfig(parsed);
  }

  private save(config: Config) {
    const validated = parseConfig(config);
    this.db.prepare("UPDATE vwb_config SET config = ? WHERE id = 1").run(JSON.stringify(validated));
  }

  config(): Config {
    const config = this.read();
    if (!config) throw new Error("Configuration missing. Run init first.");
    return config;
  }

  init(config: Config): Config {
    return this.transaction(() => {
      const existing = this.read();
      if (existing) return existing;
      const validated = parseConfig(config);
      this.db.prepare("INSERT INTO vwb_config (id, config) VALUES (1, ?)").run(JSON.stringify(validated));
      return validated;
    });
  }

  revision(target: string) {
    return Number(this.db.prepare("SELECT version FROM vwb_revision WHERE target=?").get(target)?.version ?? 0);
  }

  update(config: Config): void {
    this.transaction(() => {
      const current = this.config();
      const next = parseConfig(config);
      if (current.installationId !== next.installationId || current.mode !== next.mode) {
        throw new Error("Installation and mode cannot be changed.");
      }
      const hosts = (c: Config) => new Map(c.hosts.map(h => [h.id, h.revoked]));
      if (!isDeepStrictEqual(hosts(current), hosts(next)) ||
          !isDeepStrictEqual(bindings(current), bindings(next))) {
        throw new Error("Registration changes require dedicated host or device operations.");
      }
      // A temporary switch and subsequent restore must not revive an old approval.
      for (const t of current.targets) {
        const profiles = (c: Config) => c.profiles.filter(p => p.targetId === t.id);
        if (!isDeepStrictEqual(t, next.targets.find(u => u.id === t.id)) ||
            !isDeepStrictEqual(profiles(current), profiles(next))) {
          this.db.prepare("INSERT INTO vwb_revision VALUES(?,1) ON CONFLICT(target) DO UPDATE SET version=version+1")
            .run(t.id);
        }
      }
      this.save(next);
    });
  }

  pair(hostId: string, now = Date.now()): string {
    return this.transaction(() => {
      const config = this.config();
      if (config.hosts.some(h => h.id === hostId)) {
        throw new Error("Host already registered or revoked. Choose a new host ID.");
      }
      parseConfig({ ...config, hosts: [...config.hosts, { id: hostId, revoked: false }] });
      const code = randomBytes(24).toString("base64url");
      this.db.prepare("DELETE FROM vwb_pair WHERE expires_at <= ?").run(timestamp(now));
      this.db.prepare(
        "INSERT OR REPLACE INTO vwb_pair (host_id, digest, issued_at, expires_at) VALUES (?, ?, ?, ?)",
      ).run(hostId, digest(code), now, now + lifetime);
      return code;
    });
  }

  enroll(hostId: string, code: string, now = Date.now()): void {
    this.transaction(() => {
      const config = this.config();
      if (config.hosts.some(h => h.id === hostId)) throw new Error("Host already registered or revoked.");
      const result = this.db.prepare(
        "DELETE FROM vwb_pair WHERE host_id = ? AND digest = ? AND issued_at <= ? AND expires_at > ?",
      ).run(hostId, digest(code), timestamp(now), now);
      if (result.changes !== 1) throw new Error("Invalid or expired pairing code. Pair this host again.");
      config.hosts.push({ id: hostId, revoked: false });
      this.save(config);
    });
  }

  revoke(hostId: string): void {
    this.transaction(() => {
      const config = this.config();
      const host = config.hosts.find(h => h.id === hostId);
      if (!host) throw new Error("Host is not registered.");
      host.revoked = true;
      this.save(config);
    });
  }

  bind(device: Device): void {
    this.transaction(() => {
      const config = this.config();
      const existing = config.devices.find(d => d.id === device.id);
      if (existing) {
        if (isDeepStrictEqual(existing, device)) return;
        throw new Error("Device already bound. Choose a different device ID.");
      }
      config.devices.push(device);
      const validated = parseConfig(config);
      if (validated.hosts.some(h => h.revoked && device.allowedHosts.includes(h.id))) {
        throw new Error("Cannot bind to a revoked host.");
      }
      this.save(validated);
    });
  }
}
