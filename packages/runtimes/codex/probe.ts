import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve, toNamespacedPath } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

type Fields = Record<string, unknown>;
type Register = (id: string, marker: string) => void;
export type ProbeResult = {
  status: "verified" | "unknown_delivery" | "failed";
  completed: number;
  reason?: string;
  evidence?: "content_only";
};

interface Wire {
  send(message: Fields): void;
  next(): Promise<unknown>;
}
const object = z.record(z.string(), z.unknown());
const slug = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}$/i);
const id = z.string().min(1);
const account = z.object({
  type: z.literal("chatgpt"), email: z.string().nullable(),
  workspaceName: z.string().nullable(), planType: z.string(),
});
const page = z.object({
  data: z.array(z.object({
    hidden: z.boolean(), model: z.string(),
    supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
  })),
  nextCursor: z.string().nullable(),
});
const thread = z.object({
  id: z.uuid(), cwd: z.string(), ephemeral: z.literal(false),
  modelProvider: z.literal("openai"), status: z.object({ type: z.string() }),
});
const allowed = z.enum(["userMessage", "agentMessage", "reasoning"]);
const history = z.object({
  nextCursor: z.null(),
  data: z.array(z.object({
    id, status: z.literal("completed"), itemsView: z.literal("full"),
    items: z.array(z.object({ type: allowed }).passthrough()),
  })),
});
const sameDir = (cwd: string, path: string) => isAbsolute(path)
  && relative(toNamespacedPath(cwd), toNamespacedPath(path)) === "";

// Exactly one request in flight. Server-initiated requests get no approval.
function protocol(wire: Wire) {
  let seq = 0;
  const read = async () => {
    const message = object.parse(await wire.next());
    if (message.method !== undefined) {
      if (message.id != null || message.method === "model/rerouted") throw new Error();
      if (message.method === "item/started" || message.method === "item/completed") {
        allowed.parse(object.parse(object.parse(message.params).item).type);
      }
    }
    return message;
  };
  return {
    async call(method: string, params: Fields) {
      wire.send({ id: ++seq, method, params });
      for (;;) {
        const message = await read();
        if (message.method === "turn/completed") throw new Error();
        if (message.method !== undefined) continue;
        if (message.id !== seq || message.error) throw new Error();
        return object.parse(message.result);
      }
    },
    async completion(threadId: string, turnId: string) {
      for (;;) {
        const message = await read();
        if (!message.method) throw new Error();
        if (message.method !== "turn/completed") continue;
        const params = object.parse(message.params);
        const turn = object.parse(params.turn);
        if (params.threadId !== threadId || turn.id !== turnId) throw new Error();
        return z.enum(["completed", "failed", "interrupted"]).parse(turn.status);
      }
    },
  };
}

function fixedPrompts(marker: string) {
  return [
    "Prueba de continuidad. Sin herramientas ni archivos, responde únicamente con esta clave literal, sin formato: " + marker,
    "Sin herramientas ni archivos, devuelve únicamente la clave literal de mi mensaje anterior, sin formato.",
  ];
}

type Rpc = ReturnType<typeof protocol>;
async function initialize(rpc: Rpc, wire: Wire) {
  await rpc.call("initialize", {
    clientInfo: { name: "voice_workspace_bridge_probe", title: "Voice Workspace Bridge", version: "0.2.0" },
  });
  wire.send({ method: "initialized", params: {} });
}

async function verifyReadback(rpc: Rpc, threadId: string, marker: string, expectedIds?: string[]) {
  const prompts = fixedPrompts(marker);
  const result = history.parse(await rpc.call("thread/turns/list", {
    threadId, sortDirection: "asc", limit: 3, itemsView: "full",
  }));
  if (result.data.length !== (expectedIds?.length ?? prompts.length)) throw new Error();
  const seen = new Set<string>();
  for (const [i, turn] of result.data.entries()) {
    if (seen.has(turn.id) || (expectedIds && turn.id !== expectedIds[i])) throw new Error();
    seen.add(turn.id);
    const messages = turn.items.filter(item => item.type !== "reasoning");
    const [input, answer] = messages;
    if (messages.length !== 2 || input.type !== "userMessage" || answer.type !== "agentMessage") {
      throw new Error();
    }
    const content = z.array(z.object({ type: z.literal("text"), text: z.string() })).length(1)
      .parse(input.content);
    if (content[0].text !== prompts[i]) throw new Error();
    if (typeof answer.text !== "string" || answer.text.trim() !== marker
        || (answer.phase != null && answer.phase !== "final_answer")) return false;
  }
  return true;
}

// Recovery must never resume or change the original thread, even with malformed evidence.
export async function reconcileExchange(wire: Wire, cwd: string, threadId: string, marker: string): Promise<ProbeResult> {
  let reason = "invalid_private_reference";
  try {
    z.uuid().parse(threadId);
    z.string().regex(/^VWB-[0-9a-f]{20}$/).parse(marker);
    const rpc = protocol(wire);
    reason = "initialization";
    await initialize(rpc, wire);
    reason = "chatgpt_auth_required";
    account.parse((await rpc.call("account/read", { refreshToken: false })).account);
    reason = "thread_readback";
    const info = thread.parse((await rpc.call("thread/read", { threadId, includeTurns: false })).thread);
    if (info.id !== threadId || !sameDir(cwd, info.cwd)
        || !["idle", "notLoaded"].includes(info.status.type)) throw new Error();
    reason = "turn_readback";
    if (!await verifyReadback(rpc, threadId, marker)) throw new Error();
    return { status: "verified", completed: 2, evidence: "content_only" };
  } catch {
    return { status: "unknown_delivery", completed: 0, reason };
  }
}

// A synthetic wire exercises this identical state machine in CI without launching Codex.
export async function probeExchange(wire: Wire, cwd: string, model: string, effort: string,
  onThread: Register, assertAuthorized: () => void = () => {}): Promise<ProbeResult> {
  const rpc = protocol(wire);
  let completed = 0;
  let uncertain = false;
  let reason = "initialization";
  try {
    slug.parse(model);
    slug.parse(effort);
    await initialize(rpc, wire);
    const identity = async () => account.parse((await rpc.call("account/read", { refreshToken: false })).account);
    reason = "chatgpt_auth_required";
    const initial = await identity();
    const write = async (method: "thread/start" | "thread/name/set" | "turn/start", stage: string, params: Fields) => {
      reason = "account_changed";
      if (JSON.stringify(initial) !== JSON.stringify(await identity())) throw new Error();
      // Check the local grant after the final account read, in the same tick as wire.send.
      reason = "authorization_lost";
      const grant: unknown = assertAuthorized();
      if (grant !== undefined) {
        if (grant instanceof Promise) void grant.catch(() => {});
        throw new Error(); // Assertions must either return void synchronously or throw.
      }
      reason = stage;
      uncertain = true;
      return rpc.call(method, params);
    };
    reason = "unsupported_model_or_effort";
    let cursor: string | null = null;
    let supported = false;
    for (let i = 0; i < 10; ++i) {
      const models = page.parse(await rpc.call("model/list", { includeHidden: false, limit: 20, cursor }));
      supported = models.data.some(m => !m.hidden && m.model === model
        && m.supportedReasoningEfforts.some(e => e.reasoningEffort === effort));
      if (supported || !models.nextCursor) break;
      cursor = models.nextCursor;
    }
    if (!supported) throw new Error();

    const marker = "VWB-" + randomBytes(10).toString("hex");
    const prompts = fixedPrompts(marker);
    const policy = { approvalPolicy: "on-request", approvalsReviewer: "user" };
    const opened = await write("thread/start", "thread_start", {
      cwd, model, modelProvider: "openai", ephemeral: false, sandbox: "read-only", ...policy,
      config: { model_reasoning_effort: effort, web_search: "disabled" },
      developerInstructions: "This continuity test requires text only. Never use tools, files, apps or external memory.",
    });
    const fresh = thread.parse(opened.thread);
    if (!sameDir(cwd, fresh.cwd)) throw new Error();
    reason = "save_private_reference";
    await onThread(fresh.id, marker);
    uncertain = false;
    reason = "effective_settings";
    const sandbox = object.parse(opened.sandbox);
    if (opened.model !== model || opened.modelProvider !== "openai" || opened.reasoningEffort !== effort
        || opened.approvalPolicy !== policy.approvalPolicy || opened.approvalsReviewer !== policy.approvalsReviewer
        || sandbox.type !== "readOnly" || sandbox.networkAccess !== false || fresh.status.type !== "idle") {
      throw new Error();
    }
    const threadId = fresh.id;
    await write("thread/name/set", "thread_title", { threadId, name: "VWB · Prueba de continuidad Codex" });
    uncertain = false;
    const turnIds: string[] = [];
    for (const text of prompts) {
      const response = await write("turn/start", "turn_start", {
        threadId, model, effort, ...policy, input: [{ type: "text", text }],
        serviceTierForTurn: "default", sandboxPolicy: { type: "readOnly", networkAccess: false },
      });
      const turnId = id.parse(object.parse(response.turn).id);
      if (turnIds.includes(turnId)) throw new Error();
      turnIds.push(turnId);
      reason = "turn_completion";
      const outcome = await rpc.completion(threadId, turnId);
      if (outcome !== "completed") return { status: "failed", completed, reason: outcome };

      // A completion event alone cannot prove which messages were persisted.
      reason = "thread_readback";
      for (let n = 0; ; n++) {
        const info = thread.parse((await rpc.call("thread/read", { threadId, includeTurns: false })).thread);
        if (info.id !== threadId || !sameDir(cwd, info.cwd)) throw new Error();
        if (info.status.type === "idle") break;
        if (n >= 3 || info.status.type !== "active") throw new Error();
        await sleep(150);
      }
      reason = "turn_readback";
      if (!await verifyReadback(rpc, threadId, marker, turnIds)) {
        return { status: "failed", completed, reason: "answer_mismatch" };
      }
      completed++;
      uncertain = false;
    }
    return { status: "verified", completed };
  } catch {
    // Never echo server errors, messages, identifiers, paths or account details.
    return { status: uncertain ? "unknown_delivery" : "failed", completed, reason };
  }
}

function nativeCli() {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, process.platform === "win32" ? "codex.exe" : "codex");
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch { /* Try the next absolute entry. */ }
  }
  throw new Error();
}

async function session(cwd: string, readOnly: boolean, exchange: (wire: Wire) => Promise<ProbeResult>): Promise<ProbeResult> {
  try {
    cwd = resolve(cwd);
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(?:OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL)$/i.test(key)) delete env[key];
    }
    const child = spawn(nativeCli(), [
      "app-server", "--stdio", "--disable", "apps", "--disable", "plugins",
      "--disable", "memories", "--disable", "shell_tool",
    ], { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const reader = lines[Symbol.asyncIterator]();
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      lines.close();
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill();
    };
    const timer = setTimeout(stop, readOnly ? 20_000 : 120_000);
    child.on("error", stop);
    child.stdin.on("error", stop);
    lines.on("error", stop);
    let bytes = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) stop();
    });
    try {
      return await exchange({
        send(message) {
          if (stopped) throw new Error();
          if (readOnly && !["initialize", "initialized", "account/read", "thread/read", "thread/turns/list"]
            .includes(String(message.method))) throw new Error();
          child.stdin.write(JSON.stringify(message) + "\n");
        },
        async next() {
          const row = await reader.next();
          if (row.done || stopped) throw new Error();
          return JSON.parse(row.value);
        },
      });
    } finally {
      clearTimeout(timer);
      stop();
    }
  } catch {
    return { status: readOnly ? "unknown_delivery" : "failed", completed: 0, reason: "codex_unavailable" };
  }
}

export async function runCodexProbe(cwd: string, model: string, effort: string,
  onThread: Register, assertAuthorized: () => void = () => {}): Promise<ProbeResult> {
  cwd = resolve(cwd);
  return session(cwd, false, wire => probeExchange(wire, cwd, model, effort, onThread, assertAuthorized));
}

export async function reconcileCodexProbe(cwd: string, threadId: string, marker: string): Promise<ProbeResult> {
  cwd = resolve(cwd);
  return session(cwd, true, wire => reconcileExchange(wire, cwd, threadId, marker));
}
