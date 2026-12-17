import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseConfig, type Config } from "../../config/index.js";
import { catalog, type Selection } from "../../core/resolve.js";

type Identity = Pick<Selection, "deviceId" | "owner" | "channel">;
const ttl = 10 * 60_000;
const report = { status: "unverified", evidence: "human-reported" } as const;

function binding(input: Config, identity: Identity, targetId: string, challenge: string, until: number) {
  const config = parseConfig(input);
  const visible = catalog(config, identity).targets.some(entry => entry.id === targetId);
  const target = config.targets.find(entry => entry.id === targetId);
  if (config.mode !== "local" || !visible || target?.product !== "chatgpt"
    || target.adapter !== "chatgpt-desktop") {
    throw new Error("Select the exact ID of an authorized local ChatGPT destination.");
  }
  const { accountRef, workspaceRef, sourceProjectId, sourceConversationId } = target;
  if (!accountRef || !workspaceRef || !sourceProjectId || !sourceConversationId) {
    throw new Error("Register the account, workspace, project and dedicated conversation first.");
  }
  return createHash("sha256").update(JSON.stringify([
    challenge, until, config.installationId, identity.channel, identity.owner, identity.deviceId,
    target.id, target.hostId, target.runtimeId, target.environment,
    accountRef, workspaceRef, sourceProjectId, sourceConversationId,
  ])).digest("hex");
}

// No user-provided text or destination reference goes into either prompt.
export function chatGPTMessages(challenge: string) {
  if (typeof challenge !== "string" || !/^[a-f0-9]{32}$/.test(challenge)) throw new Error("Invalid challenge.");
  return {
    prompt: "Prueba de continuidad. Sin herramientas ni memoria guardada, conserva solo para el siguiente mensaje de este chat el código VWB-" + challenge + ". Responde únicamente LISTO.",
    followUp: "Sin usar herramientas, responde solo con el código literal de la prueba de continuidad del mensaje anterior.",
  };
}

export function beginChatGPTCheck(stateDir: string, config: Config, identity: Identity, targetId: string) {
  const challenge = randomBytes(16).toString("hex");
  const until = Date.now() + ttl;
  const digest = binding(config, identity, targetId, challenge, until);
  try {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(stateDir, "chatgpt-" + challenge + ".json"),
      JSON.stringify({ digest, until }), { flag: "wx", mode: 0o600 });
  } catch {
    throw new Error("Cannot save the one-time challenge in the private state directory.");
  }
  return {
    ...report, challenge, expiresAt: new Date(until).toISOString(),
    ...chatGPTMessages(challenge),
  };
}

// The operator independently supplies the exact local ID after checking the chat in the UI.
export function finishChatGPTCheck(stateDir: string, config: Config, identity: Identity,
  attestedTargetId: string, challenge: string, answer: string) {
  const invalid = new Error("Challenge missing, expired or already used. Start a new check.");
  if (!/^[a-f0-9]{32}$/.test(challenge)) throw invalid;
  const file = join(stateDir, "chatgpt-" + challenge + ".json");
  let saved: { digest: string; until: number };
  try {
    saved = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw invalid;
  }
  const now = Date.now();
  if (!Number.isSafeInteger(saved?.until) || now >= saved.until || saved.until > now + ttl) {
    throw invalid;
  }
  if (saved.digest !== binding(config, identity, attestedTargetId, challenge, saved.until)
    || answer.trim() !== "VWB-" + challenge) {
    throw new Error("Destination or reply mismatch. Check the exact chat and code.");
  }
  try {
    // Only the caller that successfully removes the file may report a match.
    unlinkSync(file);
  } catch {
    throw invalid;
  }
  return { ...report, matched: true } as const;
}
