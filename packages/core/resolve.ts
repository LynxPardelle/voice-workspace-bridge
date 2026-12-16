import type { Config, Product, Profile, Target } from "../config/index.js";

export interface Selection {
  deviceId: string;
  owner: string;
  channel: string;
  product: Product;
  target: string;
  hostId?: string;
  profile?: string;
}

function spoken(value: string) {
  return value.normalize("NFC").trim().toLocaleLowerCase("es-MX").replace(/\s+/gu, " ");
}

function checkProfile(target: Target, profile: Profile) {
  const cap = target.capabilities;
  const model = cap.models.find(m => m.id === profile.model);
  if (!model) throw new Error("Model unavailable. Select a listed model.");
  if (!model.efforts.includes(profile.effort)) {
    throw new Error("Effort unavailable for this model. Select a listed effort.");
  }
  for (const action of ["read", "write", "network"] as const) {
    if (profile.permissions[action] && !cap.permissions[action]) {
      throw new Error("Permission unavailable: " + action + ". Select a narrower profile.");
    }
  }
  if (profile.exclusiveTools && cap.selection !== "enforced") {
    throw new Error("Exclusive tools cannot be enforced on this target.");
  }
  if (cap.selection === "interface" && (profile.skills.length || profile.apps.length)) {
    throw new Error("Select tools in the destination interface and verify again.");
  }
  function available(id: string, kind: "skill" | "app") {
    const tool = cap.tools.find(t => t.id === id && t.kind === kind);
    if (!tool?.installed) throw new Error("Install the requested " + kind + " at this destination.");
    if (!tool.enabled) throw new Error("Enable the requested " + kind + " at this destination.");
    if (kind === "app" && !tool.connected) throw new Error("Connect this app at the destination.");
    if (!tool.usable) throw new Error("Tool unavailable. Recheck access at this destination.");
    return tool;
  }
  for (const skill of profile.skills) {
    const tool = available(skill, "skill");
    if (tool.accountRef && tool.accountRef !== target.accountRef) {
      throw new Error("Skill account mismatch. Verify the selected account.");
    }
  }
  for (const app of profile.apps) {
    const tool = available(app.id, "app");
    if (tool.accountRef !== app.accountRef) throw new Error("App account mismatch. Verify the selected account.");
    if (app.scopes.some(scope => !tool.scopes.includes(scope))) {
      throw new Error("App scope unavailable. Select a narrower profile.");
    }
  }
}

type Identity = Pick<Selection, "deviceId" | "owner" | "channel">;

function binding(config: Config, request: Identity) {
  const device = config.devices.find(d => d.id === request.deviceId
    && d.owner === request.owner && d.channel === request.channel);
  if (!device) throw new Error("Device identity mismatch. Bind the channel, owner and device.");
  return device;
}

/** Return bridge aliases and declared options. Exclude original account, workspace and chat references. */
export function catalog(config: Config, identity: Identity) {
  const device = binding(config, identity);
  const active = new Set(config.hosts.filter(h => !h.revoked && device.allowedHosts.includes(h.id)).map(h => h.id));
  const targets = config.targets.filter(t => active.has(t.hostId)).map(t => ({
    id: t.id,
    aliases: t.aliases,
    product: t.product,
    hostId: t.hostId,
    adapter: t.adapter,
    defaultProfile: t.defaultProfile,
    // Only synthetic targets can derive positive evidence from this configuration.
    status: t.adapter === "mock" || t.capabilities.status === "unsupported"
      ? t.capabilities.status : "unverified",
    dispatch: t.adapter === "mock" && config.mode === "demo" ? "simulation" : "blocked",
    models: t.capabilities.models,
    permissions: t.capabilities.permissions,
    selection: t.capabilities.selection,
    tools: t.capabilities.tools.map(({ id, name, kind, installed, connected, enabled, usable, scopes }) =>
      ({ id, name, kind, installed, connected, enabled, usable, scopes })),
    profiles: config.profiles.filter(p => p.targetId === t.id).map(p => ({
      id: p.id, model: p.model, effort: p.effort, permissions: p.permissions, skills: p.skills,
      apps: p.apps.map(({ id, scopes }) => ({ id, scopes })),
      exclusiveTools: p.exclusiveTools,
    })),
  }));
  const defaultTarget = targets.find(t => t.id === device.defaultTarget)?.id ?? null;
  return structuredClone({ coverage: config.coverage, preferences: config.preferences, defaultTarget, targets });
}

/** Takes validated config. Channel identity is supplied by the caller, never by spoken text. */
export function resolve(config: Config, request: Selection): { target: Target; profile: Profile } {
  const device = binding(config, request);
  const name = spoken(request.target);
  const matches = config.targets.filter(t =>
    device.allowedHosts.includes(t.hostId)
    && (request.hostId === undefined || request.hostId === t.hostId)
    && request.product === t.product
    && (t.id === name || t.aliases.some(alias => spoken(alias) === name)));
  if (!matches.length) throw new Error("No matching target. Check product, host and device access.");
  if (matches.length > 1) {
    throw new Error("Ambiguous target. Specify a host or ID: " + matches.map(t => t.id).join(", "));
  }
  const target = matches[0]!;
  const host = config.hosts.find(h => h.id === target.hostId);
  if (!host || host.revoked) throw new Error("Host revoked or missing. Register an authorized host.");
  // A config assertion is never sufficient to permit a live write.
  if (target.adapter !== "mock" || config.mode !== "demo") {
    throw new Error("Live dispatch unavailable for " + target.product + ". Verify the destination separately.");
  }
  if (!target.accountRef || !target.workspaceRef || !target.sourceProjectId || !target.sourceConversationId) {
    throw new Error("Incomplete target identity. Verify the account, workspace, project and conversation.");
  }
  if (target.capabilities.status !== "supported") {
    throw new Error("Capability unavailable. Verify support at this destination.");
  }
  const id = request.profile === undefined ? target.defaultProfile : request.profile;
  const profile = config.profiles.find(p => p.id === id && p.targetId === target.id);
  if (!profile) throw new Error("Select a profile registered for this target.");
  checkProfile(target, profile);
  return structuredClone({ target, profile });
}
