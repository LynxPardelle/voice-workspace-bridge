import { alexaResponse, parseAlexa, type AlexaBinding } from "../../packages/channels/alexa/index.js";
import type { Bridge } from "../../packages/core/bridge.js";
import type { Phase } from "../../packages/contracts/index.js";

const messages: Record<Phase, string> = {
  received: "recibida", queued: "en espera", dispatching: "en proceso de entrega",
  running: "en ejecución", approval_required: "requiere aprobación en el equipo",
  input_required: "espera una respuesta en el equipo", attention: "requiere atención",
  completed: "completada", failed: "fallida", expired: "vencida", cancelled: "cancelada",
  unknown_delivery: "entrega incierta. Comprueba el destino antes de continuar",
};

// Development only. Callers must authenticate the Alexa transport before invoking this.
export function receive(bridge: Bridge, event: unknown, bindings: readonly AlexaBinding[]) {
  const cmd = parseAlexa(event, bindings.map(b => ({
    ...b, jobs: b.jobs ?? bridge.spokenJobs({ ...b, channel: "alexa" }),
  })));
  const job = cmd.operation === "submit" ? bridge.submit(cmd) : bridge.status(cmd, cmd.jobId);
  const spoken = job.result?.summary ?? ("Tarea de prueba " + job.spokenNumber + ", " + messages[job.phase]);
  return { jobId: job.id, response: alexaResponse(spoken) };
}
