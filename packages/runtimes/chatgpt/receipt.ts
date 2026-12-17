import { z } from "zod";
import { chatGPTMessages } from "./index.js";

const id = z.string().regex(/^\S{1,256}$/u);
const turn = z.object({
  id,
  status: z.literal("completed"),
  error: z.null().optional(),
  items: z.tuple([
    z.object({
      type: z.literal("userMessage"),
      content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
    }),
    z.object({ type: z.literal("agentMessage"), text: z.string() }),
  ]),
});
const receipt = z.object({
  listing: z.object({ id, projectId: id, kind: z.literal("chatgpt"), status: z.literal("idle") }),
  thread: z.object({
    id, kind: z.literal("chatgpt"), status: z.object({ type: z.literal("idle") }),
    projectId: id.optional(),
  }),
  turns: z.tuple([turn, turn]),
});

// Checks consistency of a Desktop report, not its provenance. Never return private evidence.
export function verifyDesktopReceipt(
  target: { sourceProjectId: string | null; sourceConversationId: string | null },
  challenge: string,
  input: unknown,
) {
  const invalid = new Error("Invalid Desktop receipt. Check the destination and latest two turns.");
  const parsed = receipt.safeParse(input);
  if (!parsed.success) throw invalid;
  const { listing, thread, turns: [second, first] } = parsed.data;
  if (listing.projectId !== target.sourceProjectId || listing.id !== target.sourceConversationId ||
    thread.id !== listing.id || (thread.projectId !== undefined && thread.projectId !== listing.projectId) ||
    first.id === second.id) throw invalid;

  const { prompt, followUp } = chatGPTMessages(challenge);
  if (first.items[0].content[0].text !== prompt || first.items[1].text !== "LISTO" ||
    second.items[0].content[0].text !== followUp || second.items[1].text !== "VWB-" + challenge) throw invalid;
  return { matched: true, evidence: "desktop-reported", status: "partial", turns: 2 } as const;
}
