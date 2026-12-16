import { z } from "zod";

/** Private associations resolved by the channel, never by voice or session attributes. */
export interface AlexaBinding {
  skillId: string;
  userId: string;
  amazonDeviceId: string;
  owner: string;
  deviceId: string;
  /** Active local spoken numbers for this binding, provided by the coordinator. */
  jobs?: Readonly<Record<string, string>>;
}

type ChannelContext = {
  channel: "alexa";
  owner: string;
  deviceId: string;
  requestId: string;
  sessionId: string;
};

export type AlexaCommand = ChannelContext & (
  | { operation: "submit"; product: "chatgpt" | "codex"; target: string; text: string }
  | { operation: "status"; jobId: string }
);

const identifier = z.string().min(1).max(1024).regex(/^\S+$/u);
const application = z.object({ applicationId: identifier });
const user = z.object({ userId: identifier });
const confirmationStatus = z.enum(["NONE", "CONFIRMED"]).optional();

function slot(name: string) {
  return z.object({
    name: z.literal(name),
    value: z.string().trim().min(1).max(100).regex(/^[\p{L}\p{M}\p{N} _-]+$/u),
    confirmationStatus,
    // Refuse incomplete or ambiguous entity resolution. Never choose the first match.
    resolutions: z.object({
      resolutionsPerAuthority: z.array(z.object({
        status: z.object({ code: z.literal("ER_SUCCESS_MATCH") }),
        values: z.array(z.unknown()).length(1),
      })).length(1),
    }).optional(),
  });
}

const envelope = z.object({
  version: z.literal("1.0"),
  context: z.object({
    System: z.object({ application, user, device: z.object({ deviceId: identifier }) }),
  }),
  session: z.object({ application, user, sessionId: identifier }),
  request: z.object({
    type: z.literal("IntentRequest"),
    requestId: identifier,
    locale: z.literal("es-MX"),
    intent: z.discriminatedUnion("name", [
      z.object({
        name: z.literal("SubmitIntent"),
        confirmationStatus,
        slots: z.strictObject({
          Product: slot("Product"), Target: slot("Target"), Task: slot("Task"),
        }),
      }),
      z.object({
        name: z.literal("StatusIntent"),
        confirmationStatus,
        slots: z.strictObject({ Number: slot("Number") }),
      }),
    ]),
  }),
});

const normalize = (s: string) => s.normalize("NFC").toLocaleLowerCase("es-MX").replace(/ +/g, " ");

/** Parse an already authenticated envelope. This function cannot verify its origin. */
export function parseAlexa(event: unknown, bindings: readonly AlexaBinding[]): AlexaCommand {
  const parsed = envelope.safeParse(event);
  if (!parsed.success) throw new Error("Petición de Alexa incompleta o no admitida");
  const { context: { System }, session, request } = parsed.data;
  const matches = bindings.filter(b =>
    b.skillId === System.application.applicationId &&
    b.skillId === session.application.applicationId &&
    b.userId === System.user.userId &&
    b.userId === session.user.userId &&
    b.amazonDeviceId === System.device.deviceId
  );
  const binding = matches[0];
  if (matches.length !== 1 || !binding?.owner.trim() || !binding.deviceId.trim()) {
    throw new Error("Verifica la asociación de skill, cuenta y dispositivo");
  }
  const context = {
    channel: "alexa" as const, owner: binding.owner, deviceId: binding.deviceId,
    requestId: request.requestId, sessionId: session.sessionId,
  };
  const intent = request.intent;
  if (intent.name === "StatusIntent") {
    const key = intent.slots.Number.value;
    const jobs = binding.jobs;
    if (!/^[1-9][0-9]{0,5}$/.test(key) || !jobs || !Object.hasOwn(jobs, key)) {
      throw new Error("Número de tarea desconocido para este dispositivo");
    }
    const job = z.uuidv4().safeParse(jobs[key]);
    if (!job.success) throw new Error("Referencia de tarea inválida");
    return { ...context, operation: "status", jobId: job.data };
  }
  const { Product, Target, Task } = intent.slots;
  const name = normalize(Product.value);
  const product = name === "chat g p t" ? "chatgpt" : name;
  if (product !== "chatgpt" && product !== "codex") throw new Error("Elige ChatGPT o Codex");
  const text = normalize(Task.value);
  if (text !== "resume los pendientes" && text !== "resume el avance") {
    throw new Error("Elige el resumen de pendientes o de avance");
  }
  return { ...context, operation: "submit", product, target: Target.value, text };
}

/** Only pass short, public-safe acknowledgements after durable acceptance. */
export function alexaResponse(text: string) {
  if (!text.trim() || text.length > 500) throw new Error("Se necesita una respuesta breve");
  return {
    version: "1.0",
    response: { outputSpeech: { type: "PlainText", text }, shouldEndSession: true },
  };
}
