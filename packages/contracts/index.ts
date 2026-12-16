import type { Selection } from "../core/resolve.js";

export type Identity = Pick<Selection, "deviceId" | "owner" | "channel">;
export type Request = Selection & {
  sessionId: string;
  requestId: string;
  text: string;
  scenario?: "summary" | "approval" | "question" | "failure" | "uncertain";
};
export type Phase = "received" | "queued" | "dispatching" | "running" |
  "approval_required" | "input_required" | "attention" | "completed" |
  "failed" | "expired" | "cancelled" | "unknown_delivery";
export type Decision = "accept_once" | "decline" | "short" | "detail";
export interface Pending {
  id: string;
  turnId: string;
  action: string;
  scope: string;
  options: Decision[];
  expiresAt: number;
}
export interface Job extends Identity {
  id: string;
  adapter: "mock";
  installationId: string;
  hostId: string;
  product: Selection["product"];
  target: string;
  profile: string;
  binding: string;
  scenario: NonNullable<Request["scenario"]>;
  spokenNumber?: number;
  task: "progress" | "pending";
  phase: Phase;
  createdAt: number;
  expiresAt: number;
  leaseUntil?: number;
  token?: string;
  turnId?: string;
  pending?: Pending;
  decision?: Decision;
  result?: { summary: string; source: "mock"; at: number };
  events: { at: number; phase: Phase; note: string }[];
}
export type Claim = { jobId: string; token: string; hostId: string };
export function belongsTo(job: Identity, who: Identity) {
  return who.channel === job.channel && who.owner === job.owner && who.deviceId === job.deviceId;
}
