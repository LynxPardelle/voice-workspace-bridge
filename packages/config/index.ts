import { z } from "zod";

const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/);
const reference = z.string().min(1).max(256).regex(/^\S+$/u);
const label = z.string().min(1).max(120).regex(/^\S(?:[^\r\n]*\S)?$/u);
const product = z.enum(["chatgpt", "codex"]);
const status = z.enum(["supported", "partial", "unsupported", "unverified"]);
const permissions = z.strictObject({
  read: z.boolean(),
  write: z.boolean(),
  network: z.boolean(),
});

const tool = z.strictObject({
  id,
  name: label,
  kind: z.enum(["skill", "app"]),
  origin: label,
  version: label.nullable(),
  accountRef: reference.nullable(),
  installed: z.boolean(),
  connected: z.boolean(),
  enabled: z.boolean(),
  usable: z.boolean(),
  scopes: z.array(id),
});
const capabilities = z.strictObject({
  version: label.nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  evidence: label.nullable(),
  status,
  models: z.array(z.strictObject({ id, efforts: z.array(id).min(1) })),
  permissions,
  tools: z.array(tool),
  selection: z.enum(["enforced", "preference", "interface"]),
});

const targetSchema = z.strictObject({
  id, hostId: id, product,
  adapter: z.enum(["mock", "codex", "chatgpt-desktop"]),
  aliases: z.array(label),
  runtimeId: id,
  environment: z.enum(["local", "remote", "cloud"]),
  accountRef: reference.nullable(),
  workspaceRef: reference.nullable(),
  sourceProjectId: reference.nullable(),
  sourceConversationId: reference.nullable(),
  defaultProfile: id.nullable(),
  capabilities,
});
const profileSchema = z.strictObject({
  id, targetId: id, model: id, effort: id, permissions,
  skills: z.array(id),
  apps: z.array(z.strictObject({
    id, accountRef: reference, scopes: z.array(id).min(1),
  })),
  exclusiveTools: z.boolean(),
});

const structure = z.strictObject({
  version: z.literal(1),
  installationId: id,
  mode: z.enum(["demo", "local"]),
  coverage: z.literal("registered_only"),
  billing: z.literal("subscription_only"),
  preferences: z.strictObject({
    questions: product, research: product, documents: product,
    calendar: product, development: product,
  }),
  hosts: z.array(z.strictObject({ id, revoked: z.boolean() })),
  devices: z.array(z.strictObject({
    id, owner: id, channel: id,
    allowedHosts: z.array(id).min(1),
    defaultTarget: id.optional(),
  })),
  targets: z.array(targetSchema),
  profiles: z.array(profileSchema),
});

export type Config = z.infer<typeof structure>;
export type Target = z.infer<typeof targetSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type Product = z.infer<typeof product>;

export const configSchema = structure.superRefine((config, ctx) => {
  function check(ok: unknown, message: string) {
    if (!ok) ctx.addIssue({ code: "custom", message });
  }
  function unique(ids: string[], field: string) {
    check(new Set(ids).size === ids.length, "Duplicate " + field);
  }
  for (const field of ["hosts", "devices", "profiles", "targets"] as const) {
    unique(config[field].map(entry => entry.id), field + " ID");
  }
  const hosts = new Set(config.hosts.map(h => h.id));
  const targets = new Map(config.targets.map(t => [t.id, t]));
  const profiles = new Map(config.profiles.map(p => [p.id, p]));
  for (const device of config.devices) {
    unique(device.allowedHosts, "allowed host");
    check(device.allowedHosts.every(host => hosts.has(host)), "Unknown host for device");
    if (device.defaultTarget !== undefined) {
      const target = targets.get(device.defaultTarget);
      check(target && device.allowedHosts.includes(target.hostId), "Invalid default target for device");
    }
  }

  const conversations: string[] = [];
  for (const target of config.targets) {
    check(hosts.has(target.hostId), "Unknown host for target");
    const expected = target.product === "codex" ? "codex" : "chatgpt-desktop";
    check(target.adapter === "mock" ? config.mode === "demo" : target.adapter === expected,
      "Incompatible adapter, mode or product");
    if (target.defaultProfile !== null) {
      check(profiles.get(target.defaultProfile)?.targetId === target.id,
        "Invalid default profile for target");
    }
    const { accountRef, workspaceRef, sourceProjectId, sourceConversationId } = target;
    if (accountRef && workspaceRef && sourceProjectId && sourceConversationId) {
      conversations.push(JSON.stringify([
        target.product, accountRef, workspaceRef, sourceProjectId, sourceConversationId,
      ]));
    }
    const cap = target.capabilities;
    unique(cap.tools.map(t => t.id), "tool ID");
    unique(cap.models.map(m => m.id), "model ID");
    for (const model of cap.models) unique(model.efforts, "effort");
    for (const tool of cap.tools) unique(tool.scopes, "tool scope");
    if (cap.status === "supported") {
      check(cap.version && cap.verifiedAt && cap.evidence, "Missing capability evidence");
    }
  }
  unique(conversations, "conversation registration");

  for (const profile of config.profiles) {
    const target = targets.get(profile.targetId);
    check(target, "Unknown target for profile");
    if (!target) continue;
    const tools = new Map(target.capabilities.tools.map(t => [t.id, t]));
    unique(profile.skills, "profile skill");
    unique(profile.apps.map(a => a.id), "profile app");
    for (const skill of profile.skills) check(tools.get(skill)?.kind === "skill", "Unknown skill");
    for (const app of profile.apps) {
      unique(app.scopes, "app scope");
      check(tools.get(app.id)?.kind === "app", "Unknown app");
    }
  }
});

export function parseConfig(input: unknown): Config {
  const result = configSchema.safeParse(input);
  if (!result.success) {
    // Report schema fields, never interpolate raw input, unknown keys or account values.
    const issue = result.error.issues[0]!;
    const message = issue.code === "custom" ? issue.message : issue.code;
    throw new Error("Invalid config (" + (issue.path.join(".") || "root") + "): " + message);
  }
  return result.data;
}

export function emptyConfig(installationId: string): Config {
  return parseConfig({
    version: 1, installationId, mode: "local",
    coverage: "registered_only", billing: "subscription_only",
    preferences: {
      questions: "chatgpt", research: "chatgpt", documents: "chatgpt",
      calendar: "chatgpt", development: "codex",
    },
    hosts: [], devices: [], targets: [], profiles: [],
  });
}
