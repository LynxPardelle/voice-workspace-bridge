import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { Bridge } from "../../packages/core/bridge.js";
import { catalog, resolve as select } from "../../packages/core/resolve.js";
import { emptyConfig, parseConfig, type Product } from "../../packages/config/index.js";
import type { Decision, Request } from "../../packages/contracts/index.js";
import { inspectCodex, verifyCodexThread } from "../../packages/runtimes/codex/index.js";
import { beginChatGPTCheck, finishChatGPTCheck } from "../../packages/runtimes/chatgpt/index.js";
import { tick } from "../worker/index.js";

const [cmd, ...args] = process.argv.slice(2);
const home = resolve(process.env.VWB_HOME || ".vwb");
const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));
function arg(i: number) {
  if (!args[i]) throw new Error("Falta un argumento. Consulta help.");
  return args[i];
}
function input() {
  if (process.stdin.isTTY) throw new Error("Envía el valor por entrada estándar. Consulta README.");
  return readFileSync(0, "utf8").trim();
}
function fromFile(path: string) {
  let text: unknown;
  try { text = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/u, "")); }
  catch { throw new Error("Revisa el archivo JSON y su codificación UTF-8."); }
  return parseConfig(text);
}
function help() {
  console.log(`Voice Workspace Bridge · local
  init [demo|FILE] | validate FILE | export FILE | apply FILE
  doctor [codex] | codex-check (JSON por stdin)
  chatgpt-begin DEVICE TARGET | chatgpt-check DEVICE TARGET CHALLENGE (respuesta por stdin)
  pair HOST | enroll HOST (código por stdin) | revoke HOST
  bind DEVICE OWNER CHANNEL HOST[,HOST...] | catalog DEVICE
  submit DEVICE chatgpt|codex TARGET REQUEST [summary|question|approval|failure|uncertain] [PROFILE]
  tick [HOST] | start [HOST] | status DEVICE JOB | inbox DEVICE
  decide DEVICE JOB PENDING accept_once|decline|short|detail
  reconcile DEVICE JOB | cancel DEVICE JOB
Los trabajos de esta versión solo se ejecutan con el simulador. Parada con Ctrl+C.`);
}

async function run() {
  if (!cmd || cmd === "help" || cmd === "--help") return help();
  if (cmd === "validate") return show({ valid: true, mode: fromFile(arg(0)).mode });
  if (cmd === "codex-check") {
    let query;
    try { query = JSON.parse(input()); } catch { throw new Error("Envía JSON con threadId y marker por stdin."); }
    if (typeof query?.threadId !== "string" || typeof query?.marker !== "string") throw new Error("Revisa threadId y marker.");
    const result = await verifyCodexThread(process.cwd(), query.threadId, query.marker);
    if (!result.verified) process.exitCode = 2;
    return show(result);
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(home, "state.sqlite"));
  try {
    const bridge = new Bridge(db);
    const registry = bridge.registry;
    if (cmd === "init") {
      const seed = args[0] === "demo" ? fromFile("examples/demo.json") :
        args[0] ? fromFile(arg(0)) : emptyConfig(randomUUID());
      const actual = registry.init(seed);
      if (args[0] && (seed.installationId !== actual.installationId || seed.mode !== actual.mode)) {
        throw new Error("Ya hay otra instalación. Se conservó sin cambios. Elige otro VWB_HOME.");
      }
      return show({ mode: actual.mode, hosts: actual.hosts.length, devices: actual.devices.length,
        next: "doctor", existingDataPreserved: true });
    }
    const config = registry.config();
    const identity = () => {
      // Local administrator console only. Never trust a device name from voice as authentication.
      const binding = config.devices.find(d => d.id === arg(0) && d.channel === "cli");
      if (!binding) throw new Error("Vincula un dispositivo del canal cli.");
      return { channel: binding.channel, deviceId: binding.id, owner: binding.owner };
    };
    switch (cmd) {
      case "export":
        if (!arg(0).endsWith(".local.json")) throw new Error("Usa un archivo privado con sufijo .local.json.");
        writeFileSync(arg(0), JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        return show({ exported: true });
      case "apply":
        registry.update(fromFile(arg(0)));
        return show({ updated: true });
      case "pair": return console.log(registry.pair(arg(0)));
      case "enroll": registry.enroll(arg(0), input()); return show({ enrolled: true });
      case "revoke": registry.revoke(arg(0)); return show({ revoked: true });
      case "bind":
        registry.bind({ id: arg(0), owner: arg(1), channel: arg(2), allowedHosts: arg(3).split(",") });
        return show({ bound: true });
      case "catalog": return show(catalog(config, identity()));
      case "chatgpt-begin": return show(beginChatGPTCheck(home, config, identity(), arg(1)));
      case "chatgpt-check": return show(finishChatGPTCheck(home, config, identity(), arg(1), arg(2), input()));
      case "doctor": {
        const targets = config.targets.map(t => {
          const device = config.devices.find(d => d.allowedHosts.includes(t.hostId));
          let next = "Simulación disponible";
          if (!device) next = "Vincula un dispositivo a este host.";
          else try {
            select(config, { channel: device.channel, owner: device.owner, deviceId: device.id,
              product: t.product, target: t.id, hostId: t.hostId });
          } catch (error) { next = (error as Error).message; }
          return { target: t.id, adapter: t.adapter, next };
        });
        const diagnostic = {
          mode: config.mode, node: process.version, coverage: config.coverage, preferences: config.preferences,
          billing: "Sin cliente de inferencia API. Verifica la cuota y los créditos en la cuenta elegida.",
          chatgpt: "Sin envío automático. Registra el destino y usa chatgpt-begin para una prueba manual.",
          codex: "Usa doctor codex para consultar el catálogo local y codex-check para un hilo de prueba.",
          hosts: config.hosts.map(h => ({ ...h, recentHeartbeat: bridge.online(h.id) })),
          targets, next: !config.hosts.length ? "pair HOST" : !config.devices.length ? "bind DEVICE OWNER cli HOST" :
            !targets.length ? "Exporta la configuración y registra los destinos." : "catalog DEVICE",
        };
        if (args[0] === "codex") {
          const probe = await inspectCodex(process.cwd());
          return show({ ...diagnostic, probe, next: probe.auth !== "chatgpt" ? "Verifica codex login status y el método de acceso." :
            "Comprueba las cuentas en el destino y usa codex-check. El catálogo no garantiza autorización." });
        }
        return show(diagnostic);
      }
      case "submit":
        return show(bridge.submit({ ...identity(), sessionId: "local", requestId: arg(3),
          product: arg(1) as Product, target: arg(2), scenario: args[4] as Request["scenario"],
          profile: args[5], text: "resume el avance" }));
      case "status": return show(bridge.status(identity(), arg(1)));
      case "inbox": return show(bridge.inbox(identity()));
      case "decide": return show(bridge.decide(identity(), arg(1), arg(2), arg(3) as Decision));
      case "reconcile": return show(bridge.reconcile(identity(), arg(1)));
      case "cancel": return show(bridge.cancel(identity(), arg(1)));
      case "tick":
      case "start": {
        let stop = false;
        const shutdown = () => { stop = true; };
        process.once("SIGTERM", shutdown);
        process.once("SIGINT", shutdown);
        if (cmd === "start") console.log("Trabajador local · " + config.mode + " · sin transporte remoto · Ctrl+C para salir");
        do {
          const hosts = registry.config().hosts.filter(h => !h.revoked && (!args[0] || args[0] === h.id));
          if (!hosts.length) throw new Error("Registra un host activo con pair y enroll.");
          for (const h of hosts) {
            const job = tick(bridge, h.id);
            if (job) show({ id: job.id, phase: job.phase, source: "mock" });
          }
          if (cmd === "tick") return;
          await sleep(1000);
        } while (!stop);
        return;
      }
      default: throw new Error("Comando desconocido. Consulta help.");
    }
  } finally { db.close(); }
}

run().catch(error => {
  const safe = error instanceof Error && !("code" in error) && error.constructor === Error;
  console.error(safe ? error.message : "Error local. Revisa permisos, argumentos y estado de VWB_HOME.");
  process.exitCode = 1;
});
