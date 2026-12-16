import type { Job, Pending } from "../../contracts/index.js";
import { randomUUID } from "node:crypto";

export function prompt(job: Job, now: number): Pending | undefined {
  if (!job.turnId || job.decision) return;
  const approval = job.scenario === "approval";
  if (!approval && job.scenario !== "question") return;
  return {
    id: randomUUID(), turnId: job.turnId,
    action: approval ? "Simular la lectura de una ficha ficticia" : "Elegir la extensión del resumen",
    scope: "Una ficha de prueba, solo en este turno",
    options: approval ? ["accept_once", "decline"] : ["short", "detail"],
    expiresAt: Math.min(job.expiresAt, now + 60_000),
  };
}

export function simulate(job: Job): string {
  const summary = job.task === "pending" ? "Falta revisar la ficha." : "Ficha de ejemplo recibida.";
  return "Simulación en " + job.target + ". " + summary +
    (job.decision === "detail" ? " Incluye una tarea y una revisión pendientes." : "");
}
